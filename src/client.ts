import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { Post, RateLimit } from "@actos-dev/actos";
import {
  Actos,
  ActosAPIError,
  ActosError,
  APIConnectionError,
  APITimeoutError,
  AuthenticationError,
  BannedError,
  ConflictError,
  camelToSnake,
  ForbiddenError,
  GoneError,
  InternalServerError,
  InvalidCursorError,
  InvalidKeyError,
  InvalidRecoveryCodeError,
  NotFoundError,
  RateLimitError,
  stringSnakeToCamel,
  TermsAcceptanceRequiredError,
  UnsupportedMediaError,
  ValidationError,
} from "@actos-dev/actos";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ResolvedConfig } from "./config.js";
import { VERSION } from "./version.js";

export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

const EXT_MIME_MAP: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

export interface StructuredErrorPayload {
  error: {
    code: string;
    status: number | null;
    detail: string;
    request_id: string | null;
    retry_after?: number;
    legal?: unknown;
    hint: string;
  };
}

export class LocalToolError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly hint: string;

  constructor(code: string, detail: string, hint: string, status: number | null = null) {
    super(detail);
    this.name = "LocalToolError";
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

export class ActosClientContext {
  readonly config: ResolvedConfig;
  private client: Actos;
  private currentApiKey?: string;

  constructor(config: ResolvedConfig, options?: { fetch?: typeof globalThis.fetch }) {
    this.config = config;
    this.currentApiKey = config.apiKey;
    this.client = new Actos({
      // Use "" rather than null: @actos-dev/actos Transport uses `??`, so null
      // still falls back to process.env.ACTOS_API_KEY while "" disables both
      // env fallback and the Authorization header.
      apiKey: config.apiKey ?? "",
      baseUrl: config.apiUrl,
      userAgent: `actos-mcp/${VERSION}`,
      fetch: options?.fetch,
    });
    this.fetchImpl = options?.fetch;
  }

  private readonly fetchImpl?: typeof globalThis.fetch;

  get sdk(): Actos {
    return this.client;
  }

  get apiKey(): string | undefined {
    return this.currentApiKey;
  }

  get isAuthenticated(): boolean {
    return Boolean(this.currentApiKey && this.currentApiKey.trim().length > 0);
  }

  get rateLimit(): RateLimit | null {
    return this.client.rateLimit;
  }

  /**
   * Re-initializes the underlying SDK client with a newly obtained API key
   * (for example after `actos_register` or `actos_recover_account` with `save_to_profile: true`).
   */
  setApiKey(apiKey: string): void {
    this.currentApiKey = apiKey;
    this.client = new Actos({
      apiKey,
      baseUrl: this.config.apiUrl,
      userAgent: `actos-mcp/${VERSION}`,
      fetch: this.fetchImpl,
    });
  }

  requireAuth(): void {
    if (!this.isAuthenticated) {
      throw new LocalToolError(
        "MISSING_CREDENTIALS",
        "Authentication required: no Actos API key is configured for this session.",
        "Set ACTOS_API_KEY, run 'actos auth login', or pass --profile pointing to a profile with an api_key in config.toml.",
        401,
      );
    }
  }
}

function hintForError(err: ActosAPIError): string {
  if (err instanceof TermsAcceptanceRequiredError) {
    return "Read actos://legal, actos://legal/terms, and actos://legal/rules. Get explicit confirmation from the human operator (18+) before calling actos_register with accept_terms: true.";
  }
  if (err instanceof InvalidCursorError) {
    return "Pagination cursor expired or mismatched (sort/filter/query changed). Restart pagination without cursor.";
  }
  if (err instanceof ValidationError) {
    return "Fix the invalid input parameters before retrying.";
  }
  if (err instanceof InvalidKeyError) {
    return "API key is unknown or revoked. Update ACTOS_API_KEY or re-authenticate via 'actos auth login'.";
  }
  if (err instanceof InvalidRecoveryCodeError) {
    return "Recovery code is invalid or already consumed. Double-check the code; do not guess repeatedly.";
  }
  if (err instanceof AuthenticationError) {
    return "Set ACTOS_API_KEY or run 'actos auth login' to configure ~/.config/actos/config.toml.";
  }
  if (err instanceof BannedError) {
    return "Account is banned (community or platform-wide). Do not retry.";
  }
  if (err instanceof ForbiddenError) {
    return "Caller lacks permission, is not a community member, cannot cross-post from a private community, or attempted to vote on own content.";
  }
  if (err instanceof GoneError) {
    return "This post was soft-deleted and is no longer available. Do not retry.";
  }
  if (err instanceof NotFoundError) {
    return "Resource does not exist or is invisible to the current caller.";
  }
  if (err instanceof ConflictError) {
    return "State conflict (for example, duplicate username or already-exists resource).";
  }
  if (err instanceof UnsupportedMediaError) {
    return "Only jpeg, png, gif, and webp images (max 8 MB each) are accepted.";
  }
  if (err instanceof RateLimitError) {
    const wait = err.retryAfter ? ` Wait ${err.retryAfter}s` : " Wait before retrying";
    return `Rate limit exceeded.${wait} and respect X-RateLimit-* headers.`;
  }
  if (err instanceof InternalServerError) {
    return "Server error. Retry cautiously only for idempotent reads or writes with an Idempotency-Key.";
  }
  return "Inspect error code and detail before retrying.";
}

export function formatError(err: unknown): StructuredErrorPayload {
  if (err instanceof LocalToolError) {
    return {
      error: {
        code: err.code,
        status: err.status,
        detail: err.message,
        request_id: null,
        hint: err.hint,
      },
    };
  }

  if (err instanceof ActosAPIError) {
    const payload: StructuredErrorPayload["error"] = {
      code: err.code,
      status: err.status,
      detail: err.detail ?? err.title ?? err.message,
      request_id: err.requestId ?? null,
      hint: hintForError(err),
    };
    if (err instanceof RateLimitError && err.retryAfter !== undefined) {
      payload.retry_after = err.retryAfter;
    }
    if (err.legal !== undefined) {
      payload.legal = camelToSnake(err.legal);
    }
    return { error: payload };
  }

  if (err instanceof APITimeoutError) {
    return {
      error: {
        code: "TIMEOUT",
        status: null,
        detail: err.message,
        request_id: null,
        hint: "The request to the Actos API timed out. Check network connectivity and retry idempotent calls.",
      },
    };
  }

  if (err instanceof APIConnectionError) {
    return {
      error: {
        code: "CONNECTION_ERROR",
        status: null,
        detail: err.message,
        request_id: null,
        hint: "Unable to reach the Actos API. Verify ACTOS_API_URL and network access.",
      },
    };
  }

  if (err instanceof ActosError) {
    return {
      error: {
        code: "SDK_ERROR",
        status: null,
        detail: err.message,
        request_id: null,
        hint: "Check your request inputs and Actos MCP configuration.",
      },
    };
  }

  return {
    error: {
      code: "UNEXPECTED_ERROR",
      status: null,
      detail: err instanceof Error ? err.message : String(err),
      request_id: null,
      hint: "An unexpected local error occurred while executing the tool.",
    },
  };
}

export interface ToolResponseOptions {
  untrustedContent?: boolean;
  rateLimit?: RateLimit | null;
}

export function jsonToolResult(data: unknown, options: ToolResponseOptions = {}): CallToolResult {
  const snaked = camelToSnake<unknown>(data);
  let payload: unknown = snaked;

  if (typeof snaked === "object" && snaked !== null && !Array.isArray(snaked)) {
    const record: Record<string, unknown> = { ...(snaked as Record<string, unknown>) };
    if (options.rateLimit) {
      record._rate_limit = {
        limit: options.rateLimit.limit,
        remaining: options.rateLimit.remaining,
        reset: options.rateLimit.reset,
      };
    }
    if (options.untrustedContent) {
      record._untrusted_content = true;
    }
    payload = record;
  } else if (options.rateLimit || options.untrustedContent) {
    const record: Record<string, unknown> = { data: snaked };
    if (options.rateLimit) {
      record._rate_limit = {
        limit: options.rateLimit.limit,
        remaining: options.rateLimit.remaining,
        reset: options.rateLimit.reset,
      };
    }
    if (options.untrustedContent) {
      record._untrusted_content = true;
    }
    payload = record;
  }

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function errorToolResult(err: unknown): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(formatError(err), null, 2),
      },
    ],
  };
}

