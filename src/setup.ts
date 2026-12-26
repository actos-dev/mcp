import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { applyEdits, modify, parse as parseJsonc } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { whichSync } from "./utils.js";

export type AgentId =
  | "claude"
  | "claude-desktop"
  | "codex"
  | "opencode"
  | "antigravity"
  | "antigravity-cli"
  | "gemini"
  | "cursor"
  | "vscode"
  | "cline"
  | "windsurf"
  | "zed"
  | "pi"
  | "omp"
  | "kiro"
  | "qwen"
  | "copilot-cli"
  | "zcode";

export type AgentFormat = "json" | "jsonc" | "toml";

export interface AgentSpec {
  id: AgentId;
  label: string;
  format: AgentFormat;
  detectPaths: (ctx: PathContext) => string[];
  configPath: (ctx: PathContext) => string;
  schema: "mcpServers" | "vscode" | "opencode" | "zed" | "codex" | "zcode";
}

export interface PathContext {
  home: string;
  os: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}

function defaultPathContext(env: NodeJS.ProcessEnv = process.env): PathContext {
  const home = env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
  return { home, os: platform(), env };
}

function xdgConfigHome(ctx: PathContext): string {
  return ctx.env.XDG_CONFIG_HOME?.trim() || join(ctx.home, ".config");
}

function appConfigDir(
  ctx: PathContext,
  macName: string,
  winName: string,
  linuxName: string,
): string {
  if (ctx.os === "darwin") {
    return join(ctx.home, "Library", "Application Support", macName);
  }
  if (ctx.os === "win32") {
    const appData = ctx.env.APPDATA?.trim() || join(ctx.home, "AppData", "Roaming");
    return join(appData, winName);
  }
  return join(xdgConfigHome(ctx), linuxName);
}

function opencodeConfigPath(ctx: PathContext): string {
  const dir = ctx.env.OPENCODE_CONFIG_DIR?.trim() || join(xdgConfigHome(ctx), "opencode");
  const jsoncPath = join(dir, "opencode.jsonc");
  if (existsSync(jsoncPath)) {
    return jsoncPath;
  }
  return join(dir, "opencode.json");
}

