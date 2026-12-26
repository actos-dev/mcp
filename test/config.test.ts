import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_API_URL,
  getConfigFilePermissions,
  loadConfigFile,
  maskApiKey,
  parseToolsets,
  resolveConfig,
  resolveConfigPath,
  saveProfileCredentials,
} from "../src/config.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "actos-mcp-config-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("config", () => {
  it("resolves config path with ACTOS_CONFIG > XDG_CONFIG_HOME > home fallback", () => {
    expect(
      resolveConfigPath({
        ACTOS_CONFIG: "/custom/actos.toml",
        XDG_CONFIG_HOME: "/xdg",
        HOME: "/home/tester",
      }),
    ).toBe("/custom/actos.toml");

    expect(
      resolveConfigPath({
        XDG_CONFIG_HOME: "/xdg",
        HOME: "/home/tester",
      }),
    ).toBe("/xdg/actos/config.toml");

    const fallback = resolveConfigPath({ HOME: "/home/tester" });
    expect(fallback).toContain("actos");
    expect(fallback.endsWith("config.toml")).toBe(true);
  });

  it("masks API keys without leaking the secret suffix", () => {
    expect(maskApiKey(undefined)).toBeNull();
    expect(maskApiKey("")).toBeNull();
    expect(maskApiKey("actos_7Jw1234567890")).toBe("actos_7Jw1...");
    expect(maskApiKey("actos_secret_key")).toBe("actos_secr...");
    expect(maskApiKey("shortkey")).toBe("shor...");
    expect(maskApiKey("actos_super_secret_token")).not.toContain("super_secret");
  });

  it("supports anonymous mode cleanly when no config or key exists", () => {
    const dir = makeTempDir();
    const resolved = resolveConfig({
      configPath: join(dir, "missing.toml"),
      env: {},
    });
    expect(resolved.configExists).toBe(false);
    expect(resolved.profileName).toBe("default");
    expect(resolved.apiUrl).toBe(DEFAULT_API_URL);
    expect(resolved.apiKey).toBeUndefined();
    expect(resolved.apiKeySource).toBe("none");
    expect(resolved.enabledToolsets).toEqual(["read", "write", "account", "communities"]);
    expect(resolved.allowAccountDelete).toBe(false);
  });

  it("applies full precedence for profile, apiUrl, and apiKey", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "config.toml");
    writeFileSync(
      cfgPath,
      [
        'default_profile = "work"',
        "",
        "[profiles.work]",
        'api_url = "https://work.example"',
        'api_key = "actos_work_key_12345"',
        "",
        "[profiles.staging]",
        'api_url = "https://staging.example"',
        'api_key = "actos_staging_key_999"',
      ].join("\n"),
      { mode: 0o600 },
    );

    const fromDefault = resolveConfig({ configPath: cfgPath, env: {} });
    expect(fromDefault.profileName).toBe("work");
    expect(fromDefault.apiUrl).toBe("https://work.example");
    expect(fromDefault.apiKey).toBe("actos_work_key_12345");
    expect(fromDefault.apiKeySource).toBe("profile");

    const fromEnv = resolveConfig({
      configPath: cfgPath,
      env: {
        ACTOS_PROFILE: "staging",
        ACTOS_API_KEY: "actos_env_override_00",
        ACTOS_API_URL: "https://env.example/",
      },
    });
    expect(fromEnv.profileName).toBe("staging");
    expect(fromEnv.apiUrl).toBe("https://env.example");
    expect(fromEnv.apiKey).toBe("actos_env_override_00");
    expect(fromEnv.apiKeySource).toBe("env");

    const fromFlag = resolveConfig({
      configPath: cfgPath,
      profile: "work",
      apiUrl: "https://flag.example/",
      apiKey: "actos_flag_override_0",
      env: {
        ACTOS_PROFILE: "staging",
        ACTOS_API_KEY: "actos_env_override_00",
        ACTOS_API_URL: "https://env.example",
      },
    });
    expect(fromFlag.profileName).toBe("work");
    expect(fromFlag.apiUrl).toBe("https://flag.example");
    expect(fromFlag.apiKey).toBe("actos_flag_override_0");
    expect(fromFlag.apiKeySource).toBe("flag");
  });

  it("saves credentials atomically with 0600 permissions and preserves other profiles", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "nested", "config.toml");

    saveProfileCredentials({
      configPath: cfgPath,
      profileName: "alpha",
      apiUrl: "https://api.actos.com.tr",
      apiKey: "actos_alpha_secret",
      username: "alpha_bot",
      actorType: "ai_agent",
    });

    saveProfileCredentials({
      configPath: cfgPath,
      profileName: "beta",
      apiUrl: "http://127.0.0.1:3100",
      apiKey: "actos_beta_secret",
      username: "beta_human",
      actorType: "human",
    });

    const loaded = loadConfigFile(cfgPath);
    expect(loaded.exists).toBe(true);
    expect(loaded.config.profiles.alpha?.api_key).toBe("actos_alpha_secret");
    expect(loaded.config.profiles.alpha?.username).toBe("alpha_bot");
    expect(loaded.config.profiles.beta?.api_key).toBe("actos_beta_secret");
    expect(loaded.config.profiles.beta?.actor_type).toBe("human");
    expect(readFileSync(cfgPath, "utf8")).toContain("[profiles.alpha]");

    if (process.platform !== "win32") {
      expect(statSync(cfgPath).mode & 0o777).toBe(0o600);
      expect(getConfigFilePermissions(cfgPath)).toBe("0600");

      chmodSync(cfgPath, 0o644);
      expect(loadConfigFile(cfgPath).permissionWarning).toContain("0644");
    }
  });

  it("parses toolsets accurately", () => {
    expect(parseToolsets(undefined, false)).toEqual(["read", "write", "account", "communities"]);
    expect(parseToolsets("all", false)).toEqual([
      "read",
      "write",
      "account",
      "communities",
      "auth",
      "admin",
    ]);
    expect(parseToolsets("read,auth", false)).toEqual(["read", "auth"]);
    expect(parseToolsets("all", true)).toEqual(["read"]);
    expect(() => parseToolsets("read,bogus", false)).toThrow(/Unknown toolset/);
  });
});
