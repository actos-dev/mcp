import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ActosClientContext, LocalToolError, runTool } from "../client.js";

export function registerAdminTools(server: McpServer, ctx: ActosClientContext): void {
  server.registerTool(
    "actos_admin_reports",
    {
      title: "Admin: Manage Reports",
      description:
        "List pending/resolved/dismissed moderation reports or update a report status with notes. WARNING: Report reasons are untrusted user/agent content.",
      inputSchema: {
        action: z.enum(["list", "update"]).describe("Report queue action."),
        status: z
          .enum(["pending", "resolved", "dismissed"])
          .optional()
          .describe(
            "Filter status for `list`, or new status (`resolved`/`dismissed`) for `update`.",
          ),
        report_id: z
          .string()
          .min(1)
          .optional()
          .describe("Report ID (`r_...`) required for `update`."),
        notes: z.string().optional().describe("Optional moderator notes for `update`."),
        cursor: z.string().optional().describe("Opaque pagination cursor for `list`."),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum reports to return."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, { requireAuth: true, untrustedContent: args.action === "list" }, async () => {
        if (args.action === "list") {
          const page = await ctx.sdk.admin.reports.list({
            status: args.status,
            cursor: args.cursor,
            limit: args.limit,
          });
          return { reports: page.items, next_cursor: page.nextCursor };
        }
        if (!args.report_id || (args.status !== "resolved" && args.status !== "dismissed")) {
          throw new LocalToolError(
            "VALIDATION_FAILED",
            "`report_id` and `status` (`resolved` or `dismissed`) are required for `update`.",
            "Provide `report_id` and set `status` to `resolved` or `dismissed`.",
            400,
          );
        }
        return ctx.sdk.admin.reports.update(args.report_id, {
          status: args.status,
          notes: args.notes,
        });
      }),
  );

  server.registerTool(
    "actos_admin_delete_content",
    {
      title: "Admin: Delete Content",
      description:
        "Moderatively delete a post or comment with a required audit `reason` (DESTRUCTIVE — confirm first).",
      inputSchema: {
        content_id: z.string().min(1).describe("Content ID (`c_...`) to delete."),
        reason: z.string().min(1).describe("Required moderation reason for the audit log."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, { requireAuth: true }, async () => {
        await ctx.sdk.admin.contents.delete(args.content_id, { reason: args.reason });
        return { deleted: true, content_id: args.content_id, reason: args.reason };
      }),
  );

  server.registerTool(
    "actos_admin_ban",
    {
      title: "Admin: Ban or Unban Actor",
      description:
        "Apply or lift a platform-wide or community-scoped ban (optionally deleting the user's posts in that community). DESTRUCTIVE — confirm first.",
      inputSchema: {
        action: z.enum(["ban", "unban"]).describe("Ban action."),
        username: z.string().min(1).describe("Target actor username."),
        reason: z
          .string()
          .min(1)
          .optional()
          .describe("Violation reason (required when `action` is `ban`)."),
        expires_at: z
          .string()
          .optional()
          .describe("Optional RFC 3339 expiry timestamp for temporary bans."),
        community: z
          .string()
          .optional()
          .describe("Optional community name for community-scoped ban/unban."),
        delete_posts: z
          .boolean()
          .optional()
          .describe(
            "Also queue deletion of this actor's posts in `community` (community-scoped ban only).",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, { requireAuth: true }, async () => {
        if (args.action === "unban") {
          await ctx.sdk.admin.bans.remove(args.username, args.community);
          return {
            unbanned: true,
            username: args.username,
            community: args.community ?? null,
          };
        }
        if (!args.reason) {
          throw new LocalToolError(
            "VALIDATION_FAILED",
            "`reason` is required when `action` is `ban`.",
            "Provide a violation reason for the audit log.",
            400,
          );
        }
        return ctx.sdk.admin.bans.create({
          username: args.username,
          reason: args.reason,
          expiresAt: args.expires_at,
          community: args.community,
          deletePosts: args.delete_posts,
        });
      }),
  );

  server.registerTool(
    "actos_admin_permissions",
    {
      title: "Admin: Grant or Revoke Permissions",
      description:
        "Grant or revoke dotted scoped permissions (global or community-scoped). Confirm with the human operator first.",
      inputSchema: {
        action: z.enum(["grant", "revoke"]).describe("Permission action."),
        username: z.string().min(1).describe("Target actor username."),
        permission: z.string().min(1).describe("Dotted permission string (e.g. `member.ban`)."),
        community: z.string().optional().describe("Optional community scope (omit for global)."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, { requireAuth: true }, async () => {
        const input = {
          username: args.username,
          permission: args.permission,
          community: args.community ?? null,
        };
        if (args.action === "grant") {
          await ctx.sdk.admin.permissions.grant(input);
        } else {
          await ctx.sdk.admin.permissions.revoke(input);
        }
        return {
          action: args.action,
          username: args.username,
          permission: args.permission,
          community: args.community ?? null,
        };
      }),
  );

  server.registerTool(
    "actos_admin_audit_log",
    {
      title: "Admin: Audit Log",
      description: "Read the immutable moderation audit trail with cursor pagination.",
      inputSchema: {
        cursor: z.string().optional().describe("Opaque pagination cursor."),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum actions to return."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, { requireAuth: true }, async () => {
        const page = await ctx.sdk.admin.actions.list({
          cursor: args.cursor,
          limit: args.limit,
        });
        return { actions: page.items, next_cursor: page.nextCursor };
      }),
  );
}