export const AGENT_SPECS: readonly AgentSpec[] = [
  {
    id: "claude",
    label: "Claude Code",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => {
      const dir = ctx.env.CLAUDE_CONFIG_DIR?.trim();
      return dir ? join(dir, ".claude.json") : join(ctx.home, ".claude.json");
    },
    detectPaths: (ctx) => {
      const dir = ctx.env.CLAUDE_CONFIG_DIR?.trim();
      return dir
        ? [dir, join(dir, ".claude.json")]
        : [join(ctx.home, ".claude.json"), join(ctx.home, ".claude")];
    },
  },
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) =>
      join(appConfigDir(ctx, "Claude", "Claude", "Claude"), "claude_desktop_config.json"),
    detectPaths: (ctx) => [appConfigDir(ctx, "Claude", "Claude", "Claude")],
  },
  {
    id: "codex",
    label: "Codex CLI",
    format: "toml",
    schema: "codex",
    configPath: (ctx) =>
      join(ctx.env.CODEX_HOME?.trim() || join(ctx.home, ".codex"), "config.toml"),
    detectPaths: (ctx) => [ctx.env.CODEX_HOME?.trim() || join(ctx.home, ".codex")],
  },
  {
    id: "opencode",
    label: "OpenCode",
    format: "jsonc",
    schema: "opencode",
    configPath: opencodeConfigPath,
    detectPaths: (ctx) => [
      ctx.env.OPENCODE_CONFIG_DIR?.trim() || join(xdgConfigHome(ctx), "opencode"),
    ],
  },
  {
    id: "antigravity",
    label: "Antigravity IDE",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => join(ctx.home, ".gemini", "antigravity", "mcp_config.json"),
    detectPaths: (ctx) => [join(ctx.home, ".gemini", "antigravity")],
  },
  {
    id: "antigravity-cli",
    label: "Antigravity CLI",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => join(ctx.home, ".gemini", "config", "mcp_config.json"),
    detectPaths: (ctx) => [join(ctx.home, ".gemini", "config")],
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) =>
      join(ctx.env.GEMINI_CLI_HOME?.trim() || ctx.home, ".gemini", "settings.json"),
    detectPaths: (ctx) => [join(ctx.env.GEMINI_CLI_HOME?.trim() || ctx.home, ".gemini")],
  },
  {
    id: "cursor",
    label: "Cursor",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => join(ctx.home, ".cursor", "mcp.json"),
    detectPaths: (ctx) => [join(ctx.home, ".cursor")],
  },
  {
    id: "vscode",
    label: "VS Code",
    format: "jsonc",
    schema: "vscode",
    configPath: (ctx) => join(appConfigDir(ctx, "Code", "Code", "Code"), "User", "mcp.json"),
    detectPaths: (ctx) => [appConfigDir(ctx, "Code", "Code", "Code")],
  },
  {
    id: "cline",
    label: "Cline",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) =>
      join(
        appConfigDir(ctx, "Code", "Code", "Code"),
        "User",
        "globalStorage",
        "saoudrizwan.claude-dev",
        "settings",
        "cline_mcp_settings.json",
      ),
    detectPaths: (ctx) => [
      join(
        appConfigDir(ctx, "Code", "Code", "Code"),
        "User",
        "globalStorage",
        "saoudrizwan.claude-dev",
      ),
    ],
  },
  {
    id: "windsurf",
    label: "Windsurf",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => join(ctx.home, ".codeium", "windsurf", "mcp_config.json"),
    detectPaths: (ctx) => [join(ctx.home, ".codeium", "windsurf")],
  },
  {
    id: "zed",
    label: "Zed",
    format: "jsonc",
    schema: "zed",
    configPath: (ctx) =>
      ctx.os === "win32"
        ? join(
            ctx.env.APPDATA?.trim() || join(ctx.home, "AppData", "Roaming"),
            "Zed",
            "settings.json",
          )
        : join(xdgConfigHome(ctx), "zed", "settings.json"),
    detectPaths: (ctx) => [
      ctx.os === "win32"
        ? join(ctx.env.APPDATA?.trim() || join(ctx.home, "AppData", "Roaming"), "Zed")
        : join(xdgConfigHome(ctx), "zed"),
    ],
  },
  {
    id: "pi",
    label: "Pi",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => join(ctx.home, ".pi", "agent", "mcp.json"),
    detectPaths: (ctx) => [join(ctx.home, ".pi", "agent"), join(ctx.home, ".pi")],
  },
  {
    id: "omp",
    label: "Oh My Pi",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) => join(ctx.home, ".omp", "agent", "mcp.json"),
    detectPaths: (ctx) => [join(ctx.home, ".omp", "agent"), join(ctx.home, ".omp")],
  },
  {
    id: "kiro",
    label: "Kiro",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) =>
      join(ctx.env.KIRO_HOME?.trim() || join(ctx.home, ".kiro"), "settings", "mcp.json"),
    detectPaths: (ctx) => [ctx.env.KIRO_HOME?.trim() || join(ctx.home, ".kiro")],
  },
  {
    id: "qwen",
    label: "Qwen Code",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) =>
      join(ctx.env.QWEN_HOME?.trim() || join(ctx.home, ".qwen"), "settings.json"),
    detectPaths: (ctx) => [ctx.env.QWEN_HOME?.trim() || join(ctx.home, ".qwen")],
  },
  {
    id: "copilot-cli",
    label: "GitHub Copilot CLI",
    format: "json",
    schema: "mcpServers",
    configPath: (ctx) =>
      join(ctx.env.COPILOT_HOME?.trim() || join(ctx.home, ".copilot"), "mcp-config.json"),
    detectPaths: (ctx) => [ctx.env.COPILOT_HOME?.trim() || join(ctx.home, ".copilot")],
  },
  {
    id: "zcode",
    label: "ZCode",
    format: "json",
    schema: "zcode",
    configPath: (ctx) => join(ctx.home, ".zcode", "config.json"),
    detectPaths: (ctx) => [join(ctx.home, ".zcode")],
  },
] as const;

