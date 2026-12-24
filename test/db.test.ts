import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildAuditSummary,
  createAuditRun,
  createLookupCache,
  deleteAuditRun,
  getAuditRun,
  listAuditRuns,
  openSqliteDatabase,
  pruneExpiredLookupCache,
} from "../src/lib/db";
import { loadDotEnv, readServerConfig } from "../src/lib/env";
import { createInMemoryRateLimiter } from "../src/lib/rateLimit";
import type { CitationResult, DatabaseClient } from "../src/types";

const tempDirs: string[] = [];
const openDbs: DatabaseClient[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeCitation(runId: string, id = "cit-1"): CitationResult {
  return {
    id,
    runId,
    position: 0,
    rawText: "Smith, J. (2020). Test study. Example Journal, 1(2), 3-4.",
    sourceType: "journal",
    parsedTitle: "Test study",
    parsedAuthors: "Smith, J.",
    parsedYear: 2020,
    parsedVenue: "Example Journal",
    parsedIsbn: null,
    parsedUrl: null,
    parsedDoi: null,
    parsedArxivId: null,
    parsedPmid: null,
    status: "verified",
    confidence: 0.95,
    matchedTitle: "Test study",
    matchedAuthors: "Jane Smith",
    matchedYear: 2020,
    matchedVenue: "Example Journal",
    matchedVolume: "1",
    matchedIssue: "2",
    matchedPages: "3-4",
    matchedPublisher: null,
    matchedEdition: null,
    matchedIsbn: null,
    matchedDoi: "10.1000/test",
    matchedArxivId: null,
    matchedPmid: null,
    matchedUrl: "https://doi.org/10.1000/test",
    accessDate: null,
    mismatchNotes: null,
    provider: "crossref",
    cached: false,
    formatStatus: "valid",
    formatIssues: [],
    formattedSuggestion: "Smith, J. (2020). Test study. Example Journal, 1(2), 3-4. https://doi.org/10.1000/test",
    warnings: [],
    duplicateOf: null,
    excluded: false,
  };
}

describe("SQLite adapter, rate limiter, env loader, and UI hygiene", () => {
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("auto-creates nested DB directories, runs idempotent migrations, and persists across restarts", async () => {
    const dbPath = path.join(makeTempDir(), "nested", "dir", "citations.db");
    const db1 = openSqliteDatabase(dbPath);
    openDbs.push(db1);

    const citation = makeCitation("run-1", "cit-1");
    const summary = buildAuditSummary("run-1", "web:owner", "Persisted Audit", "text", "apa", [citation]);
    await createAuditRun(db1, summary, [citation]);
    db1.close();
    openDbs.pop();

    // Reopen on the same file to confirm idempotent migrations and persistence
    const db2 = openSqliteDatabase(dbPath);
    openDbs.push(db2);
    const runs = await listAuditRuns(db2, "web:owner");
    expect(runs).toHaveLength(1);
    expect(runs[0].title).toBe("Persisted Audit");
    expect(Object.getPrototypeOf(runs[0])).toBe(Object.prototype);

    const detail = await getAuditRun(db2, "run-1", "web:owner");
    expect(detail?.citations).toHaveLength(1);
    expect(detail?.citations[0].matchedDoi).toBe("10.1000/test");
    expect(detail?.citations[0].provider).toBe("crossref");
  });

  it("rolls back batch() atomically on error", async () => {
    const db = openSqliteDatabase(":memory:");
    openDbs.push(db);

    const validStmt = db
      .prepare(
        `INSERT INTO audit_runs
          (id, owner_id, title, input_format, citation_style, total_count, verified_count, mismatch_count, retracted_count, not_found_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("run-tx", "web:a", "Should Rollback", "text", "apa", 0, 0, 0, 0, 0, new Date().toISOString());
    // Duplicate primary key forces failure in second statement
    const failingStmt = db
      .prepare(
        `INSERT INTO audit_runs
          (id, owner_id, title, input_format, citation_style, total_count, verified_count, mismatch_count, retracted_count, not_found_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind("run-tx", "web:a", "Duplicate", "text", "apa", 0, 0, 0, 0, 0, new Date().toISOString());

    await expect(db.batch([validStmt, failingStmt])).rejects.toThrow();
    expect(await getAuditRun(db, "run-tx", "web:a")).toBeNull();
  });

  it("enforces ON DELETE CASCADE when deleting an audit run", async () => {
    const db = openSqliteDatabase(":memory:");
    openDbs.push(db);

    const citation = makeCitation("run-del", "cit-del");
    const summary = buildAuditSummary("run-del", "web:a", "Delete Me", "text", "apa", [citation]);
    await createAuditRun(db, summary, [citation]);

    expect(await deleteAuditRun(db, "run-del", "web:a")).toBe(true);
    const remaining = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM citations WHERE run_id = ?`)
      .bind("run-del")
      .first<{ cnt: number }>();
    expect(remaining?.cnt).toBe(0);
  });

  it("supports createLookupCache hit, miss, upsert, expiration, and pruning", async () => {
    const db = openSqliteDatabase(":memory:");
    openDbs.push(db);
    const cache = createLookupCache(db);

    expect(await cache.get("k1")).toBeNull();
    await cache.set("k1", { provider: null, candidate: null, exactIdMatch: false }, 60);
    expect(await cache.get("k1")).toEqual({ provider: null, candidate: null, exactIdMatch: false });

    // Upsert with a new value
    await cache.set(
      "k1",
      {
        provider: "crossref",
        exactIdMatch: true,
        candidate: {
          provider: "crossref",
          sourceType: "journal",
          title: "Fresh Title",
          authors: ["Jane Smith"],
          year: 2022,
          venue: "Journal",
          volume: null,
          issue: null,
          pages: null,
          publisher: null,
          edition: null,
          isbn: null,
          url: null,
          doi: "10.1000/fresh",
          arxivId: null,
          pmid: null,
          retracted: false,
        },
      },
      60
    );
    const hit = await cache.get("k1");
    expect(hit?.provider).toBe("crossref");
    expect(hit?.candidate?.title).toBe("Fresh Title");

    // Expired entry is invisible and pruned
    await cache.set("k-exp", { provider: null, candidate: null, exactIdMatch: false }, -10);
    expect(await cache.get("k-exp")).toBeNull();
    expect(await pruneExpiredLookupCache(db)).toBe(1);
  });

  it("enforces in-memory sliding-window rate limiting per IP", () => {
    let now = 1_000_000;
    const limiter = createInMemoryRateLimiter({
      maxRequests: 20,
      windowMs: 60_000,
      nowFn: () => now,
    });

    for (let i = 0; i < 20; i++) {
      expect(limiter.limit("audit:1.2.3.4")).toEqual({ success: true });
    }
    expect(limiter.limit("audit:1.2.3.4")).toEqual({ success: false, retryAfterSeconds: 60 });
    // Separate IP is unaffected
    expect(limiter.limit("audit:5.6.7.8")).toEqual({ success: true });

    // Window expires cleanly
    now += 60_001;
    expect(limiter.limit("audit:1.2.3.4")).toEqual({ success: true });
  });

  it("loads .env quotes/comments without overriding existing env vars and validates PORT", () => {
    const envFile = path.join(makeTempDir(), ".env");
    fs.writeFileSync(
      envFile,
      [
        "# Comment line",
        "CC_TEST_A=hello",
        'CC_TEST_B="quoted value"',
        "export CC_TEST_C='single quoted'",
        "CC_TEST_OVERRIDE=from_file",
      ].join("\n"),
      "utf8"
    );

    const prevKeys = ["CC_TEST_A", "CC_TEST_B", "CC_TEST_C", "CC_TEST_OVERRIDE"] as const;
    const saved = Object.fromEntries(prevKeys.map((k) => [k, process.env[k]]));
    for (const k of prevKeys) delete process.env[k];
    process.env.CC_TEST_OVERRIDE = "from_env";

    try {
      loadDotEnv(envFile);
      expect(process.env.CC_TEST_A).toBe("hello");
      expect(process.env.CC_TEST_B).toBe("quoted value");
      expect(process.env.CC_TEST_C).toBe("single quoted");
      expect(process.env.CC_TEST_OVERRIDE).toBe("from_env");
    } finally {
      for (const k of prevKeys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }

    expect(readServerConfig({}).port).toBe(3000);
    expect(readServerConfig({}).dbPath).toBe("./data/citations.db");
    expect(() => readServerConfig({ PORT: "not-a-port" })).toThrow(/Invalid PORT/);
  });

  it("keeps public UI free of provider brand names, /mcp links, and Cloudflare/D1 wording", () => {
    const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
    const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");

    for (const [name, content] of [
      ["public/index.html", indexHtml],
      ["public/app.js", appJs],
    ] as const) {
      expect(content, name).not.toMatch(/\b(?:Crossref|OpenAlex|DOAJ|OpenAIRE|Open Library)\b/i);
      expect(content, name).not.toMatch(/\/mcp\b/i);
      expect(content, name).not.toMatch(/\b(?:Cloudflare|Wrangler|D1)\b/i);
    }
    expect(indexHtml).not.toMatch(/\bPubMed\b/i);
  });
});
