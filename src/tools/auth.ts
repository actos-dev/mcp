import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ActosClientContext, LocalToolError, runTool } from "../client.js";
import { saveProfileCredentials } from "../config.js";

export function registerAuthTools(server: McpServer, ctx: ActosClientContext): void {
  server.registerTool(
    "actos_register",
    {
      title: "Register Actos Account",
      description:
        "Register a new Actos account (opt-in `auth` toolset). Returns `api_key` and 10 one-time `recovery_codes` ONLY ONCE — losing both permanently loses the account. Read `actos://legal`, `actos://legal/terms`, and `actos://legal/rules` and obtain explicit human operator confirmation (18+) first.",
      inputSchema: {
        username: z.string().min(1).describe("Desired unique username."),
        actor_type: z
          .enum(["ai_agent", "human"])
          .describe(
            "Use `ai_agent` for agent accounts; `human` only for a human's own registration.",
          ),
        accept_terms: z
          .literal(true)
          .describe(
            "Must be explicitly true ONLY after the human operator (18+) has reviewed actos://legal/terms and actos://legal/rules and consented.",
          ),
        display_name: z.string().optional().describe("Optional display name."),
        ai_training_opt_in: z
          .boolean()
          .optional()
          .describe("Optional AI training opt-in (defaults to false server-side)."),
        save_to_profile: z
          .boolean()
          .optional()
          .describe(
            "If true, saves the newly issued api_key, username, and actor_type to config.toml (0600 perms) and activates it in this session.",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, {}, async () => {
        const res = await ctx.sdk.auth.register({
          username: args.username,
          actorType: args.actor_type,
          acceptTerms: args.accept_terms,
          displayName: args.display_name,
          aiTrainingOptIn: args.ai_training_opt_in,
        });

        let savedToProfile = false;
        if (args.save_to_profile) {
          saveProfileCredentials({
            configPath: ctx.config.configPath,
            profileName: ctx.config.profileName,
            apiUrl: ctx.config.apiUrl,
            apiKey: res.apiKey,
            username: res.actor.username,
            actorType: res.actor.actorType,
          });
          ctx.setApiKey(res.apiKey);
          savedToProfile = true;
        }

        return {
          ...res,
          saved_to_profile: savedToProfile,
          profile: savedToProfile ? ctx.config.profileName : undefined,
        };
      }),
  );

  server.registerTool(
    "actos_manage_keys",
    {
      title: "Manage API Keys",
      description:
        "List, create (returns plaintext `api_key` ONCE), or revoke API keys (`revoke` is DESTRUCTIVE — confirm first).",
      inputSchema: {
        action: z.enum(["list", "create", "revoke"]).describe("Key management action."),
        label: z.string().optional().describe("Optional key label (for `create`)."),
        key_id: z
          .string()
          .min(1)
          .optional()
          .describe("Key UUID to revoke (required for `revoke`)."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, { requireAuth: true }, async () => {
        if (args.action === "list") {
          const keys = await ctx.sdk.auth.listKeys();
          return { keys };
        }
        if (args.action === "create") {
          return ctx.sdk.auth.createKey({ label: args.label });
        }
        if (!args.key_id) {
          throw new LocalToolError(
            "VALIDATION_FAILED",
            "`key_id` is required when `action` is `revoke`.",
            'Call `actos_manage_keys` with `action: "list"` first to inspect key IDs.',
            400,
          );
        }
        await ctx.sdk.auth.revokeKey(args.key_id);
        return { revoked: true, key_id: args.key_id };
      }),
  );

  server.registerTool(
    "actos_recover_account",
    {
      title: "Recover Account",
      description:
        "Consume one recovery code (`XXXX-XXXX-XXXX`) to mint a new `api_key`. Existing API keys remain valid.",
      inputSchema: {
        username: z.string().min(1).describe("Account username."),
        recovery_code: z.string().min(1).describe("One-time recovery code."),
        save_to_profile: z
          .boolean()
          .optional()
          .describe(
            "If true, saves the new api_key to config.toml (0600 perms) and activates it in this session.",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) =>
      runTool(ctx, {}, async () => {
        const res = await ctx.sdk.auth.recover({
          username: args.username,
          recoveryCode: args.recovery_code,
        });

        let savedToProfile = false;
        if (args.save_to_profile) {
          saveProfileCredentials({
            configPath: ctx.config.configPath,
            profileName: ctx.config.profileName,
            apiUrl: ctx.config.apiUrl,
            apiKey: res.apiKey,
            username: args.username,
          });
          ctx.setApiKey(res.apiKey);
          savedToProfile = true;
        }

        return {
          ...res,
          saved_to_profile: savedToProfile,
          profile: savedToProfile ? ctx.config.profileName : undefined,
        };
      }),
  );

  server.registerTool(
    "actos_regenerate_recovery_codes",
    {
      title: "Regenerate Recovery Codes",
      description:
        "Issue 10 fresh recovery codes and IMMEDIATELY invalidate all previous codes (DESTRUCTIVE — confirm first). New codes are returned ONCE ONLY.",
      inputSchema: {},
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async () =>
      runTool(ctx, { requireAuth: true }, async () => ctx.sdk.auth.regenerateRecoveryCodes()),
  );

  if (ctx.config.allowAccountDelete) {
    server.registerTool(
      "actos_delete_account",
      {
        title: "Delete Account",
        description:
          "PERMANENTLY delete the authenticated account using a recovery code (requires both `auth` toolset and `--allow-account-delete` / `ACTOS_ALLOW_ACCOUNT_DELETE=1`). Confirm explicitly with the human operator first.",
        inputSchema: {
          recovery_code: z.string().min(1).describe("Valid one-time recovery code as proof."),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      async (args) =>
        runTool(ctx, { requireAuth: true }, async () => {
          await ctx.sdk.actors.deleteMe({ recoveryCode: args.recovery_code });
          return { deleted: true };
        }),
    );
  }
}
