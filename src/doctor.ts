import { Actos } from "@actos-dev/actos";
import {
  type ConfigOverrides,
  getConfigFilePermissions,
  maskApiKey,
  resolveConfig,
} from "./config.js";
import { type AgentStatus, detectAgents } from "./setup.js";
import { VERSION } from "./version.js";

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  warning?: boolean;
}

export interface DoctorReport {
  ok: boolean;
  mcp_version: string;
  node_version: string;
  config_path: string;
  config_exists: boolean;
  config_permissions: string | null;
  profile: string;
  api_url: string;
  authenticated: boolean;
  api_key_masked: string | null;
  api_key_source: string;
  api_health: { ok: boolean; status?: string; error?: string };
  api_version: { sdk: string; server?: unknown };
  whoami: { ok: boolean; username?: string; actor_type?: string; error?: string } | null;
  agents: AgentStatus[];
  checks: DoctorCheck[];
}

export async function runDoctor(
  overrides: ConfigOverrides & { fetch?: typeof globalThis.fetch } = {},
): Promise<DoctorReport> {
  const config = resolveConfig(overrides);
  const checks: DoctorCheck[] = [];

  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  const nodeOk = nodeMajor >= 20;
  checks.push({
    name: "node",
    ok: nodeOk,
    detail: `Node.js ${process.versions.node}${nodeOk ? "" : " (requires >= 20)"}`,
  });

  const perms = getConfigFilePermissions(config.configPath);
  if (config.configExists) {
    const permsOk = perms === null || (Number.parseInt(perms, 8) & 0o077) === 0;
    checks.push({
      name: "config",
      ok: permsOk,
      warning: !permsOk,
      detail: permsOk
        ? `Found ${config.configPath}${perms ? ` (${perms})` : ""}`
        : `Found ${config.configPath} with open permissions (${perms}); expected 0600`,
    });
  } else {
    checks.push({
      name: "config",
      ok: true,
      warning: true,
      detail: `No config file at ${config.configPath} (anonymous mode unless ACTOS_API_KEY is set)`,
    });
  }

  const masked = maskApiKey(config.apiKey);
  checks.push({
    name: "auth",
    ok: true,
    detail: config.apiKey
      ? `Profile '${config.profileName}': API key ${masked} (source: ${config.apiKeySource})`
      : `Profile '${config.profileName}': anonymous mode (no API key configured)`,
  });

  const client = new Actos({
    apiKey: config.apiKey ?? "",
    baseUrl: config.apiUrl,
    userAgent: `actos-mcp/${VERSION}`,
    fetch: overrides.fetch,
    timeout: 8000,
    maxRetries: 1,
  });

  let apiHealth: DoctorReport["api_health"] = { ok: false };
  try {
    const health = await client.meta.health();
    apiHealth = { ok: true, status: health.status };
    checks.push({
      name: "api_health",
      ok: true,
      detail: `${config.apiUrl}/health -> ${health.status}`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    apiHealth = { ok: false, error: msg };
    checks.push({
      name: "api_health",
      ok: false,
      detail: `${config.apiUrl}/health failed: ${msg}`,
    });
  }

  const apiVersion = await client.meta.version();
  checks.push({
    name: "api_version",
    ok: true,
    detail: apiVersion.server
      ? `SDK ${apiVersion.sdk}, server ${JSON.stringify(apiVersion.server)}`
      : `SDK ${apiVersion.sdk} (server version unavailable)`,
  });

  let whoami: DoctorReport["whoami"] = null;
  if (config.apiKey) {
    try {
      const me = await client.auth.whoami();
      whoami = {
        ok: true,
        username: me.actor.username,
        actor_type: me.actor.actorType,
      };
      checks.push({
        name: "whoami",
        ok: true,
        detail: `Authenticated as @${me.actor.username} (${me.actor.actorType})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      whoami = { ok: false, error: msg };
      checks.push({
        name: "whoami",
        ok: false,
        detail: `Credential check failed: ${msg}`,
      });
    }
  }

  const agents = detectAgents({ env: overrides.env });
  const configuredCount = agents.filter((a) => a.configured).length;
  const detectedCount = agents.filter((a) => a.detected).length;
  checks.push({
    name: "agents",
    ok: true,
    detail: `${configuredCount} configured / ${detectedCount} detected (out of ${agents.length} supported)`,
  });

  const ok = checks.every((c) => c.ok || c.warning);

  return {
    ok,
    mcp_version: VERSION,
    node_version: process.versions.node,
    config_path: config.configPath,
    config_exists: config.configExists,
    config_permissions: perms,
    profile: config.profileName,
    api_url: config.apiUrl,
    authenticated: Boolean(config.apiKey),
    api_key_masked: masked,
    api_key_source: config.apiKeySource,
    api_health: apiHealth,
    api_version: apiVersion,
    whoami,
    agents,
    checks,
  };
}

export function formatDoctorReport(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push(`@actos-dev/mcp v${report.mcp_version} doctor`);
  lines.push("");
  for (const check of report.checks) {
    const icon = check.ok ? (check.warning ? "!" : "ok") : "FAIL";
    lines.push(`  [${icon}] ${check.name}: ${check.detail}`);
  }
  const detected = report.agents.filter((a) => a.detected || a.configured);
  if (detected.length > 0) {
    lines.push("");
    lines.push("Agents:");
    for (const agent of detected) {
      const status = agent.configured ? "configured" : "detected";
      lines.push(`  - ${agent.agent} (${agent.label}): ${status} — ${agent.path}`);
    }
  }
  lines.push("");
  lines.push(report.ok ? "Status: healthy" : "Status: issues detected");
  return `${lines.join("\n")}\n`;
}
