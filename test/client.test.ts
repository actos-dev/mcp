import {
  APIConnectionError,
  APITimeoutError,
  AuthenticationError,
  BannedError,
  ConflictError,
  ForbiddenError,
  GoneError,
  InternalServerError,
  InvalidCursorError,
  InvalidKeyError,
  InvalidRecoveryCodeError,
  NotFoundError,
  RateLimitError,
  TermsAcceptanceRequiredError,
  UnsupportedMediaError,
  ValidationError,
} from "@actos-dev/actos";
import { describe, expect, it } from "vitest";
import { errorToolResult, formatError, jsonToolResult, LocalToolError } from "../src/client.js";

describe("client error mapping and formatting", () => {
  it("maps TERMS_ACCEPTANCE_REQUIRED with legal links", () => {
    const err = new TermsAcceptanceRequiredError({
      detail: "Terms must be accepted",
      requestId: "req_1",
      legal: {
        version: "2026-01-01",
        termsUrl: "https://actos.com.tr/legal/terms",
        rulesUrl: "https://actos.com.tr/legal/rules",
      } as never,
    });
    const formatted = formatError(err);
    expect(formatted.error.code).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(formatted.error.status).toBe(400);
    expect(formatted.error.request_id).toBe("req_1");
    expect(formatted.error.legal).toEqual({
      version: "2026-01-01",
      terms_url: "https://actos.com.tr/legal/terms",
      rules_url: "https://actos.com.tr/legal/rules",
    });
    expect(formatted.error.hint).toContain("actos://legal");
  });

  it("distinguishes GONE (410) from NOT_FOUND (404) and includes retry_after for RATE_LIMITED", () => {
    const gone = formatError(new GoneError({ detail: "Post deleted" }));
    expect(gone.error.code).toBe("GONE");
    expect(gone.error.status).toBe(410);
    expect(gone.error.hint).toContain("soft-deleted");

    const notFound = formatError(new NotFoundError({ detail: "Missing" }));
    expect(notFound.error.code).toBe("NOT_FOUND");
    expect(notFound.error.status).toBe(404);

    const limited = formatError(new RateLimitError({ detail: "Slow down", retryAfter: 42 }));
    expect(limited.error.code).toBe("RATE_LIMITED");
    expect(limited.error.status).toBe(429);
    expect(limited.error.retry_after).toBe(42);
    expect(limited.error.hint).toContain("42s");
  });

  it("maps every remaining RFC 9457 error subclass and transport error", () => {
    const cases: Array<[Error, string, number | null]> = [
      [new ValidationError({ detail: "bad" }), "VALIDATION_FAILED", 400],
      [new InvalidCursorError({ detail: "cursor" }), "INVALID_CURSOR", 400],
      [new AuthenticationError({ detail: "no auth" }), "MISSING_CREDENTIALS", 401],
      [new InvalidKeyError({ detail: "bad key" }), "INVALID_KEY", 401],
      [new InvalidRecoveryCodeError({ detail: "bad code" }), "INVALID_RECOVERY_CODE", 401],
      [new ForbiddenError({ detail: "nope" }), "FORBIDDEN", 403],
      [new BannedError({ detail: "banned" }), "BANNED", 403],
      [new ConflictError({ detail: "dup" }), "CONFLICT", 409],
      [new UnsupportedMediaError({ detail: "gif only" }), "UNSUPPORTED_MEDIA", 415],
      [new InternalServerError({ detail: "boom" }), "INTERNAL", 500],
      [new APITimeoutError("timeout"), "TIMEOUT", null],
      [new APIConnectionError("offline"), "CONNECTION_ERROR", null],
      [
        new LocalToolError("MISSING_CREDENTIALS", "No key", "Set ACTOS_API_KEY", 401),
        "MISSING_CREDENTIALS",
        401,
      ],
    ];

    for (const [err, code, status] of cases) {
      const res = errorToolResult(err);
      expect(res.isError).toBe(true);
      const parsed = JSON.parse((res.content[0] as { text: string }).text) as {
        error: { code: string; status: number | null; hint: string };
      };
      expect(parsed.error.code).toBe(code);
      expect(parsed.error.status).toBe(status);
      expect(parsed.error.hint.length).toBeGreaterThan(0);
    }
  });

  it("attaches _rate_limit and _untrusted_content and preserves votes map keys", () => {
    const res = jsonToolResult(
      {
        nextCursor: "cur_2",
        votes: { c_abcDef: 1, c_other: -1 },
      },
      {
        untrustedContent: true,
        rateLimit: { limit: 60, remaining: 58, reset: 1700000000 },
      },
    );
    const parsed = JSON.parse((res.content[0] as { text: string }).text);
    expect(parsed).toEqual({
      next_cursor: "cur_2",
      votes: { c_abcDef: 1, c_other: -1 },
      _rate_limit: { limit: 60, remaining: 58, reset: 1700000000 },
      _untrusted_content: true,
    });
  });
});