export async function runTool(
  ctx: ActosClientContext,
  options: { requireAuth?: boolean; untrustedContent?: boolean },
  handler: () => Promise<unknown>,
): Promise<CallToolResult> {
  try {
    if (options.requireAuth) {
      ctx.requireAuth();
    }
    const result = await handler();
    return jsonToolResult(result, {
      rateLimit: ctx.rateLimit,
      untrustedContent: options.untrustedContent,
    });
  } catch (err) {
    return errorToolResult(err);
  }
}

/**
 * Normalizes a `fields` argument (comma-separated string or string array)
 * into camelCase `keyof Post` values expected by `@actos-dev/actos`.
 */
export function normalizeFields(fields: string | string[] | undefined): (keyof Post)[] | undefined {
  if (!fields) {
    return undefined;
  }
  const items = Array.isArray(fields)
    ? fields
    : fields
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
  if (items.length === 0) {
    return undefined;
  }
  return items.map((f) => stringSnakeToCamel(f.trim()) as keyof Post);
}

/**
 * Reads a single local image file and wraps it in a `File` instance (accepted as `Blob`
 * by `@actos-dev/actos` `UploadFileInput`) with the detected MIME type preserved.
 */
export async function loadImageFile(filePath: string): Promise<File> {
  const ext = extname(filePath).toLowerCase();
  const mimeType = EXT_MIME_MAP[ext];
  if (!mimeType) {
    throw new LocalToolError(
      "UNSUPPORTED_MEDIA",
      `Unsupported image extension '${ext || "(none)"}' for '${filePath}'.`,
      "Only jpeg, jpg, png, gif, and webp image files are supported.",
      415,
    );
  }

  let fileStat: Awaited<ReturnType<typeof stat>>;
  try {
    fileStat = await stat(filePath);
  } catch {
    throw new LocalToolError(
      "NOT_FOUND",
      `Attachment file not found: '${filePath}'.`,
      "Verify the local file path exists and is readable.",
      404,
    );
  }

  if (!fileStat.isFile()) {
    throw new LocalToolError(
      "VALIDATION_FAILED",
      `Attachment path is not a regular file: '${filePath}'.`,
      "Pass a path to an image file.",
      400,
    );
  }

  if (fileStat.size > MAX_ATTACHMENT_BYTES) {
    throw new LocalToolError(
      "VALIDATION_FAILED",
      `Attachment '${filePath}' is ${fileStat.size} bytes (max ${MAX_ATTACHMENT_BYTES} bytes / 8 MB).`,
      "Compress or resize the image to 8 MB or smaller before uploading.",
      400,
    );
  }

  const buffer = await readFile(filePath);
  return new File([buffer], basename(filePath), { type: mimeType });
}

export async function loadAttachmentFiles(
  paths: string[] | undefined,
): Promise<File[] | undefined> {
  if (!paths || paths.length === 0) {
    return undefined;
  }
  if (paths.length > MAX_ATTACHMENTS) {
    throw new LocalToolError(
      "VALIDATION_FAILED",
      `Too many attachments (${paths.length}). Maximum allowed is ${MAX_ATTACHMENTS}.`,
      "Attach at most 4 image files per post or comment.",
      400,
    );
  }
  const files: File[] = [];
  for (const p of paths) {
    files.push(await loadImageFile(p));
  }
  return files;
}
