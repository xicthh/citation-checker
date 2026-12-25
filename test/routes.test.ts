import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { openSqliteDatabase, pruneExpiredLookupCache } from "../src/lib/db";
import { createInMemoryRateLimiter } from "../src/lib/rateLimit";
import type { AppEnv, DatabaseClient } from "../src/types";

const openDbs: DatabaseClient[] = [];

function createTestContext(options: {
  mcpAuthToken?: string;
  maxRequests?: number;
} = {}) {
  const db = openSqliteDatabase(":memory:");
  openDbs.push(db);
  const env: AppEnv = {
    DB: db,
    MCP_AUTH_TOKEN: options.mcpAuthToken,
    RATE_LIMITER: createInMemoryRateLimiter({
      maxRequests: options.maxRequests ?? 100,
      windowMs: 60_000,
    }),
  };
  const app = createApp(env);
  return { app, db, env };
}

function extractSessionCookie(res: Response): string {
  const sc = res.headers.get("Set-Cookie") ?? "";
  return sc.split(";")[0];
}

describe("HTTP routes, session privacy, exports, security headers & static assets", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it("applies security headers and Cache-Control: no-store on /api/*", async () => {
    const { app } = createTestContext();
    const res = await app.request("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, service: "citation-checker" });

    // Over plain HTTP, HSTS is omitted
    const httpRes = await app.request("http://localhost:3000/api/health");
    expect(httpRes.status).toBe(200);
    expect(httpRes.headers.get("Strict-Transport-Security")).toBeNull();
  });

  it("enforces Content-Type 415 and in-memory rate limiter 429", async () => {
    const { app } = createTestContext({ maxRequests: 10 });
    const badCt = await app.request("http://localhost:3000/api/audits", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "hi",
    });
    expect(badCt.status).toBe(415);

    const limited = createTestContext({ maxRequests: 0 });
    const res429 = await limited.app.request("http://localhost:3000/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Smith, J. (2020). Test." }),
    });
    expect(res429.status).toBe(429);
    expect(res429.headers.get("Retry-After")).toBe("60");
  });

  it("isolates sessions between Browser A, Browser B, omits Secure cookie on HTTP, and supports append, patch, reference-list, cross-check, and export", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("export.arxiv.org")) {
          return new Response(
            `<feed><entry>
              <id>http://arxiv.org/abs/1706.03762v7</id>
              <title>Attention Is All You Need</title>
              <published>2017-06-12T17:57:34Z</published>
              <author><name>Ashish Vaswani</name></author>
            </entry></feed>`,
            { status: 200 }
          );
        }
        return new Response("not found", { status: 404 });
      })
    );

    const { app } = createTestContext();

    // Plain HTTP omits Secure flag so http://localhost:3000 sessions work
    const httpCreate = await app.request("http://localhost:3000/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "HTTP Cookie Test",
        citationStyle: "apa",
        providers: ["arxiv"],
        text: "Vaswani, A. (2017). Attention Is All You Need. https://arxiv.org/abs/1706.03762",
      }),
    });
    expect(httpCreate.status).toBe(201);
    expect(httpCreate.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(httpCreate.headers.get("Set-Cookie")).not.toContain("Secure");

    // Browser A creates an audit over HTTPS (Secure flag included)
    const createRes = await app.request("https://example.com/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Privacy Audit",
        citationStyle: "apa",
        providers: ["arxiv"],
        text: "Vaswani, A. (2017). Attention Is All You Need. https://arxiv.org/abs/1706.03762",
      }),
    });
    expect(createRes.status).toBe(201);
    const cookieA = extractSessionCookie(createRes);
    expect(cookieA).toMatch(/^cc_session=[a-f0-9]{64}$/);
    expect(createRes.headers.get("Set-Cookie")).toContain("HttpOnly");
    expect(createRes.headers.get("Set-Cookie")).toContain("Secure");
    const created = (await createRes.json()) as {
      run: { id: string };
      citations: Array<{
        id: string;
        inTextCitations?: Array<{ kind: string; label: string; text: string }>;
        inTextMeta?: { yearLabel: string } | null;
      }>;
    };
    const runId = created.run.id;
    const citId = created.citations[0].id;
    expect(created.citations[0].inTextCitations?.map((v) => v.text)).toEqual([
      "(Vaswani, 2017)",
      "Vaswani (2017)",
    ]);
    expect(created.citations[0].inTextMeta?.yearLabel).toBe("2017");

    // Browser B (no cookie) cannot see or delete Browser A's run
    const listB = await app.request("https://example.com/api/audits");
    expect((await listB.json()) as { runs: unknown[] }).toEqual({ runs: [] });
    const getB = await app.request(`https://example.com/api/audits/${runId}`);
    expect(getB.status).toBe(404);
    const delB = await app.request(`https://example.com/api/audits/${runId}`, { method: "DELETE" });
    expect(delB.status).toBe(404);

    // Browser A GET /:id includes in-text citations
    const getA = await app.request(`https://example.com/api/audits/${runId}`, {
      headers: { Cookie: cookieA },
    });
    expect(getA.status).toBe(200);
    const gotA = (await getA.json()) as {
      citations: Array<{ inTextCitations?: Array<{ text: string }> }>;
    };
    expect(gotA.citations[0].inTextCitations?.[0].text).toBe("(Vaswani, 2017)");

    // Browser A sees run & can append duplicate
    const appendRes = await app.request(`https://example.com/api/audits/${runId}/append`, {
      method: "POST",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Vaswani, A. (2017). Attention Is All You Need. https://arxiv.org/abs/1706.03762",
      }),
    });
    expect(appendRes.status).toBe(200);
    const appended = (await appendRes.json()) as {
      run: { totalCount: number };
      citations: Array<{ id: string; duplicateOf: string | null; inTextCitations?: Array<{ text: string }> }>;
    };
    expect(appended.run.totalCount).toBe(2);
    expect(appended.citations[1].duplicateOf).toBe(citId);
    expect(appended.citations[1].inTextCitations?.[0].text).toBe("(Vaswani, 2017)");

    // PATCH exclude toggle
    const patchRes = await app.request(
      `https://example.com/api/audits/${runId}/citations/${citId}`,
      {
        method: "PATCH",
        headers: { Cookie: cookieA, "Content-Type": "application/json" },
        body: JSON.stringify({ excluded: true }),
      }
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      citations: Array<{ inTextCitations?: Array<{ text: string }> }>;
    };
    expect(patched.citations[0].inTextCitations?.length).toBe(2);

    // Re-include for reference list & cross-check
    await app.request(`https://example.com/api/audits/${runId}/citations/${citId}`, {
      method: "PATCH",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ excluded: false }),
    });

    const refListRes = await app.request(
      `https://example.com/api/audits/${runId}/reference-list?format=rtf&style=apa&sort=alpha`,
      { headers: { Cookie: cookieA } }
    );
    expect(refListRes.status).toBe(200);
    const refList = (await refListRes.json()) as { text: string; includedCount: number };
    expect(refList.includedCount).toBe(1);
    expect(refList.text).toContain("{\\rtf1\\ansi");

    const crossRes = await app.request(`https://example.com/api/audits/${runId}/cross-check`, {
      method: "POST",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ manuscriptText: "As shown by Vaswani (2017) and (Ghost, 2024)." }),
    });
    expect(crossRes.status).toBe(200);
    const report = (await crossRes.json()) as {
      totalInText: number;
      missingFromBibliography: Array<{ author: string }>;
    };
    expect(report.totalInText).toBe(2);
    expect(report.missingFromBibliography[0].author).toBe("Ghost");

    // Export rejects json & csv, allows reference-list formats (e.g. rtf)
    const jsonExport = await app.request(
      `https://example.com/api/audits/${runId}/export?format=json`,
      { headers: { Cookie: cookieA } }
    );
    expect(jsonExport.status).toBe(400);

    const csvExport = await app.request(
      `https://example.com/api/audits/${runId}/export?format=csv`,
      { headers: { Cookie: cookieA } }
    );
    expect(csvExport.status).toBe(400);

    const rtfExport = await app.request(
      `https://example.com/api/audits/${runId}/export?format=rtf`,
      { headers: { Cookie: cookieA } }
    );
    expect(rtfExport.status).toBe(200);
    expect(rtfExport.headers.get("Content-Type")).toContain("application/rtf");
    expect(rtfExport.headers.get("X-Content-Type-Options")).toBe("nosniff");

    // Cleanup DELETE
    const delA = await app.request(`https://example.com/api/audits/${runId}`, {
      method: "DELETE",
      headers: { Cookie: cookieA },
    });
    expect(delA.status).toBe(200);
  });

  it("prunes expired lookup_cache entries via pruneExpiredLookupCache()", async () => {
    const { db } = createTestContext();
    await db
      .prepare(
        `INSERT INTO lookup_cache (cache_key, provider, payload_json, fetched_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind("expired", "crossref", "{}", "2020-01-01T00:00:00Z", "2020-01-02T00:00:00Z")
      .run();
    await db
      .prepare(
        `INSERT INTO lookup_cache (cache_key, provider, payload_json, fetched_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind("fresh", "crossref", "{}", "2026-12-23T00:00:00Z", "2099-01-01T00:00:00Z")
      .run();

    const deleted = await pruneExpiredLookupCache(db);
    expect(deleted).toBe(1);
    const expiredRow = await db
      .prepare(`SELECT cache_key FROM lookup_cache WHERE cache_key = ?`)
      .bind("expired")
      .first();
    const freshRow = await db
      .prepare(`SELECT cache_key FROM lookup_cache WHERE cache_key = ?`)
      .bind("fresh")
      .first();
    expect(expiredRow).toBeNull();
    expect(freshRow).not.toBeNull();
  });

  it("rejects falsy/non-object JSON bodies with 400 and weak Content-Type with 415", async () => {
    const { app } = createTestContext();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not found", { status: 404 }))
    );

    const createRes = await app.request("http://localhost:3000/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ text: "Smith, J. (2020). Test. doi:10.9999/none.1" }),
    });
    expect(createRes.status).toBe(201);
    const cookie = extractSessionCookie(createRes);
    const created = (await createRes.json()) as {
      run: { id: string };
      citations: Array<{ id: string }>;
    };
    const runId = created.run.id;
    const citId = created.citations[0].id;

    // Uppercase APPLICATION/JSON allowed
    const upperCt = await app.request(
      `http://localhost:3000/api/audits/${runId}/citations/${citId}`,
      {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "APPLICATION/JSON" },
        body: JSON.stringify({ excluded: false }),
      }
    );
    expect(upperCt.status).toBe(200);

    // Weak Content-Type rejected with 415 across write endpoints
    for (const badCt of ["text/plain; application/json", "foo/application/json", "application/jsonx"]) {
      for (const [path, method] of [
        ["/api/audits", "POST"],
        [`/api/audits/${runId}/append`, "POST"],
        [`/api/audits/${runId}/citations/${citId}`, "PATCH"],
        [`/api/audits/${runId}/cross-check`, "POST"],
      ] as const) {
        const res = await app.request(`http://localhost:3000${path}`, {
          method,
          headers: { Cookie: cookie, "Content-Type": badCt },
          body: "{}",
        });
        expect(res.status, `${method} ${path} with ${badCt}`).toBe(415);
      }
    }

    // Falsy / non-object JSON bodies return 400 (never 500)
    for (const raw of ["null", "false", "0", '""', "[1,2]"]) {
      for (const [path, method] of [
        ["/api/audits", "POST"],
        [`/api/audits/${runId}/append`, "POST"],
        [`/api/audits/${runId}/citations/${citId}`, "PATCH"],
        [`/api/audits/${runId}/cross-check`, "POST"],
      ] as const) {
        const res = await app.request(`http://localhost:3000${path}`, {
          method,
          headers: { Cookie: cookie, "Content-Type": "application/json" },
          body: raw,
        });
        expect(res.status, `${method} ${path} body=${raw}`).toBe(400);
      }
    }
  });

  it("blocks prototype-key export formats and strictly validates format, sort, style, and inputFormat", async () => {
    const { app } = createTestContext();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not found", { status: 404 }))
    );

    const createRes = await app.request("http://localhost:3000/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Smith, J. (2020). Test. doi:10.9999/none.2" }),
    });
    expect(createRes.status).toBe(201);
    const cookie = extractSessionCookie(createRes);
    const created = (await createRes.json()) as { run: { id: string } };
    const runId = created.run.id;

    for (const badFmt of ["constructor", "__proto__", "toString", "json", "csv", "html", ""]) {
      const res = await app.request(
        `http://localhost:3000/api/audits/${runId}/export?format=${encodeURIComponent(badFmt)}`,
        { headers: { Cookie: cookie } }
      );
      expect(res.status, `export?format=${badFmt}`).toBe(400);
    }

    for (const goodFmt of ["TEXT", "BibTeX"]) {
      const res = await app.request(
        `http://localhost:3000/api/audits/${runId}/export?format=${goodFmt}`,
        { headers: { Cookie: cookie } }
      );
      expect(res.status, `export?format=${goodFmt}`).toBe(200);
    }

    expect(
      (
        await app.request(`http://localhost:3000/api/audits/${runId}/export?sort=bad`, {
          headers: { Cookie: cookie },
        })
      ).status
    ).toBe(400);
    expect(
      (
        await app.request(`http://localhost:3000/api/audits/${runId}/export?style=vancouver`, {
          headers: { Cookie: cookie },
        })
      ).status
    ).toBe(400);

    for (const query of [
      "format=json",
      "format=csv",
      "format=constructor",
      "format=__proto__",
      "format=",
      "sort=invalid",
      "sort=__proto__",
      "style=vancouver",
      "style=",
    ]) {
      const res = await app.request(
        `http://localhost:3000/api/audits/${runId}/reference-list?${query}`,
        { headers: { Cookie: cookie } }
      );
      expect(res.status, `reference-list?${query}`).toBe(400);
    }
    expect(
      (
        await app.request(`http://localhost:3000/api/audits/${runId}/reference-list?format=TEXT`, {
          headers: { Cookie: cookie },
        })
      ).status
    ).toBe(200);
    expect(
      (
        await app.request(`http://localhost:3000/api/audits/${runId}/reference-list?format=html`, {
          headers: { Cookie: cookie },
        })
      ).status
    ).toBe(200);

    for (const badStyle of ["vancouver", "bogus", "__proto__", ""]) {
      const res = await app.request("http://localhost:3000/api/audits", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Smith, J. (2020). Test.", citationStyle: badStyle }),
      });
      expect(res.status, `citationStyle=${badStyle}`).toBe(400);
    }

    for (const badPayload of [
      { text: "Smith, J. (2020). Plain text.", format: "bibtex" },
      { text: "Smith, J. (2020). Plain text.", inputFormat: "bibtex" },
      { text: "Smith, J. (2020). Plain text.", format: "ris" },
      { text: "Smith, J. (2020). Plain text.", inputFormat: "ris" },
      { text: "Smith, J. (2020). Plain text.", format: "xml" },
    ]) {
      const res = await app.request("http://localhost:3000/api/audits", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify(badPayload),
      });
      expect(res.status, JSON.stringify(badPayload)).toBe(400);
    }
  });

  it("returns 404 JSON on unknown /api/* routes, serves static assets, and protects /mcp subpaths", async () => {
    const { app } = createTestContext({ mcpAuthToken: "route-secret" });

    for (const [path, method] of [
      ["/api/nonexistent", "GET"],
      ["/api", "GET"],
      ["/api/audits", "PUT"],
    ] as const) {
      const res = await app.request(`http://localhost:3000${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(await res.json()).toEqual({ error: "Not found." });
    }

    // Static assets served cleanly
    for (const [assetPath, expectedText] of [
      ["/", "Citation Checker"],
      ["/app.js", "audit-form"],
      ["/styles.css", ".topbar"],
      ["/robots.txt", "Disallow: /api/"],
    ] as const) {
      const assetRes = await app.request(`http://localhost:3000${assetPath}`);
      expect(assetRes.status, assetPath).toBe(200);
      expect(assetRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(await assetRes.text()).toContain(expectedText);
    }

    const missingAsset = await app.request("http://localhost:3000/does-not-exist.xyz");
    expect(missingAsset.status).toBe(404);

    // Trailing slash and unknown subpaths under /mcp through full app
    for (const [path, method] of [
      ["/mcp/", "GET"],
      ["/mcp/", "POST"],
      ["/mcp/foo", "GET"],
    ] as const) {
      const res = await app.request(`http://localhost:3000${path}`, { method });
      expect(res.status, `unauth ${method} ${path}`).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }

    const authSlash = await app.request("http://localhost:3000/mcp/", {
      headers: { Authorization: "Bearer route-secret" },
    });
    expect(authSlash.status).toBe(200);

    const authSub = await app.request("http://localhost:3000/mcp/foo", {
      headers: { Authorization: "Bearer route-secret" },
    });
    expect(authSub.status).toBe(404);
    expect(authSub.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

    for (const setupPath of ["/mcp/setup", "/mcp/setup/"]) {
      const res = await app.request(`http://localhost:3000${setupPath}`);
      expect(res.status, setupPath).toBe(200);
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    }
  });

  it("supports manually marking an unverified citation as verified, undoing it, and rejecting retracted items", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("api.crossref.org/works/10.1000%2Fret")) {
          return new Response(
            JSON.stringify({
              message: {
                DOI: "10.1000/ret",
                title: ["Retracted Study"],
                author: [{ given: "Pat", family: "Lee" }],
                issued: { "date-parts": [[2020]] },
                "updated-by": [{ type: "retraction", label: "Retraction" }],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ message: { items: [] } }), { status: 200 });
      })
    );

    const { app } = createTestContext();
    const createRes = await app.request("http://localhost:3000/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        citationStyle: "apa",
        text: [
          "Doe, J. (2019). Rare unindexed print study. Small Regional Journal, 4(2), 10-20.",
          "Lee, P. (2020). Retracted Study. https://doi.org/10.1000/ret",
        ].join("\n\n"),
      }),
    });
    expect(createRes.status).toBe(201);
    const cookie = extractSessionCookie(createRes);
    const created = (await createRes.json()) as {
      run: { id: string; verifiedCount: number; notFoundCount: number; retractedCount: number };
      citations: Array<{ id: string; status: string; provider: string | null }>;
    };
    const unverifiedId = created.citations.find((c) => c.status === "not_found")!.id;
    const retractedId = created.citations.find((c) => c.status === "retracted")!.id;

    // Retracted cannot be manually verified
    const rejectRet = await app.request(
      `http://localhost:3000/api/audits/${created.run.id}/citations/${retractedId}`,
      {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ manuallyVerified: true }),
      }
    );
    expect(rejectRet.status).toBe(400);

    // Promote unverified -> manually verified
    const promoteRes = await app.request(
      `http://localhost:3000/api/audits/${created.run.id}/citations/${unverifiedId}`,
      {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ manuallyVerified: true }),
      }
    );
    expect(promoteRes.status).toBe(200);
    const promoted = (await promoteRes.json()) as {
      run: { verifiedCount: number; notFoundCount: number };
      citations: Array<{
        id: string;
        status: string;
        provider: string | null;
        manuallyVerified?: boolean;
        formattedSuggestion: string | null;
        inTextCitations?: Array<{ text: string }>;
      }>;
    };
    expect(promoted.run.verifiedCount).toBe(1);
    expect(promoted.run.notFoundCount).toBe(0);
    const promItem = promoted.citations.find((c) => c.id === unverifiedId)!;
    expect(promItem.status).toBe("verified");
    expect(promItem.provider).toBe("manual");
    expect(promItem.manuallyVerified).toBe(true);
    expect(promItem.formattedSuggestion).toContain("4(2), 10-20");
    expect(promItem.inTextCitations?.length).toBeGreaterThan(0);

    // Included in Corrected Reference List
    const listRes = await app.request(
      `http://localhost:3000/api/audits/${created.run.id}/reference-list?format=text&style=apa`,
      { headers: { Cookie: cookie } }
    );
    const listData = (await listRes.json()) as { includedCount: number; text: string };
    expect(listData.includedCount).toBe(1);
    expect(listData.text).toContain("Rare unindexed print study");

    // Undo manual verification -> reverts to not_found
    const undoRes = await app.request(
      `http://localhost:3000/api/audits/${created.run.id}/citations/${unverifiedId}`,
      {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ manuallyVerified: false }),
      }
    );
    expect(undoRes.status).toBe(200);
    const undone = (await undoRes.json()) as {
      run: { verifiedCount: number; notFoundCount: number };
      citations: Array<{ id: string; status: string; provider: string | null; formattedSuggestion: string | null }>;
    };
    expect(undone.run.verifiedCount).toBe(0);
    expect(undone.run.notFoundCount).toBe(1);
    expect(undone.citations.find((c) => c.id === unverifiedId)?.formattedSuggestion).toBeNull();
  });

  it("serves embedded static assets and supports opt-in localhost-only POST /api/shutdown", async () => {
    const db = openSqliteDatabase(":memory:");
    openDbs.push(db);
    const onShutdown = vi.fn();
    const embeddedAssets = new Map([
      [
        "/index.html",
        {
          contentType: "text/html; charset=utf-8",
          body: new TextEncoder().encode("<!doctype html><h1>Embedded UI</h1>"),
        },
      ],
      [
        "/app.js",
        {
          contentType: "application/javascript; charset=utf-8",
          body: new TextEncoder().encode("console.log('embedded');"),
        },
      ],
    ]);

    const app = createApp(
      { DB: db },
      { embeddedAssets, allowShutdown: true, onShutdown }
    );

    const indexRes = await app.request("http://localhost:3000/");
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("Content-Type")).toContain("text/html");
    expect(await indexRes.text()).toContain("Embedded UI");

    const jsRes = await app.request("http://localhost:3000/app.js");
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("Content-Type")).toContain("javascript");
    expect(await jsRes.text()).toContain("embedded");

    const headRes = await app.request("http://localhost:3000/", { method: "HEAD" });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe("");

    const healthRes = await app.request("http://localhost:3000/api/health");
    expect(await healthRes.json()).toEqual({
      ok: true,
      service: "citation-checker",
      canShutdown: true,
    });

    const remoteShutdown = await app.request("https://example.com/api/shutdown", {
      method: "POST",
    });
    expect(remoteShutdown.status).toBe(403);
    expect(onShutdown).not.toHaveBeenCalled();

    const localShutdown = await app.request("http://localhost:3000/api/shutdown", {
      method: "POST",
    });
    expect(localShutdown.status).toBe(200);
    expect(await localShutdown.json()).toEqual({ ok: true, shuttingDown: true });
    await new Promise((r) => setTimeout(r, 200));
    expect(onShutdown).toHaveBeenCalledTimes(1);

    // Default app (allowShutdown unset) returns 404 for /api/shutdown
    const defaultCtx = createTestContext();
    const disabledShutdown = await defaultCtx.app.request("http://localhost:3000/api/shutdown", {
      method: "POST",
    });
    expect(disabledShutdown.status).toBe(404);
  });
});
