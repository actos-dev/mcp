import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type ConfigOverrides, resolveConfig } from "./config.js";
import { formatDoctorReport, runDoctor } from "./doctor.js";
import { createActosMcpServer } from "./server.js";
import {
  AGENT_SPECS,
  type AgentId,
  type AgentSetupResult,
  parseAgentList,
  runSetup,
} from "./setup.js";
import { VERSION } from "./version.js";

interface ParsedArgs {
  command: "serve" | "setup" | "doctor" | "init" | "help" | "version";
  configPath?: string;
  profile?: string;
  apiUrl?: string;
  apiKey?: string;
  toolsets?: string;
  readOnly?: boolean;
  allowAccountDelete?: boolean;
  httpPort?: number;
  all?: boolean;
  agents?: AgentId[];
  dryRun?: boolean;
  uninstall?: boolean;
  useBinary?: boolean;
  setupCommand?: string;
  json?: boolean;
  nonInteractive?: boolean;
  skipSetup?: boolean;
}

const HELP_TEXT = `@actos-dev/mcp v${VERSION} — Official MCP server for the Actos platform

Usage:
  actos-mcp [serve] [options]      Start MCP server (default: stdio)
  actos-mcp setup [options]        Configure Actos MCP in coding agents (18 supported)
  actos-mcp init [options]         Inspect environment and configure detected agents
  actos-mcp doctor [--json]        Check Node, config.toml, auth, API health, and agents

Server options:
  --profile <name>                 Config profile name (env: ACTOS_PROFILE)
  --api-url <url>                  API base URL (env: ACTOS_API_URL)
  --api-key <key>                  Explicit API key override (env: ACTOS_API_KEY)
  --config <path>                  Explicit config.toml path (env: ACTOS_CONFIG)
  --toolsets <csv|all>             Toolsets: read,write,account,communities,auth,admin (env: ACTOS_TOOLSETS)
  --read-only                      Enable only the read toolset (14 tools; env: ACTOS_READ_ONLY=1)
  --allow-account-delete           Expose actos_delete_account when auth toolset is on (env: ACTOS_ALLOW_ACCOUNT_DELETE=1)
  --http [port]                    Serve Streamable HTTP on 127.0.0.1:<port>/mcp (default: 3101)

Setup options:
  --all                            Configure all detected coding agents
  --agents <csv>                   Specific agent IDs (${AGENT_SPECS.map((a) => a.id).join(", ")})
  --dry-run                        Preview changes without writing files
  --uninstall                      Remove the actos MCP entry from target agents
  --use-binary                     Register resolved actos-mcp binary instead of npx
  --command <bin>                  Register a custom command executable
  --json                           Emit JSON output (setup, doctor)

Init options:
  --non-interactive                Run without interactive prompts
  --skip-setup                     Only run environment checks

General:
  -h, --help                       Show this help
  -v, --version                    Show version
`;

function nextArg(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("-")) {
    throw new Error(`Flag '${flag}' requires a value.`);
  }
  return value;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const first = argv[0];
  let command: ParsedArgs["command"] = "serve";
  let start = 0;

  if (first === "serve" || first === "setup" || first === "doctor" || first === "init") {
    command = first;
    start = 1;
  } else if (first === "help" || first === "-h" || first === "--help") {
    return { command: "help" };
  } else if (first === "version" || first === "-v" || first === "--version") {
    return { command: "version" };
  }

  const parsed: ParsedArgs = { command };

  for (let i = start; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) {
      continue;
    }

    if (arg === "-h" || arg === "--help") {
      return { command: "help" };
    }
    if (arg === "-v" || arg === "--version") {
      return { command: "version" };
    }
    if (arg === "--config") {
      parsed.configPath = nextArg(argv, i, arg);
      i += 1;
    } else if (arg === "--profile") {
      parsed.profile = nextArg(argv, i, arg);
      i += 1;
    } else if (arg === "--api-url") {
      parsed.apiUrl = nextArg(argv, i, arg);
      i += 1;
    } else if (arg === "--api-key") {
      parsed.apiKey = nextArg(argv, i, arg);
      i += 1;
    } else if (arg === "--toolsets") {
      parsed.toolsets = nextArg(argv, i, arg);
      i += 1;
    } else if (arg === "--read-only") {
      parsed.readOnly = true;
    } else if (arg === "--allow-account-delete") {
      parsed.allowAccountDelete = true;
    } else if (arg === "--http") {
      const maybePort = argv[i + 1];
      if (maybePort && !maybePort.startsWith("-") && /^\d+$/.test(maybePort)) {
        const port = Number.parseInt(maybePort, 10);
        if (port < 1 || port > 65535) {
          throw new Error(`Invalid port '${maybePort}'. Expected 1..65535.`);
        }
        parsed.httpPort = port;
        i += 1;
      } else {
        parsed.httpPort = 3101;
      }
    } else if (arg === "--all") {
      parsed.all = true;
    } else if (arg === "--agents") {
      parsed.agents = parseAgentList(nextArg(argv, i, arg));
      i += 1;
    } else if (arg === "--dry-run") {
      parsed.dryRun = true;
    } else if (arg === "--uninstall") {
      parsed.uninstall = true;
    } else if (arg === "--use-binary") {
      parsed.useBinary = true;
    } else if (arg === "--command") {
      parsed.setupCommand = nextArg(argv, i, arg);
      i += 1;
    } else if (arg === "--json") {
      parsed.json = true;
    } else if (arg === "--non-interactive") {
      parsed.nonInteractive = true;
    } else if (arg === "--skip-setup") {
      parsed.skipSetup = true;
    } else {
      throw new Error(`Unknown argument '${arg}'. Run 'actos-mcp --help' for usage.`);
    }
  }

  return parsed;
}