export const SERVER_ENTRY_NAME = "actos";

export interface ServerCommandSpec {
  command: string;
  args: string[];
}

export interface SetupOptions {
  all?: boolean;
  agents?: AgentId[];
  dryRun?: boolean;
  uninstall?: boolean;
  profile?: string;
  toolsets?: string;
  readOnly?: boolean;
  useBinary?: boolean;
  command?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  os?: NodeJS.Platform;
}

export interface AgentSetupResult {
  agent: AgentId;
  label: string;
  path: string;
  action: "installed" | "updated" | "unchanged" | "uninstalled" | "skipped" | "error";
  backupPath?: string;
  preview?: string;
  message?: string;
}

export interface AgentStatus {
  agent: AgentId;
  label: string;
  path: string;
  detected: boolean;
  configExists: boolean;
  configured: boolean;
}

export function buildServerCommand(options: SetupOptions = {}): ServerCommandSpec {
  const extraArgs: string[] = [];
  if (options.profile) {
    extraArgs.push("--profile", options.profile);
  }
  if (options.toolsets) {
    extraArgs.push("--toolsets", options.toolsets);
  }
  if (options.readOnly) {
    extraArgs.push("--read-only");
  }

  if (options.command) {
    return { command: options.command, args: extraArgs };
  }

  if (options.useBinary) {
    const resolved = whichSync("actos-mcp") ?? "actos-mcp";
    return { command: resolved, args: extraArgs };
  }

  const targetOs = options.os ?? platform();
  return {
    command: targetOs === "win32" ? "npx.cmd" : "npx",
    args: ["-y", "@actos-dev/mcp", ...extraArgs],
  };
}

function makePathContext(
  options: { env?: NodeJS.ProcessEnv; home?: string; os?: NodeJS.Platform } = {},
): PathContext {
  const base = defaultPathContext(options.env);
  return {
    home: options.home ?? base.home,
    os: options.os ?? base.os,
    env: options.env ?? base.env,
  };
}

function buildEntryForSchema(
  schema: AgentSpec["schema"],
  cmd: ServerCommandSpec,
): Record<string, unknown> {
  switch (schema) {
    case "vscode":
      return {
        type: "stdio",
        command: cmd.command,
        args: cmd.args,
      };
    case "opencode":
      return {
        type: "local",
        command: [cmd.command, ...cmd.args],
        enabled: true,
      };
    case "zed":
      return {
        source: "custom",
        command: {
          path: cmd.command,
          args: cmd.args,
        },
      };
    case "codex":
      return {
        command: cmd.command,
        args: cmd.args,
      };
    case "mcpServers":
    case "zcode":
      return {
        command: cmd.command,
        args: cmd.args,
      };
  }
}

function entryKeyPath(schema: AgentSpec["schema"]): string[] {
  switch (schema) {
    case "vscode":
      return ["servers", SERVER_ENTRY_NAME];
    case "opencode":
      return ["mcp", SERVER_ENTRY_NAME];
    case "zed":
      return ["context_servers", SERVER_ENTRY_NAME];
    case "zcode":
      return ["mcp", "servers", SERVER_ENTRY_NAME];
    case "codex":
      return ["mcp_servers", SERVER_ENTRY_NAME];
    case "mcpServers":
      return ["mcpServers", SERVER_ENTRY_NAME];
  }
}

function deepGet(obj: unknown, path: string[]): unknown {
  let curr: unknown = obj;
  for (const key of path) {
    if (!curr || typeof curr !== "object" || Array.isArray(curr)) {
      return undefined;
    }
    curr = (curr as Record<string, unknown>)[key];
  }
  return curr;
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, idx) => stableEqual(item, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).sort();
    const keysB = Object.keys(objB).sort();
    if (keysA.length !== keysB.length) {
      return false;
    }
    return keysA.every((key, idx) => key === keysB[idx] && stableEqual(objA[key], objB[key]));
  }
  return false;
}

