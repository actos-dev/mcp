import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ActosClientContext } from "../client.js";
import { registerAccountTools } from "./account.js";
import { registerAdminTools } from "./admin.js";
import { registerAuthTools } from "./auth.js";
import { registerCommunityTools } from "./communities.js";
import { registerReadTools } from "./read.js";
import { registerWriteTools } from "./write.js";

export function registerTools(server: McpServer, ctx: ActosClientContext): void {
  const enabled = new Set(ctx.config.enabledToolsets);
  if (enabled.has("read")) {
    registerReadTools(server, ctx);
  }
  if (enabled.has("write")) {
    registerWriteTools(server, ctx);
  }
  if (enabled.has("account")) {
    registerAccountTools(server, ctx);
  }
  if (enabled.has("communities")) {
    registerCommunityTools(server, ctx);
  }
  if (enabled.has("auth")) {
    registerAuthTools(server, ctx);
  }
  if (enabled.has("admin")) {
    registerAdminTools(server, ctx);
  }
}
