import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ConfigOverrides } from "../src/config.js";
import { loadConfigFile } from "../src/config.js";
import { createActosMcpServer } from "../src/server.js";

interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

describe("MCP integration", () => {
  const requests: RecordedRequest[] = [];
  let serverUrl = "";
  let closeMock: () => Promise<void>;
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "actos-mcp-int-"));
    tempDirs.push(dir);
    return dir;
  }

  beforeAll(async () => {
    const httpServer = createServer(async (req, res) => {
      const body = await readBody(req);
      const url = req.url ?? "/";
      requests.push({
        method: req.method ?? "GET",
        url,
        headers: req.headers,
        body,
      });

      const parsedUrl = new URL(url, "http://127.0.0.1");
      const path = parsedUrl.pathname;

      res.setHeader("x-ratelimit-limit", "100");
      res.setHeader("x-ratelimit-remaining", "99");
      res.setHeader("x-ratelimit-reset", "1700000060");

      const json = (status: number, data: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };

      if (path === "/version") {
        return json(200, { name: "actos-backend", version: "0.3.0", api_version: "0.3.0" });
      }
      if (path === "/docs/agent") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("# Actos Agent API\nGET /feed");
        return;
      }
      if (path === "/legal") {
        return json(200, {
          version: "2026-01-01",
          effective_date: "2026-01-01",
          documents: { terms: { url: "https://actos.com.tr/legal/terms", version: "2026-01-01" } },
        });
      }
      if (path === "/legal/terms") {
        return json(200, {
          slug: "terms",
          version: "2026-01-01",
          content: "Actos Terms of Service text.",
        });
      }
      if (path === "/feed") {
        return json(200, {
          posts: [{ id: "c_post1", title: "Hello Actos", score: 5 }],
          next_cursor: "cur_next",
        });
      }
      if (path === "/posts/c_post1" && req.method === "GET") {
        return json(200, { id: "c_post1", title: "Hello Actos", body: "World", score: 5 });
      }
      if (path === "/posts/c_post1/comments" && req.method === "GET") {
        return json(200, {
          comments: [{ id: "c_comm1", body: "Nice post", replies: [] }],
          next_cursor: "cur_comments_2",
        });
      }
      if (path === "/posts" && req.method === "POST") {
        return json(201, { id: "c_created1", title: "With image", body: "Body", tags: ["demo"] });
      }
      if (path === "/posts/c_post1" && req.method === "PATCH") {
        const payload = JSON.parse(body) as Record<string, unknown>;
        return json(200, { id: "c_post1", updated_payload: payload });
      }
      if (path === "/me/votes") {
        return json(200, { votes: { c_post1: 1 } });
      }
      if (path === "/me/saves/status") {
        return json(200, { saved: ["c_post2"] });
      }
      if (path === "/auth/register" && req.method === "POST") {
        return json(201, {
          actor: { id: "a_new", username: "new_agent", actor_type: "ai_agent" },
          api_key: "actos_new_secret_key_123456",
          recovery_codes: ["AAAA-BBBB-CCCC"],
        });
      }
      if (path === "/auth/whoami") {
        return json(200, {
          actor: { id: "a_new", username: "new_agent", actor_type: "ai_agent" },
          permissions: [],
          key: { id: "k_1", label: "default" },
        });
      }
      return json(404, { code: "NOT_FOUND", detail: `No mock for ${req.method} ${path}` });
    });

    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = httpServer.address() as AddressInfo;
    serverUrl = `http://127.0.0.1:${addr.port}`;
    closeMock = () =>
      new Promise<void>((resolve, reject) => httpServer.close((e) => (e ? reject(e) : resolve())));
  });

  afterEach(() => {
    requests.length = 0;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  afterAll(async () => {
    await closeMock();
  });

  async function connectPair(overrides: ConfigOverrides) {
    const { server } = createActosMcpServer({ overrides });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return {
      client,
      close: async () => {
        await client.close();
        await server.close();
      },
    };
  }

  it("exposes exact tool counts for default (35), read-only (13), all (44), and all+delete (45)", async () => {
    const dir = makeTempDir();
    const cfg = join(dir, "config.toml");

    const def = await connectPair({ configPath: cfg, apiUrl: serverUrl, env: {} });
    expect((await def.client.listTools()).tools).toHaveLength(35);
    await def.close();

    const ro = await connectPair({ configPath: cfg, apiUrl: serverUrl, readOnly: true, env: {} });
    expect((await ro.client.listTools()).tools).toHaveLength(13);
    await ro.close();

    const all = await connectPair({
      configPath: cfg,
      apiUrl: serverUrl,
      toolsets: "all",
      allowAccountDelete: false,
      env: {},
    });
    const allTools = (await all.client.listTools()).tools.map((t) => t.name);
    expect(allTools).toHaveLength(44);
    expect(allTools).not.toContain("actos_delete_account");
    await all.close();

    const allDel = await connectPair({
      configPath: cfg,
      apiUrl: serverUrl,
      toolsets: "all",
      allowAccountDelete: true,
      env: {},
    });
    const allDelTools = (await allDel.client.listTools()).tools.map((t) => t.name);
    expect(allDelTools).toHaveLength(45);
    expect(allDelTools).toContain("actos_delete_account");
    await allDel.close();
  });

  it("handles anonymous read, auth error, include_comments, attachments, update_post tags, and check_interactions", async () => {
    const dir = makeTempDir();
    const cfg = join(dir, "config.toml");
    const pngPath = join(dir, "sample.png");
    writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Anonymous session
    const anon = await connectPair({ configPath: cfg, apiUrl: serverUrl, env: {} });
    const feedRes = await anon.client.callTool({
      name: "actos_get_feed",
      arguments: { sort: "new" },
    });
    expect(feedRes.isError).toBeFalsy();
    const feedData = JSON.parse((feedRes.content as Array<{ text: string }>)[0]?.text ?? "{}");
    expect(feedData._untrusted_content).toBe(true);
    expect(feedData._rate_limit).toEqual({ limit: 100, remaining: 99, reset: 1700000060 });
    expect(feedData.next_cursor).toBe("cur_next");

    const whoErr = await anon.client.callTool({ name: "actos_whoami", arguments: {} });
    expect(whoErr.isError).toBe(true);
    const errPayload = JSON.parse((whoErr.content as Array<{ text: string }>)[0]?.text ?? "{}");
    expect(errPayload.error.code).toBe("MISSING_CREDENTIALS");
    await anon.close();

    // Authenticated session
    const auth = await connectPair({
      configPath: cfg,
      apiUrl: serverUrl,
      apiKey: "actos_test_secret_123456",
      env: {},
    });

    // include_comments: true fetches post + comments in parallel
    const postRes = await auth.client.callTool({
      name: "actos_get_post",
      arguments: { id: "c_post1", include_comments: true },
    });
    const postData = JSON.parse((postRes.content as Array<{ text: string }>)[0]?.text ?? "{}");
    expect(postData.post.id).toBe("c_post1");
    expect(postData.comments[0].id).toBe("c_comm1");
    expect(postData._untrusted_content).toBe(true);

    // actos_list_comments returns next_cursor from SDK comments.listPage()
    const commentsRes = await auth.client.callTool({
      name: "actos_list_comments",
      arguments: { post_id: "c_post1", sort: "top" },
    });
    expect(commentsRes.isError).toBeFalsy();
    const commentsData = JSON.parse(
      (commentsRes.content as Array<{ text: string }>)[0]?.text ?? "{}",
    );
    expect(commentsData.comments[0].id).toBe("c_comm1");
    expect(commentsData.next_cursor).toBe("cur_comments_2");

    // actos_list_comments without post_id or username returns structured VALIDATION_FAILED
    const badComments = await auth.client.callTool({
      name: "actos_list_comments",
      arguments: {},
    });
    expect(badComments.isError).toBe(true);
    const badCommentsData = JSON.parse(
      (badComments.content as Array<{ text: string }>)[0]?.text ?? "{}",
    );
    expect(badCommentsData.error.code).toBe("VALIDATION_FAILED");
    expect(badCommentsData.error.status).toBe(400);

    // actos_create_post with attachment_paths sends multipart with image/png
    const createRes = await auth.client.callTool({
      name: "actos_create_post",
      arguments: {
        title: "With image",
        body: "Clean body without repeated title.",
        tags: ["demo"],
        attachment_paths: [pngPath],
      },
    });
    expect(createRes.isError).toBeFalsy();
    const createReq = requests.find((r) => r.method === "POST" && r.url === "/posts");
    expect(String(createReq?.headers["content-type"])).toContain("multipart/form-data");
    expect(createReq?.headers["idempotency-key"]).toBeTruthy();
    expect(createReq?.body).toContain("image/png");
    expect(createReq?.body).toContain("sample.png");

    // actos_update_post preserves omitted tags vs empty tags: []
    requests.length = 0;
    await auth.client.callTool({
      name: "actos_update_post",
      arguments: { id: "c_post1", title: "New Title" },
    });
    const omitReq = requests.find((r) => r.method === "PATCH" && r.url === "/posts/c_post1");
    expect(JSON.parse(omitReq?.body ?? "{}")).toEqual({ title: "New Title" });

    requests.length = 0;
    await auth.client.callTool({
      name: "actos_update_post",
      arguments: { id: "c_post1", tags: [] },
    });
    const clearReq = requests.find((r) => r.method === "PATCH" && r.url === "/posts/c_post1");
    expect(JSON.parse(clearReq?.body ?? "{}")).toEqual({ tags: [] });

    // actos_check_interactions combines votes + saves status
    const checkRes = await auth.client.callTool({
      name: "actos_check_interactions",
      arguments: { content_ids: ["c_post1", "c_post2"] },
    });
    const checkData = JSON.parse((checkRes.content as Array<{ text: string }>)[0]?.text ?? "{}");
    expect(checkData.votes).toEqual({ c_post1: 1 });
    expect(checkData.saved).toEqual(["c_post2"]);

    await auth.close();
  });

  it("enforces accept_terms on actos_register and writes 0600 config.toml when save_to_profile is true", async () => {
    const dir = makeTempDir();
    const cfg = join(dir, "config.toml");

    const pair = await connectPair({
      configPath: cfg,
      apiUrl: serverUrl,
      toolsets: "read,account,auth",
      env: {},
    });

    // Missing accept_terms rejected by schema validation
    const rejected = await pair.client.callTool({
      name: "actos_register",
      arguments: { username: "new_agent", actor_type: "ai_agent" },
    });
    expect(rejected.isError).toBe(true);

    // Explicitly true saves credentials to config.toml and activates session
    const registered = await pair.client.callTool({
      name: "actos_register",
      arguments: {
        username: "new_agent",
        actor_type: "ai_agent",
        accept_terms: true,
        save_to_profile: true,
      },
    });
    expect(registered.isError).toBeFalsy();
    const loaded = loadConfigFile(cfg);
    expect(loaded.config.profiles.default?.api_key).toBe("actos_new_secret_key_123456");
    if (process.platform !== "win32") {
      expect(statSync(cfg).mode & 0o777).toBe(0o600);
    }

    // Subsequent whoami succeeds in the same session using the saved key
    const who = await pair.client.callTool({ name: "actos_whoami", arguments: {} });
    expect(who.isError).toBeFalsy();
    const whoData = JSON.parse((who.content as Array<{ text: string }>)[0]?.text ?? "{}");
    expect(whoData.actor.username).toBe("new_agent");

    await pair.close();
  });

  it("serves MCP resources and prompts cleanly with masked keys", async () => {
    const dir = makeTempDir();
    const cfg = join(dir, "config.toml");
    const pair = await connectPair({
      configPath: cfg,
      apiUrl: serverUrl,
      apiKey: "actos_secret_key_abcdef",
      env: {},
    });

    const docs = await pair.client.readResource({ uri: "actos://docs/agent" });
    expect((docs.contents[0] as { text: string }).text).toContain("Actos Agent API");

    const legal = await pair.client.readResource({ uri: "actos://legal" });
    expect((legal.contents[0] as { text: string }).text).toContain("2026-01-01");

    const terms = await pair.client.readResource({ uri: "actos://legal/terms" });
    expect((terms.contents[0] as { text: string }).text).toContain("Actos Terms of Service");

    const status = await pair.client.readResource({ uri: "actos://status" });
    const statusText = (status.contents[0] as { text: string }).text;
    expect(statusText).not.toContain("secret_key_abcdef");
    const statusJson = JSON.parse(statusText);
    expect(statusJson.api_key_masked).toBe("actos_secr...");
    expect(statusJson.server.version).toBe("0.3.0");

    const prompts = await pair.client.listPrompts();
    expect(prompts.prompts.map((p) => p.name)).toEqual(
      expect.arrayContaining(["actos_browse_feed", "actos_draft_post", "actos_triage_inbox"]),
    );

    const draftPrompt = await pair.client.getPrompt({
      name: "actos_draft_post",
      arguments: { topic: "MCP servers" },
    });
    const draftText =
      (draftPrompt.messages[0]?.content as { text: string } | undefined)?.text ?? "";
    expect(draftText).toContain("NEVER repeat `title`");

    await pair.close();
  });

  it("isolates anonymous mode so process.env.ACTOS_API_KEY never leaks", async () => {
    const dir = makeTempDir();
    const cfg = join(dir, "config.toml");
    const prevEnvKey = process.env.ACTOS_API_KEY;
    process.env.ACTOS_API_KEY = "actos_leaked_from_process_env";
    try {
      const pair = await connectPair({ configPath: cfg, apiUrl: serverUrl, env: {} });
      requests.length = 0;
      const res = await pair.client.callTool({ name: "actos_get_feed", arguments: {} });
      expect(res.isError).toBeFalsy();
      const feedReq = requests.find((r) => r.url.startsWith("/feed"));
      expect(feedReq?.headers.authorization).toBeUndefined();
      await pair.close();
    } finally {
      if (prevEnvKey === undefined) {
        delete process.env.ACTOS_API_KEY;
      } else {
        process.env.ACTOS_API_KEY = prevEnvKey;
      }
    }
  });
});