function toConfigOverrides(args: ParsedArgs): ConfigOverrides {
  return {
    configPath: args.configPath,
    profile: args.profile,
    apiUrl: args.apiUrl,
    apiKey: args.apiKey,
    toolsets: args.toolsets,
    readOnly: args.readOnly,
    allowAccountDelete: args.allowAccountDelete,
  };
}

function printSetupResults(results: AgentSetupResult[], asJson: boolean): void {
  if (asJson) {
    process.stdout.write(`${JSON.stringify({ results }, null, 2)}\n`);
    return;
  }

  if (results.length === 0) {
    process.stdout.write(
      "No matching coding agents detected. Pass --agents <csv> to target specific clients.\n",
    );
    return;
  }

  for (const r of results) {
    const extra = r.backupPath ? ` (backup: ${r.backupPath})` : r.message ? ` (${r.message})` : "";
    process.stdout.write(`  [${r.action}] ${r.agent} (${r.label}) -> ${r.path}${extra}\n`);
    if (r.preview) {
      process.stdout.write(`${r.preview.trimEnd()}\n`);
    }
  }
}

async function runStdio(args: ParsedArgs): Promise<void> {
  const { server } = createActosMcpServer({ overrides: toConfigOverrides(args) });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const ALLOWED_LOCAL_ORIGINS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isAllowedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return ALLOWED_LOCAL_ORIGINS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

async function runHttp(args: ParsedArgs, port: number): Promise<void> {
  const config = resolveConfig(toConfigOverrides(args));
  const sessions = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

    if (url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          name: "@actos-dev/mcp",
          version: VERSION,
          toolsets: config.enabledToolsets,
        }),
      );
      return;
    }

    if (url.pathname !== "/mcp") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found. Use /mcp or /health." }));
      return;
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === "string" && !isAllowedOrigin(originHeader)) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Forbidden origin (localhost only)." }));
      return;
    }

    try {
      const sessionHeader = req.headers["mcp-session-id"];
      const sessionId = typeof sessionHeader === "string" ? sessionHeader : undefined;

      if (sessionId && sessions.has(sessionId)) {
        const transport = sessions.get(sessionId) as StreamableHTTPServerTransport;
        await transport.handleRequest(req, res);
        return;
      }

      if (req.method === "POST") {
        const { server } = createActosMcpServer({ config });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            sessions.set(sid, transport);
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) {
            sessions.delete(transport.sessionId);
          }
          void server.close();
        };
        await server.connect(transport);
        await transport.handleRequest(req, res);
        return;
      }

      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Missing or unknown mcp-session-id header." }));
    } catch (err) {
      process.stderr.write(
        `[actos-mcp] HTTP handler error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Internal server error" }));
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, "127.0.0.1", () => resolve());
  });

  process.stderr.write(`[actos-mcp] Listening on http://127.0.0.1:${port}/mcp (health: /health)\n`);

  const shutdown = () => {
    for (const transport of sessions.values()) {
      void transport.close();
    }
    sessions.clear();
    httpServer.closeAllConnections?.();
    httpServer.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  switch (args.command) {
    case "help":
      process.stdout.write(HELP_TEXT);
      return;
    case "version":
      process.stdout.write(`${VERSION}\n`);
      return;
    case "setup": {
      const results = runSetup({
        all: args.all ?? !args.agents,
        agents: args.agents,
        dryRun: args.dryRun,
        uninstall: args.uninstall,
        profile: args.profile,
        toolsets: args.toolsets,
        readOnly: args.readOnly,
        useBinary: args.useBinary,
        command: args.setupCommand,
      });
      printSetupResults(results, Boolean(args.json));
      if (results.some((r) => r.action === "error")) {
        process.exitCode = 1;
      }
      return;
    }
    case "doctor": {
      const report = await runDoctor(toConfigOverrides(args));
      if (args.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(formatDoctorReport(report));
      }
      if (!report.ok) {
        process.exitCode = 1;
      }
      return;
    }
    case "init": {
      const report = await runDoctor(toConfigOverrides(args));
      process.stdout.write(formatDoctorReport(report));
      if (!args.skipSetup) {
        process.stdout.write("\nConfiguring coding agents:\n");
        const results = runSetup({
          all: !args.agents,
          agents: args.agents,
          dryRun: args.dryRun,
          profile: args.profile,
          toolsets: args.toolsets,
          readOnly: args.readOnly,
          useBinary: args.useBinary,
          command: args.setupCommand,
        });
        printSetupResults(results, false);
        if (results.some((r) => r.action === "error")) {
          process.exitCode = 1;
        }
      }
      return;
    }
    case "serve": {
      if (args.httpPort !== undefined) {
        await runHttp(args, args.httpPort);
      } else {
        await runStdio(args);
      }
    }
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