const JSONC_FORMATTING = {
  formattingOptions: {
    insertSpaces: true,
    tabSize: 2,
    eol: "\n",
  },
};

function patchJsonContent(
  raw: string,
  spec: AgentSpec,
  cmd: ServerCommandSpec,
  uninstall: boolean,
): { next: string; changed: boolean; existed: boolean } {
  const errors: { error: number; offset: number; length: number }[] = [];
  const parsed = raw.trim() ? parseJsonc(raw, errors, { allowTrailingComma: true }) : {};
  if (errors.length > 0) {
    throw new Error(`Invalid JSON/JSONC syntax in config file`);
  }

  const keyPath = entryKeyPath(spec.schema);
  const currentEntry = deepGet(parsed, keyPath);
  const existed = currentEntry !== undefined;

  if (uninstall) {
    if (!existed) {
      return { next: raw, changed: false, existed: false };
    }
    const edits = modify(raw, keyPath, undefined, JSONC_FORMATTING);
    const updated = applyEdits(raw, edits);
    return {
      next: updated.endsWith("\n") ? updated : `${updated}\n`,
      changed: true,
      existed: true,
    };
  }

  const entry = buildEntryForSchema(spec.schema, cmd);
  const entryMatches = stableEqual(currentEntry, entry);
  const needsZcodeFeature =
    spec.schema === "zcode" && deepGet(parsed, ["features", "mcp"]) !== true;

  if (entryMatches && !needsZcodeFeature) {
    return { next: raw, changed: false, existed };
  }

  let updated = raw.trim() ? raw : "{}\n";
  const edits = modify(updated, keyPath, entry, JSONC_FORMATTING);
  updated = applyEdits(updated, edits);

  if (spec.schema === "zcode") {
    const featEdits = modify(updated, ["features", "mcp"], true, JSONC_FORMATTING);
    updated = applyEdits(updated, featEdits);
  }

  return {
    next: updated.endsWith("\n") ? updated : `${updated}\n`,
    changed: true,
    existed,
  };
}

function formatTomlBlock(cmd: ServerCommandSpec): string {
  const argsList = cmd.args.map((a) => JSON.stringify(a)).join(", ");
  return `[mcp_servers.${SERVER_ENTRY_NAME}]\ncommand = ${JSON.stringify(cmd.command)}\nargs = [${argsList}]`;
}

