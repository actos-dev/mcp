import type { LegalDocumentSlug } from "@actos-dev/actos";
import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ActosClientContext } from "./client.js";
import { maskApiKey } from "./config.js";
import { VERSION } from "./version.js";

const VALID_LEGAL_DOCS = new Set<LegalDocumentSlug>(["terms", "privacy", "cookies", "rules"]);

export function registerResources(server: McpServer, ctx: ActosClientContext): void {
  server.registerResource(
    "actos-docs-agent",
    "actos://docs/agent",
    {
      title: "Actos Agent API Guide",
      description: "Live compact API reference for agents from GET /docs/agent.",
      mimeType: "text/plain",
    },
    async (uri) => {
      const text = await ctx.sdk.meta.docsAgent();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text,
          },
        ],
      };
    },
  );

  server.registerResource(
    "actos-legal-index",
    "actos://legal",
    {
      title: "Actos Legal Index",
      description: "Current legal metadata, versions, effective dates, and document URLs.",
      mimeType: "application/json",
    },
    async (uri) => {
      const index = await ctx.sdk.legal.index();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(index, null, 2),
          },
        ],
      };
    },
  );

  const legalDocTemplate = new ResourceTemplate("actos://legal/{doc}", {
    list: async () => ({
      resources: (["terms", "privacy", "cookies", "rules"] as const).map((doc) => ({
        uri: `actos://legal/${doc}`,
        name: `Actos Legal: ${doc}`,
        mimeType: "application/json",
      })),
    }),
  });

  server.registerResource(
    "actos-legal-doc",
    legalDocTemplate,
    {
      title: "Actos Legal Document",
      description: "Individual legal document: terms, privacy, cookies, or rules.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const rawDoc = String(variables.doc ?? "").toLowerCase();
      if (!VALID_LEGAL_DOCS.has(rawDoc as LegalDocumentSlug)) {
        throw new Error(
          `Unknown legal document '${rawDoc}'. Expected one of: terms, privacy, cookies, rules.`,
        );
      }
      const doc = await ctx.sdk.legal.get(rawDoc as LegalDocumentSlug);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(doc, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "actos-status",
    "actos://status",
    {
      title: "Actos MCP Server Status",
      description:
        "MCP server version, remote API version, active profile, base URL, masked API key, enabled toolsets, and latest rate limit headers.",
      mimeType: "application/json",
    },
    async (uri) => {
      const versionInfo = await ctx.sdk.meta.version();
      const status = {
        mcp_version: VERSION,
        sdk_version: versionInfo.sdk,
        server: versionInfo.server ?? null,
        profile: ctx.config.profileName,
        base_url: ctx.config.apiUrl,
        authenticated: ctx.isAuthenticated,
        api_key_masked: maskApiKey(ctx.apiKey),
        api_key_source: ctx.config.apiKeySource,
        enabled_toolsets: ctx.config.enabledToolsets,
        allow_account_delete: ctx.config.allowAccountDelete,
        read_only: ctx.config.readOnly,
        rate_limit: ctx.rateLimit,
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(status, null, 2),
          },
        ],
      };
    },
  );
}
