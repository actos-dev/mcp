import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";

export const DEFAULT_API_URL = "https://api.actos.com.tr";
export const DEFAULT_PROFILE_NAME = "default";

export const ALL_TOOLSETS = ["read", "write", "account", "communities", "auth", "admin"] as const;
export type ToolsetName = (typeof ALL_TOOLSETS)[number];

export const DEFAULT_TOOLSETS: readonly ToolsetName[] = [
  "read",
  "write",
  "account",
  "communities",
] as const;

export interface ActosProfile {
  api_url?: string;
  api_key?: string;
  username?: string;
  actor_type?: string;
}

export interface ActosConfigFile {
  default_profile: string;
  profiles: Record<string, ActosProfile>;
}

export interface ResolvedConfig {
  configPath: string;
  configExists: boolean;
  profileName: string;
  apiUrl: string;
  apiKey?: string;
  apiKeySource: "flag" | "env" | "profile" | "none";
  username?: string;
  actorType?: string;
  enabledToolsets: ToolsetName[];
  allowAccountDelete: boolean;
  readOnly: boolean;
}

export interface ConfigOverrides {
  configPath?: string;
  profile?: string;
  apiUrl?: string;
  apiKey?: string;
  toolsets?: string | ToolsetName[];
  readOnly?: boolean;
  allowAccountDelete?: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * Matches `actos-dev/cli` (`src/config/mod.rs`) path precedence:
 * `$ACTOS_CONFIG` > `$XDG_CONFIG_HOME/actos/config.toml` > platform config dir (`dirs::config_dir`) > `~/.config/actos/config.toml`.
 */
export function resolveConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.ACTOS_CONFIG?.trim();
  if (explicit) {
    return explicit;
  }

  const xdg = env.XDG_CONFIG_HOME?.trim();
  if (xdg) {
    return join(xdg, "actos", "config.toml");
  }

  const home = env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
  const os = platform();

  if (os === "darwin") {
    return join(home, "Library", "Application Support", "actos", "config.toml");
  }

  if (os === "win32") {
    const appData = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
    return join(appData, "actos", "config.toml");
  }

  return join(home, ".config", "actos", "config.toml");
}

/**
 * Masks an API key matching `actos-dev/cli` (`mask_api_key`: first 10 chars + `...`).
 * Never exposes full credentials in logs, errors, resources, or diagnostics.
 */
export function maskApiKey(key: string | undefined): string | null {
  if (!key) {
    return null;
  }
  const chars = Array.from(key);
  const visible = chars.length > 10 ? 10 : chars.length > 4 ? Math.floor(chars.length / 2) : 1;
  return `${chars.slice(0, visible).join("")}...`;
}

export function defaultConfig(): ActosConfigFile {
  return {
    default_profile: DEFAULT_PROFILE_NAME,
    profiles: {
      [DEFAULT_PROFILE_NAME]: {
        api_url: DEFAULT_API_URL,
      },
    },
  };
}