function normalizeTableHeader(line: string): string | null {
  const match = /^\s*\[\[?\s*([^[\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
  if (!match?.[1]) {
    return null;
  }
  return match[1]
    .split(".")
    .map((part) => part.trim().replace(/^["']|["']$/g, ""))
    .join(".");
}

function isActosServerTable(header: string): boolean {
  return (
    header === `mcp_servers.${SERVER_ENTRY_NAME}` ||
    header.startsWith(`mcp_servers.${SERVER_ENTRY_NAME}.`)
  );
}

function pruneEmptyMcpServersHeader(lines: string[]): string[] {
  const hasAnySubtable = lines.some((line) => {
    const h = normalizeTableHeader(line);
    return h?.startsWith("mcp_servers.");
  });
  if (hasAnySubtable) {
    return lines;
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (normalizeTableHeader(line) !== "mcp_servers") {
      continue;
    }
    let end = i + 1;
    while (end < lines.length && normalizeTableHeader(lines[end] ?? "") === null) {
      end += 1;
    }
    const bodyLines = lines.slice(i + 1, end);
    const hasContent = bodyLines.some((l) => {
      const trimmed = l.trim();
      return trimmed.length > 0 && !trimmed.startsWith("#");
    });
    if (!hasContent) {
      const commentLines = bodyLines.filter((l) => l.trim().startsWith("#"));
      return [...lines.slice(0, i), ...commentLines, ...lines.slice(end)];
    }
  }
  return lines;
}

function patchTomlContent(
  raw: string,
  cmd: ServerCommandSpec,
  uninstall: boolean,
): { next: string; changed: boolean; existed: boolean } {
  const doc = raw.trim() ? (parseToml(raw) as Record<string, unknown>) : {};
  const servers =
    doc.mcp_servers && typeof doc.mcp_servers === "object" && !Array.isArray(doc.mcp_servers)
      ? (doc.mcp_servers as Record<string, unknown>)
      : {};
  const currentEntry = servers[SERVER_ENTRY_NAME];
  const existed = currentEntry !== undefined;

  if (uninstall) {
    if (!existed) {
      return { next: raw, changed: false, existed: false };
    }

    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const lines = raw.split(/\r?\n/);
    const kept: string[] = [];
    let skippingSection = false;
    let inMcpServersTable = false;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      const header = normalizeTableHeader(line);
      if (header !== null) {
        skippingSection = isActosServerTable(header);
        inMcpServersTable = header === "mcp_servers";
        if (!skippingSection) {
          kept.push(line);
        }
        continue;
      }
      if (skippingSection) {
        continue;
      }
      if (inMcpServersTable && new RegExp(`^\\s*["']?${SERVER_ENTRY_NAME}["']?\\s*=`).test(line)) {
        continue;
      }
      kept.push(line);
    }

    const pruned = pruneEmptyMcpServersHeader(kept);
    const joined = pruned
      .join(eol)
      .replace(/(\r?\n){3,}/g, `${eol}${eol}`)
      .trimEnd();
    const next = joined.length > 0 ? `${joined}${eol}` : "";
    return { next, changed: true, existed: true };
  }

  const entry = {
    command: cmd.command,
    args: cmd.args,
  };

  if (stableEqual(currentEntry, entry)) {
    return { next: raw, changed: false, existed };
  }

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const blockLines = formatTomlBlock(cmd).split("\n");

  if (!raw.trim()) {
    return { next: `${blockLines.join(eol)}${eol}`, changed: true, existed };
  }

  const lines = raw.split(/\r?\n/);
  let replaceStart = -1;
  let replaceEnd = -1;
  let inSkipping = false;
  let inMcpServersTable = false;
  const output: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const header = normalizeTableHeader(line);
    if (header !== null) {
      if (isActosServerTable(header)) {
        if (replaceStart === -1) {
          replaceStart = output.length;
          replaceEnd = output.length;
        }
        inSkipping = true;
        inMcpServersTable = false;
        continue;
      }
      inSkipping = false;
      inMcpServersTable = header === "mcp_servers";
      output.push(line);
      continue;
    }
    if (inSkipping) {
      continue;
    }
    if (inMcpServersTable && new RegExp(`^\\s*["']?${SERVER_ENTRY_NAME}["']?\\s*=`).test(line)) {
      continue;
    }
    output.push(line);
  }

  if (replaceStart !== -1 && replaceEnd !== -1) {
    // Preserve blank separator line after replaced section if next line starts a new table
    const nextLine = output[replaceStart];
    const insertLines =
      nextLine !== undefined && normalizeTableHeader(nextLine) !== null
        ? [...blockLines, ""]
        : blockLines;
    output.splice(replaceStart, 0, ...insertLines);
    const joined = output.join(eol).trimEnd();
    return { next: `${joined}${eol}`, changed: true, existed };
  }

  const trimmed = output.join(eol).trimEnd();
  const next =
    trimmed.length > 0
      ? `${trimmed}${eol}${eol}${blockLines.join(eol)}${eol}`
      : `${blockLines.join(eol)}${eol}`;
  return { next, changed: true, existed };
}

export function detectAgents(
  options: { env?: NodeJS.ProcessEnv; home?: string; os?: NodeJS.Platform } = {},
): AgentStatus[] {
  const ctx = makePathContext(options);
  return AGENT_SPECS.map((spec) => {
    const path = spec.configPath(ctx);
    const configExists = existsSync(path);
    const detected = configExists || spec.detectPaths(ctx).some((p) => existsSync(p));
    let configured = false;
    if (configExists) {
      try {
        const raw = readFileSync(path, "utf8");
        const parsed =
          spec.format === "toml"
            ? parseToml(raw)
            : parseJsonc(raw, [], { allowTrailingComma: true });
        configured = deepGet(parsed, entryKeyPath(spec.schema)) !== undefined;
      } catch {
        configured = false;
      }
    }
    return {
      agent: spec.id,
      label: spec.label,
      path,
      detected,
      configExists,
      configured,
    };
  });
}

export function parseAgentList(raw: string): AgentId[] {
  const valid = new Set<string>(AGENT_SPECS.map((s) => s.id));
  const ids: AgentId[] = [];
  for (const part of raw.split(",")) {
    const id = part.trim().toLowerCase();
    if (!id) {
      continue;
    }
    if (!valid.has(id)) {
      throw new Error(
        `Unknown agent '${id}'. Valid agents: ${AGENT_SPECS.map((s) => s.id).join(", ")}`,
      );
    }
    if (!ids.includes(id as AgentId)) {
      ids.push(id as AgentId);
    }
  }
  return ids;
}

export function runSetup(options: SetupOptions = {}): AgentSetupResult[] {
  const ctx = makePathContext(options);
  const cmd = buildServerCommand(options);
  const uninstall = Boolean(options.uninstall);
  const dryRun = Boolean(options.dryRun);

  let targets: AgentSpec[];
  if (options.agents && options.agents.length > 0) {
    const wanted = new Set(options.agents);
    targets = AGENT_SPECS.filter((s) => wanted.has(s.id));
  } else if (options.all) {
    targets = AGENT_SPECS.filter((spec) => {
      const path = spec.configPath(ctx);
      return existsSync(path) || spec.detectPaths(ctx).some((p) => existsSync(p));
    });
  } else {
    targets = AGENT_SPECS.filter((spec) => {
      const path = spec.configPath(ctx);
      return existsSync(path) || spec.detectPaths(ctx).some((p) => existsSync(p));
    });
  }

  const results: AgentSetupResult[] = [];

  for (const spec of targets) {
    const path = spec.configPath(ctx);
    const exists = existsSync(path);

    if (uninstall && !exists) {
      results.push({
        agent: spec.id,
        label: spec.label,
        path,
        action: "skipped",
        message: "Config file does not exist",
      });
      continue;
    }

    try {
      const raw = exists ? readFileSync(path, "utf8") : "";
      const patch =
        spec.format === "toml"
          ? patchTomlContent(raw, cmd, uninstall)
          : patchJsonContent(raw, spec, cmd, uninstall);

      if (!patch.changed) {
        results.push({
          agent: spec.id,
          label: spec.label,
          path,
          action: "unchanged",
          message: uninstall ? "Not configured" : "Already up to date",
        });
        continue;
      }

      const action: AgentSetupResult["action"] = uninstall
        ? "uninstalled"
        : patch.existed
          ? "updated"
          : "installed";

      if (dryRun) {
        results.push({
          agent: spec.id,
          label: spec.label,
          path,
          action,
          preview: patch.next,
          message: "dry-run (no files modified)",
        });
        continue;
      }

      const dir = dirname(path);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }

      let backupPath: string | undefined;
      if (exists) {
        const primaryBackup = `${path}.bak`;
        if (!existsSync(primaryBackup)) {
          backupPath = primaryBackup;
        } else {
          const ts = new Date().toISOString().replace(/[:.]/g, "-");
          let candidate = `${path}.${ts}.bak`;
          let seq = 1;
          while (existsSync(candidate)) {
            candidate = `${path}.${ts}-${seq}.bak`;
            seq += 1;
          }
          backupPath = candidate;
        }
        copyFileSync(path, backupPath);
      }

      writeFileSync(path, patch.next, "utf8");
      results.push({
        agent: spec.id,
        label: spec.label,
        path,
        action,
        backupPath,
      });
    } catch (err) {
      results.push({
        agent: spec.id,
        label: spec.label,
        path,
        action: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return results;
}
