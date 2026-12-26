import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseJsonc } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_SPECS, buildServerCommand, runSetup } from "../src/setup.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "actos-mcp-setup-"));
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

describe("setup", () => {
  it("supports all 18 expected coding agents", () => {
    const ids = AGENT_SPECS.map((s) => s.id);
    expect(ids).toHaveLength(18);
    expect(ids).toEqual(
      expect.arrayContaining([
        "claude",
        "claude-desktop",
        "codex",
        "opencode",
        "antigravity",
        "antigravity-cli",
        "gemini",
        "cursor",
        "vscode",
        "cline",
        "windsurf",
        "zed",
        "pi",
        "omp",
        "kiro",
        "qwen",
        "copilot-cli",
        "zcode",
      ]),
    );
  });

  it("handles JSON, JSONC (preserving comments), TOML Codex, OpenCode, VS Code, Zed, and ZCode", () => {
    const home = makeTempDir();
    const env: NodeJS.ProcessEnv = {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      CODEX_HOME: join(home, ".codex"),
    };

    // Pre-seed Zed settings with a comment
    const zedDir = join(home, ".config", "zed");
    mkdirSync(zedDir, { recursive: true });
    const zedPath = join(zedDir, "settings.json");
    writeFileSync(zedPath, '{\n  // keep this user comment\n  "theme": "One Dark",\n}\n', "utf8");

    // Pre-seed Codex config.toml with unrelated settings
    const codexDir = join(home, ".codex");
    mkdirSync(codexDir, { recursive: true });
    const codexPath = join(codexDir, "config.toml");
    writeFileSync(codexPath, 'model = "gpt-5"\n', "utf8");

    const results = runSetup({
      agents: ["cursor", "zed", "codex", "opencode", "vscode", "zcode"],
      home,
      env,
      os: "linux",
    });

    expect(results.every((r) => r.action === "installed")).toBe(true);

    // Cursor (standard mcpServers)
    const cursorCfg = JSON.parse(readFileSync(join(home, ".cursor", "mcp.json"), "utf8")) as {
      mcpServers: { actos: { command: string; args: string[] } };
    };
    expect(cursorCfg.mcpServers.actos).toEqual({
      command: "npx",
      args: ["-y", "@actos-dev/mcp"],
    });

    // Zed (JSONC comment preserved + .bak created)
    const zedRaw = readFileSync(zedPath, "utf8");
    expect(zedRaw).toContain("// keep this user comment");
    expect(existsSync(`${zedPath}.bak`)).toBe(true);
    const zedCfg = parseJsonc(zedRaw) as {
      theme: string;
      context_servers: { actos: { source: string; command: { path: string; args: string[] } } };
    };
    expect(zedCfg.theme).toBe("One Dark");
    expect(zedCfg.context_servers.actos).toEqual({
      source: "custom",
      command: { path: "npx", args: ["-y", "@actos-dev/mcp"] },
    });

    // Codex (TOML + .bak created)
    const codexRaw = readFileSync(codexPath, "utf8");
    expect(existsSync(`${codexPath}.bak`)).toBe(true);
    const codexCfg = parseToml(codexRaw) as {
      model: string;
      mcp_servers: { actos: { command: string; args: string[] } };
    };
    expect(codexCfg.model).toBe("gpt-5");
    expect(codexCfg.mcp_servers.actos).toEqual({
      command: "npx",
      args: ["-y", "@actos-dev/mcp"],
    });

    // OpenCode
    const opencodeCfg = parseJsonc(
      readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8"),
    ) as { mcp: { actos: { type: string; command: string[]; enabled: boolean } } };
    expect(opencodeCfg.mcp.actos).toEqual({
      type: "local",
      command: ["npx", "-y", "@actos-dev/mcp"],
      enabled: true,
    });

    // VS Code
    const vscodeCfg = parseJsonc(
      readFileSync(join(home, ".config", "Code", "User", "mcp.json"), "utf8"),
    ) as { servers: { actos: { type: string; command: string; args: string[] } } };
    expect(vscodeCfg.servers.actos).toEqual({
      type: "stdio",
      command: "npx",
      args: ["-y", "@actos-dev/mcp"],
    });

    // ZCode (sets features.mcp = true)
    const zcodeCfg = JSON.parse(readFileSync(join(home, ".zcode", "config.json"), "utf8")) as {
      features: { mcp: boolean };
      mcp: { servers: { actos: { command: string; args: string[] } } };
    };
    expect(zcodeCfg.features.mcp).toBe(true);
    expect(zcodeCfg.mcp.servers.actos).toEqual({
      command: "npx",
      args: ["-y", "@actos-dev/mcp"],
    });

    // Idempotent re-run reports unchanged
    const rerun = runSetup({
      agents: ["cursor", "zed", "codex", "opencode", "vscode", "zcode"],
      home,
      env,
      os: "linux",
    });
    expect(rerun.every((r) => r.action === "unchanged")).toBe(true);

    // Uninstall removes entries cleanly
    const uninstalled = runSetup({
      agents: ["cursor", "zed", "codex"],
      uninstall: true,
      home,
      env,
      os: "linux",
    });
    expect(uninstalled.every((r) => r.action === "uninstalled")).toBe(true);
    const codexAfter = parseToml(readFileSync(codexPath, "utf8")) as {
      mcp_servers?: Record<string, unknown>;
    };
    expect(codexAfter.mcp_servers?.actos).toBeUndefined();
    const zedAfter = parseJsonc(readFileSync(zedPath, "utf8")) as {
      context_servers?: Record<string, unknown>;
    };
    expect(zedAfter.context_servers?.actos).toBeUndefined();
  });

  it("supports --dry-run without modifying the filesystem", () => {
    const home = makeTempDir();
    const results = runSetup({
      agents: ["claude"],
      dryRun: true,
      readOnly: true,
      profile: "prod",
      home,
      env: { HOME: home },
      os: "linux",
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.action).toBe("installed");
    expect(results[0]?.preview).toContain("--profile");
    expect(results[0]?.preview).toContain("--read-only");
    expect(existsSync(join(home, ".claude.json"))).toBe(false);
  });

  it("preserves TOML comments, blank lines, and key ordering across install/update/uninstall", () => {
    const home = makeTempDir();
    const codexDir = join(home, ".codex");
    mkdirSync(codexDir, { recursive: true });
    const codexPath = join(codexDir, "config.toml");
    const original = [
      "# Top-level user comment",
      'model = "gpt-5"',
      'approval_policy = "on-request"',
      "",
      "[mcp_servers]",
      "# Another comment",
      "",
      "[mcp_servers.other]",
      'command = "other-mcp"',
      'args = ["--flag"]',
      "",
    ].join("\n");
    writeFileSync(codexPath, original, "utf8");

    const env: NodeJS.ProcessEnv = { HOME: home, CODEX_HOME: codexDir };

    // Install
    const installed = runSetup({ agents: ["codex"], home, env, os: "linux" });
    expect(installed[0]?.action).toBe("installed");
    expect(installed[0]?.backupPath).toBe(`${codexPath}.bak`);
    const afterInstall = readFileSync(codexPath, "utf8");
    expect(afterInstall).toContain("# Top-level user comment");
    expect(afterInstall).toContain("# Another comment");
    expect(afterInstall.indexOf('model = "gpt-5"')).toBeLessThan(
      afterInstall.indexOf('approval_policy = "on-request"'),
    );
    expect(afterInstall).toContain("[mcp_servers.other]");
    expect(afterInstall).toContain("[mcp_servers.actos]");

    // Update preserves original .bak and creates a timestamped backup
    const updated = runSetup({ agents: ["codex"], readOnly: true, home, env, os: "linux" });
    expect(updated[0]?.action).toBe("updated");
    expect(updated[0]?.backupPath).not.toBe(`${codexPath}.bak`);
    expect(updated[0]?.backupPath?.endsWith(".bak")).toBe(true);
    expect(readFileSync(`${codexPath}.bak`, "utf8")).toBe(original);

    // Uninstall removes only actos section and keeps comments & other server intact
    const removed = runSetup({ agents: ["codex"], uninstall: true, home, env, os: "linux" });
    expect(removed[0]?.action).toBe("uninstalled");
    const afterUninstall = readFileSync(codexPath, "utf8");
    expect(afterUninstall).toContain("# Top-level user comment");
    expect(afterUninstall).toContain("# Another comment");
    expect(afterUninstall).toContain("[mcp_servers.other]");
    expect(afterUninstall).not.toContain("[mcp_servers.actos]");
  });

  it("prunes empty [mcp_servers] header on TOML uninstall when no servers remain", () => {
    const home = makeTempDir();
    const codexDir = join(home, ".codex");
    mkdirSync(codexDir, { recursive: true });
    const codexPath = join(codexDir, "config.toml");
    writeFileSync(
      codexPath,
      [
        "# User config",
        'model = "gpt-5"',
        "",
        "[mcp_servers]",
        "",
        "[mcp_servers.actos]",
        'command = "npx"',
        'args = ["-y", "@actos-dev/mcp"]',
        "",
      ].join("\n"),
      "utf8",
    );

    const env: NodeJS.ProcessEnv = { HOME: home, CODEX_HOME: codexDir };
    const removed = runSetup({ agents: ["codex"], uninstall: true, home, env, os: "linux" });
    expect(removed[0]?.action).toBe("uninstalled");
    const after = readFileSync(codexPath, "utf8");
    expect(after).toContain("# User config");
    expect(after).toContain('model = "gpt-5"');
    expect(after).not.toContain("[mcp_servers]");
    expect(after).not.toContain("[mcp_servers.actos]");
  });

  it("emits npx.cmd on Windows and treats reordered JSON keys as unchanged", () => {
    expect(buildServerCommand({ os: "win32" })).toEqual({
      command: "npx.cmd",
      args: ["-y", "@actos-dev/mcp"],
    });

    const home = makeTempDir();
    const cursorDir = join(home, ".cursor");
    mkdirSync(cursorDir, { recursive: true });
    writeFileSync(
      join(cursorDir, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          actos: {
            args: ["-y", "@actos-dev/mcp"],
            command: "npx",
          },
        },
      }),
      "utf8",
    );
    const res = runSetup({
      agents: ["cursor"],
      home,
      env: { HOME: home },
      os: "linux",
    });
    expect(res[0]?.action).toBe("unchanged");
  });
});