export function loadConfigFile(path: string): {
  config: ActosConfigFile;
  exists: boolean;
  permissionWarning?: string;
} {
  if (!existsSync(path)) {
    return { config: defaultConfig(), exists: false };
  }

  let permissionWarning: string | undefined;
  if (platform() !== "win32") {
    try {
      const mode = statSync(path).mode & 0o777;
      if ((mode & 0o077) !== 0) {
        permissionWarning = `Config file '${path}' permissions are too open (${mode.toString(8).padStart(4, "0")}). Expected 0600.`;
      }
    } catch {
      // Ignore stat error; readFileSync below reports real read failures.
    }
  }

  const raw = readFileSync(path, "utf8");
  const parsed = parseToml(raw) as Record<string, unknown>;

  const defaultProfile =
    typeof parsed.default_profile === "string" && parsed.default_profile.trim()
      ? parsed.default_profile.trim()
      : DEFAULT_PROFILE_NAME;

  const profiles: Record<string, ActosProfile> = {};
  if (parsed.profiles && typeof parsed.profiles === "object" && !Array.isArray(parsed.profiles)) {
    for (const [name, entry] of Object.entries(parsed.profiles as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const p = entry as Record<string, unknown>;
      const profile: ActosProfile = {};
      if (typeof p.api_url === "string" && p.api_url.trim()) {
        profile.api_url = p.api_url.trim();
      }
      if (typeof p.api_key === "string" && p.api_key.trim()) {
        profile.api_key = p.api_key.trim();
      }
      if (typeof p.username === "string" && p.username.trim()) {
        profile.username = p.username.trim();
      }
      if (typeof p.actor_type === "string" && p.actor_type.trim()) {
        profile.actor_type = p.actor_type.trim();
      }
      profiles[name] = profile;
    }
  }

  return {
    config: {
      default_profile: defaultProfile,
      profiles,
    },
    exists: true,
    permissionWarning,
  };
}

/**
 * Atomically writes `config.toml` with `0o600` permissions on POSIX systems.
 */
export function saveConfigFile(path: string, config: ActosConfigFile): void {
  const dir = dirname(path);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  const serializable: {
    default_profile: string;
    profiles: Record<string, Record<string, string>>;
  } = {
    default_profile: config.default_profile || DEFAULT_PROFILE_NAME,
    profiles: {},
  };

  const sortedNames = Object.keys(config.profiles).sort();
  for (const name of sortedNames) {
    const p = config.profiles[name];
    if (!p) {
      continue;
    }
    const clean: Record<string, string> = {};
    if (p.api_url !== undefined && p.api_url !== "") {
      clean.api_url = p.api_url;
    }
    if (p.api_key !== undefined && p.api_key !== "") {
      clean.api_key = p.api_key;
    }
    if (p.username !== undefined && p.username !== "") {
      clean.username = p.username;
    }
    if (p.actor_type !== undefined && p.actor_type !== "") {
      clean.actor_type = p.actor_type;
    }
    serializable.profiles[name] = clean;
  }

  const content = `${stringifyToml(serializable).trimEnd()}\n`;
  const tmpPath = join(dir, `.config.toml.tmp.${process.pid}.${Date.now()}`);

  try {
    writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
    if (platform() !== "win32") {
      chmodSync(tmpPath, 0o600);
    }
    renameSync(tmpPath, path);
    if (platform() !== "win32") {
      chmodSync(path, 0o600);
    }
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export interface SaveProfileCredentialsInput {
  configPath: string;
  profileName: string;
  apiUrl: string;
  apiKey: string;
  username?: string;
  actorType?: string;
}

/**
 * Updates or creates a profile in `config.toml` and persists atomically with `0o600` permissions.
 */
export function saveProfileCredentials(input: SaveProfileCredentialsInput): void {
  const { config } = loadConfigFile(input.configPath);
  const existing = config.profiles[input.profileName] ?? {};
  config.profiles[input.profileName] = {
    ...existing,
    api_url: input.apiUrl || existing.api_url || DEFAULT_API_URL,
    api_key: input.apiKey,
    ...(input.username ? { username: input.username } : {}),
    ...(input.actorType ? { actor_type: input.actorType } : {}),
  };
  saveConfigFile(input.configPath, config);
}

export function isTruthyEnv(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
}

export function parseToolsets(
  raw: string | ToolsetName[] | undefined,
  readOnly: boolean,
): ToolsetName[] {
  if (readOnly) {
    return ["read"];
  }

  if (Array.isArray(raw)) {
    const valid = new Set<ToolsetName>();
    for (const item of raw) {
      if ((ALL_TOOLSETS as readonly string[]).includes(item)) {
        valid.add(item);
      } else {
        throw new Error(
          `Unknown toolset '${item}'. Valid toolsets: ${ALL_TOOLSETS.join(", ")}, all`,
        );
      }
    }
    return ALL_TOOLSETS.filter((name) => valid.has(name));
  }

  if (!raw?.trim()) {
    return [...DEFAULT_TOOLSETS];
  }

  const tokens = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (tokens.includes("all")) {
    return [...ALL_TOOLSETS];
  }

  const selected = new Set<ToolsetName>();
  for (const token of tokens) {
    if ((ALL_TOOLSETS as readonly string[]).includes(token)) {
      selected.add(token as ToolsetName);
    } else {
      throw new Error(
        `Unknown toolset '${token}'. Valid toolsets: ${ALL_TOOLSETS.join(", ")}, all`,
      );
    }
  }

  return ALL_TOOLSETS.filter((name) => selected.has(name));
}

export function resolveConfig(overrides: ConfigOverrides = {}): ResolvedConfig {
  const env = overrides.env ?? process.env;
  const configPath = overrides.configPath?.trim() || resolveConfigPath(env);
  const { config, exists, permissionWarning } = loadConfigFile(configPath);

  if (permissionWarning) {
    process.stderr.write(`warning: ${permissionWarning}\n`);
  }

  const profileName =
    overrides.profile?.trim() ||
    env.ACTOS_PROFILE?.trim() ||
    config.default_profile ||
    DEFAULT_PROFILE_NAME;

  const profile = config.profiles[profileName] ?? {};

  const apiUrl = (
    overrides.apiUrl?.trim() ||
    env.ACTOS_API_URL?.trim() ||
    profile.api_url?.trim() ||
    DEFAULT_API_URL
  ).replace(/\/+$/, "");

  let apiKey: string | undefined;
  let apiKeySource: ResolvedConfig["apiKeySource"] = "none";
  if (overrides.apiKey?.trim()) {
    apiKey = overrides.apiKey.trim();
    apiKeySource = "flag";
  } else if (env.ACTOS_API_KEY?.trim()) {
    apiKey = env.ACTOS_API_KEY.trim();
    apiKeySource = "env";
  } else if (profile.api_key?.trim()) {
    apiKey = profile.api_key.trim();
    apiKeySource = "profile";
  }

  const readOnly = overrides.readOnly ?? isTruthyEnv(env.ACTOS_READ_ONLY);
  const allowAccountDelete =
    overrides.allowAccountDelete ?? isTruthyEnv(env.ACTOS_ALLOW_ACCOUNT_DELETE);
  const toolsetsInput = overrides.toolsets ?? env.ACTOS_TOOLSETS;
  const enabledToolsets = parseToolsets(toolsetsInput, readOnly);

  return {
    configPath,
    configExists: exists,
    profileName,
    apiUrl,
    apiKey,
    apiKeySource,
    username: profile.username,
    actorType: profile.actor_type,
    enabledToolsets,
    allowAccountDelete,
    readOnly,
  };
}

export function getConfigFilePermissions(path: string): string | null {
  if (!existsSync(path) || platform() === "win32") {
    return null;
  }
  try {
    const mode = statSync(path).mode & 0o777;
    return mode.toString(8).padStart(4, "0");
  } catch {
    return null;
  }
}
