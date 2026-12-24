import { afterEach, describe, expect, it, vi } from "vitest";
import { openSqliteDatabase } from "../src/lib/db";
import { MAX_REQUEST_BYTES } from "../src/lib/parser";
import { createMcpRoute, handleMcpRequest } from "../src/mcp/server";
import type { AppEnv, DatabaseClient } from "../src/types";

const openDbs: DatabaseClient[] = [];

function createTestEnv(token?: string): AppEnv {
  const db = openSqliteDatabase(":memory:");
  openDbs.push(db);
  return {
    DB: db,
    MCP_AUTH_TOKEN: token,
  };
}

describe("MCP endpoint", () => {
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it("fails closed with 401 when MCP_AUTH_TOKEN is unset or invalid", async () => {
    const unsetRoute = createMcpRoute(createTestEnv(undefined));
    const getUnset = await unsetRoute.request("http://localhost/", { method: "GET" });
    expect(getUnset.status).toBe(401);
    expect(getUnset.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

    const authedRoute = createMcpRoute(createTestEnv("super-secret-token"));
    const noHeader = await authedRoute.request("http://localhost/", { method: "GET" });
    expect(noHeader.status).toBe(401);

    const wrongToken = await authedRoute.request("http://localhost/", {
      method: "POST",
      headers: {
        Authorization: "Bearer wrong-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(wrongToken.status).toBe(401);

    const validGet = await authedRoute.request("http://localhost/", {
      method: "GET",
      headers: { Authorization: "Bearer super-secret-token" },
    });
    expect(validGet.status).toBe(200);
    const info = (await validGet.json()) as { tools: Array<{ name: string }> };
    expect(info.tools.map((t) => t.name)).toEqual(["check_citations", "get_audit_history"]);
  });

  it("rejects oversized POST /mcp payloads with 413", async () => {
    const route = createMcpRoute(createTestEnv("super-secret-token"));
    const huge = "x".repeat(MAX_REQUEST_BYTES + 10);
    const res = await route.request("http://localhost/", {
      method: "POST",
      headers: {
        Authorization: "Bearer super-secret-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", extra: huge }),
    });
    expect(res.status).toBe(413);
  });

  it("serves private /mcp/setup HTML without leaking secrets, tools, or Cloudflare wording", async () => {
    const route = createMcpRoute(createTestEnv("top-secret-value"));
    const res = await route.request("http://localhost/setup", { method: "GET" });
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    const html = await res.text();
    expect(html).toContain("Private MCP Access");
    expect(html).not.toContain("top-secret-value");
    expect(html).not.toContain("check_citations");
    expect(html).not.toMatch(/cloudflare|worker secret|d1/i);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    expect(() => new Function(scriptMatch![1])).not.toThrow();
  });

  it("supports initialize v2.0.0 and tools/list", async () => {
    const env = createTestEnv("test-token");
    const init = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }, env);
    expect(init.status).toBe(200);
    const serverInfo = (init.body?.result as { serverInfo: { name: string; version: string } }).serverInfo;
    expect(serverInfo.name).toBe("citation-checker");
    expect(serverInfo.version).toBe("2.0.0");

    const list = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, env);
    const tools = (list.body?.result as { tools: Array<{ name: string; description: string }> }).tools;
    expect(tools.map((t) => t.name)).toEqual(["check_citations", "get_audit_history"]);
    expect(JSON.stringify(tools)).not.toMatch(/cloudflare|\bD1\b/i);
  });

  it("rejects invalid providers and guards NaN limit values", async () => {
    const env = createTestEnv("test-token");
    const badProv = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "check_citations",
          arguments: { text: "Sample", providers: ["unknown_source"] },
        },
      },
      env
    );
    const errResult = badProv.body?.result as { isError: boolean; content: Array<{ text: string }> };
    expect(errResult.isError).toBe(true);
    expect(errResult.content[0].text).toContain("Unknown provider");

    const nanLimit = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "get_audit_history", arguments: { limit: Number.NaN } },
      },
      env
    );
    expect(nanLimit.status).toBe(200);
    const hist = JSON.parse((nanLimit.body?.result as { content: Array<{ text: string }> }).content[0].text);
    expect(Array.isArray(hist.runs)).toBe(true);
  });

  it("executes check_citations isolated under owner_id='mcp'", async () => {
    const env = createTestEnv("test-token");
    const mockFetch = vi.fn(async () => {
      return new Response(
        `<feed><entry>
          <id>http://arxiv.org/abs/1706.03762v7</id>
          <title>Attention Is All You Need</title>
          <published>2017-06-12T17:57:34Z</published>
          <author><name>Ashish Vaswani</name></author>
        </entry></feed>`,
        { status: 200 }
      );
    });

    const call = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "check_citations",
          arguments: {
            title: "MCP Test Audit",
            text: "Vaswani, A. (2017). Attention Is All You Need. https://arxiv.org/abs/1706.03762",
            citationStyle: "apa",
            providers: ["arxiv"],
          },
        },
      },
      env,
      undefined,
      mockFetch as typeof fetch
    );

    const payloadText = (call.body?.result as { content: Array<{ text: string }> }).content[0].text;
    const payload = JSON.parse(payloadText);
    expect(payload.run.ownerId).toBe("mcp");
    expect(payload.run.verifiedCount).toBe(1);
    expect(payload.run.citationStyle).toBe("apa");
    expect(payload.citations[0].formatStatus).toBe("valid");
    expect(payload.citations[0].formattedSuggestion).toContain("Vaswani, A. (2017).");
    expect(payload.saved).toBe(true);

    const history = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_audit_history", arguments: { limit: 5 } },
      },
      env
    );
    const historyText = (history.body?.result as { content: Array<{ text: string }> }).content[0].text;
    const historyData = JSON.parse(historyText);
    expect(historyData.runs).toHaveLength(1);
    expect(historyData.runs[0].ownerId).toBe("mcp");
    expect(historyData.runs[0].title).toBe("MCP Test Audit");
  });

  it("rejects falsy/non-object JSON bodies with 400 and weak Content-Type with 415", async () => {
    const route = createMcpRoute(createTestEnv("super-secret-token"));

    for (const raw of ["null", "false", "0", '""', "[1,2]"]) {
      const res = await route.request("http://localhost/", {
        method: "POST",
        headers: {
          Authorization: "Bearer super-secret-token",
          "Content-Type": "application/json",
        },
        body: raw,
      });
      expect(res.status, `body=${raw}`).toBe(400);
      const body = (await res.json()) as { error: { code: number } };
      expect(body.error.code).toBe(-32600);
    }

    const badCt = await route.request("http://localhost/", {
      method: "POST",
      headers: {
        Authorization: "Bearer super-secret-token",
        "Content-Type": "text/plain; application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(badCt.status).toBe(415);

    const nullArgs = await handleMcpRequest(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "get_audit_history", arguments: null as unknown as Record<string, unknown> },
      },
      createTestEnv("super-secret-token")
    );
    expect((nullArgs.body?.error as { code: number }).code).toBe(-32602);
  });

  it("returns isError for invalid citationStyle and format/inputFormat in check_citations", async () => {
    const env = createTestEnv("test-token");

    for (const args of [
      { text: "Smith, J. (2020). Test.", citationStyle: "vancouver" },
      { text: "Smith, J. (2020). Test.", citationStyle: "" },
      { text: "Smith, J. (2020). Test.", format: "xml" },
      { text: "Smith, J. (2020). Test.", inputFormat: "bibtex" },
    ]) {
      const res = await handleMcpRequest(
        {
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: { name: "check_citations", arguments: args },
        },
        env
      );
      const errResult = res.body?.result as { isError: boolean };
      expect(errResult.isError, JSON.stringify(args)).toBe(true);
    }
  });
});
