import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type {
  AllResult,
  AuditRunDetail,
  AuditRunSummary,
  CitationResult,
  CitationStyle,
  CitationWarning,
  DatabaseClient,
  DetectedFormat,
  FormatStatus,
  LookupCacheEntry,
  LookupCacheStore,
  PreparedStatement,
  ProviderCandidate,
  ProviderName,
  RunResult,
  SourceType,
} from "../types";

export interface MigrationEntry {
  name: string;
  sql: string;
}

const DEFAULT_DB_PATH = "./data/citations.db";

function getDefaultMigrationsDir(): string {
  if (typeof import.meta?.url === "string" && import.meta.url) {
    return fileURLToPath(new URL("../../migrations", import.meta.url));
  }
  return path.resolve(process.cwd(), "migrations");
}

function normalizeSqlParams(params: unknown[]): SQLInputValue[] {
  return params.map((param) => (param === undefined ? null : (param as SQLInputValue)));
}

class SqlitePreparedStatement implements PreparedStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: SQLInputValue[] = []
  ) {}

  bind(...params: unknown[]): PreparedStatement {
    return new SqlitePreparedStatement(this.db, this.sql, normalizeSqlParams(params));
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params);
    return row ? ({ ...row } as T) : null;
  }

  async all<T = Record<string, unknown>>(): Promise<AllResult<T>> {
    const rows = this.db.prepare(this.sql).all(...this.params);
    return { results: rows.map((row) => ({ ...row }) as T) };
  }

  runSync(): RunResult {
    const info = this.db.prepare(this.sql).run(...this.params);
    return {
      success: true,
      meta: { changes: Number(info.changes ?? 0) },
    };
  }

  async run(): Promise<RunResult> {
    return this.runSync();
  }
}

function applyMigrations(db: DatabaseSync, migrationsOrDir: string | MigrationEntry[]): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL
     );`
  );

  const appliedRows = db
    .prepare(`SELECT name FROM schema_migrations`)
    .all() as Array<{ name: string }>;
  const applied = new Set(appliedRows.map((row) => row.name));

  const entries: MigrationEntry[] = Array.isArray(migrationsOrDir)
    ? [...migrationsOrDir].sort((a, b) => a.name.localeCompare(b.name))
    : fs
        .readdirSync(migrationsOrDir)
        .filter((file) => file.endsWith(".sql"))
        .sort((a, b) => a.localeCompare(b))
        .map((file) => ({
          name: file,
          sql: fs.readFileSync(path.join(migrationsOrDir, file), "utf8"),
        }));

  for (const entry of entries) {
    if (applied.has(entry.name)) continue;
    db.exec("BEGIN");
    try {
      db.exec(entry.sql);
      db.prepare(`INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`).run(
        entry.name,
        new Date().toISOString()
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

export function openSqliteDatabase(
  dbPath: string = DEFAULT_DB_PATH,
  migrationsOrDir?: string | MigrationEntry[]
): DatabaseClient {
  const isMemory = dbPath === ":memory:";
  const resolvedPath = isMemory ? ":memory:" : path.resolve(dbPath);
  if (!isMemory) {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  try {
    // Enforce cascading deletes when audit_runs rows are removed
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    if (!isMemory) {
      db.exec("PRAGMA journal_mode = WAL;");
    }
    applyMigrations(db, migrationsOrDir ?? getDefaultMigrationsDir());
  } catch (error) {
    db.close();
    throw error;
  }

  return {
    prepare(sql: string): PreparedStatement {
      return new SqlitePreparedStatement(db, sql);
    },

    async batch(statements: PreparedStatement[]): Promise<RunResult[]> {
      if (statements.length === 0) return [];
      const results: RunResult[] = [];
      db.exec("BEGIN");
      try {
        for (const stmt of statements) {
          if (stmt instanceof SqlitePreparedStatement) {
            results.push(stmt.runSync());
          } else {
            results.push(await stmt.run());
          }
        }
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    close(): void {
      db.close();
    },
  };
}

interface AuditRunRow {
  id: string;
  owner_id: string;
  title: string;
  input_format: DetectedFormat;
  citation_style: CitationStyle;
  total_count: number;
  verified_count: number;
  mismatch_count: number;
  retracted_count: number;
  not_found_count: number;
  created_at: string;
}

interface CitationRow {
  id: string;
  run_id: string;
  position: number;
  raw_text: string;
  source_type: SourceType;
  parsed_title: string | null;
  parsed_authors: string | null;
  parsed_year: number | null;
  parsed_venue: string | null;
  parsed_isbn: string | null;
  parsed_url: string | null;
  parsed_doi: string | null;
  parsed_arxiv_id: string | null;
  parsed_pmid: string | null;
  status: CitationResult["status"];
  confidence: number;
  matched_title: string | null;
  matched_authors: string | null;
  matched_year: number | null;
  matched_venue: string | null;
  matched_volume: string | null;
  matched_issue: string | null;
  matched_pages: string | null;
  matched_publisher: string | null;
  matched_edition: string | null;
  matched_isbn: string | null;
  matched_doi: string | null;
  matched_arxiv_id: string | null;
  matched_pmid: string | null;
  matched_url: string | null;
  access_date: string | null;
  mismatch_notes: string | null;
  provider: ProviderName | null;
  cached: number;
  format_status: FormatStatus;
  format_issues_json: string | null;
  formatted_suggestion: string | null;
  warnings_json: string | null;
  duplicate_of: string | null;
  excluded: number;
}

const CITATION_SELECT_COLUMNS = `
  id, run_id, position, raw_text, source_type,
  parsed_title, parsed_authors, parsed_year, parsed_venue, parsed_isbn, parsed_url,
  parsed_doi, parsed_arxiv_id, parsed_pmid,
  status, confidence,
  matched_title, matched_authors, matched_year, matched_venue,
  matched_volume, matched_issue, matched_pages, matched_publisher, matched_edition,
  matched_isbn, matched_doi, matched_arxiv_id, matched_pmid, matched_url,
  access_date, mismatch_notes, provider, cached,
  format_status, format_issues_json, formatted_suggestion,
  warnings_json, duplicate_of, excluded
`;

function mapRunRow(row: AuditRunRow): AuditRunSummary {
  return {
    id: row.id,
    ownerId: row.owner_id || "legacy",
    title: row.title,
    inputFormat: row.input_format,
    citationStyle: row.citation_style || "apa",
    totalCount: row.total_count,
    verifiedCount: row.verified_count,
    mismatchCount: row.mismatch_count,
    retractedCount: row.retracted_count,
    notFoundCount: row.not_found_count,
    createdAt: row.created_at,
  };
}

function parseStringArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseWarnings(raw: string | null): CitationWarning[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CitationWarning[]) : [];
  } catch {
    return [];
  }
}

function mapCitationRow(row: CitationRow): CitationResult {
  return {
    id: row.id,
    runId: row.run_id,
    position: row.position,
    rawText: row.raw_text,
    sourceType: row.source_type || "journal",
    parsedTitle: row.parsed_title,
    parsedAuthors: row.parsed_authors,
    parsedYear: row.parsed_year,
    parsedVenue: row.parsed_venue ?? null,
    parsedIsbn: row.parsed_isbn ?? null,
    parsedUrl: row.parsed_url ?? null,
    parsedDoi: row.parsed_doi,
    parsedArxivId: row.parsed_arxiv_id,
    parsedPmid: row.parsed_pmid,
    status: row.status,
    confidence: row.confidence,
    matchedTitle: row.matched_title,
    matchedAuthors: row.matched_authors,
    matchedYear: row.matched_year,
    matchedVenue: row.matched_venue,
    matchedVolume: row.matched_volume ?? null,
    matchedIssue: row.matched_issue ?? null,
    matchedPages: row.matched_pages ?? null,
    matchedPublisher: row.matched_publisher ?? null,
    matchedEdition: row.matched_edition ?? null,
    matchedIsbn: row.matched_isbn ?? null,
    matchedDoi: row.matched_doi ?? null,
    matchedArxivId: row.matched_arxiv_id ?? null,
    matchedPmid: row.matched_pmid ?? null,
    matchedUrl: row.matched_url,
    accessDate: row.access_date ?? null,
    mismatchNotes: row.mismatch_notes,
    provider: row.provider,
    manuallyVerified: row.provider === "manual",
    cached: row.cached === 1,
    formatStatus: row.format_status || "not_applicable",
    formatIssues: parseStringArray(row.format_issues_json),
    formattedSuggestion: row.formatted_suggestion ?? null,
    warnings: parseWarnings(row.warnings_json),
    duplicateOf: row.duplicate_of ?? null,
    excluded: row.excluded === 1,
  };
}

function countStatuses(citations: CitationResult[]) {
  let verifiedCount = 0;
  let mismatchCount = 0;
  let retractedCount = 0;
  let notFoundCount = 0;
  for (const c of citations) {
    if (c.status === "verified") verifiedCount++;
    else if (c.status === "mismatch") mismatchCount++;
    else if (c.status === "retracted") retractedCount++;
    else notFoundCount++;
  }
  return {
    totalCount: citations.length,
    verifiedCount,
    mismatchCount,
    retractedCount,
    notFoundCount,
  };
}

export function buildAuditSummary(
  runId: string,
  ownerId: string,
  title: string,
  inputFormat: DetectedFormat,
  citationStyle: CitationStyle,
  citations: CitationResult[],
  createdAt = new Date().toISOString()
): AuditRunSummary {
  const counts = countStatuses(citations);
  return {
    id: runId,
    ownerId,
    title,
    inputFormat,
    citationStyle,
    ...counts,
    createdAt,
  };
}

function buildInsertCitationStmt(db: DatabaseClient, c: CitationResult): PreparedStatement {
  return db
    .prepare(
      `INSERT INTO citations (
        id, run_id, position, raw_text, source_type,
        parsed_title, parsed_authors, parsed_year, parsed_venue, parsed_isbn, parsed_url,
        parsed_doi, parsed_arxiv_id, parsed_pmid,
        status, confidence,
        matched_title, matched_authors, matched_year, matched_venue,
        matched_volume, matched_issue, matched_pages, matched_publisher, matched_edition,
        matched_isbn, matched_doi, matched_arxiv_id, matched_pmid, matched_url,
        access_date, mismatch_notes, provider, cached,
        format_status, format_issues_json, formatted_suggestion,
        warnings_json, duplicate_of, excluded
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?
      )`
    )
    .bind(
      c.id,
      c.runId,
      c.position,
      c.rawText,
      c.sourceType,
      c.parsedTitle,
      c.parsedAuthors,
      c.parsedYear,
      c.parsedVenue,
      c.parsedIsbn,
      c.parsedUrl,
      c.parsedDoi,
      c.parsedArxivId,
      c.parsedPmid,
      c.status,
      c.confidence,
      c.matchedTitle,
      c.matchedAuthors,
      c.matchedYear,
      c.matchedVenue,
      c.matchedVolume,
      c.matchedIssue,
      c.matchedPages,
      c.matchedPublisher,
      c.matchedEdition,
      c.matchedIsbn,
      c.matchedDoi,
      c.matchedArxivId,
      c.matchedPmid,
      c.matchedUrl,
      c.accessDate,
      c.mismatchNotes,
      c.provider,
      c.cached ? 1 : 0,
      c.formatStatus,
      JSON.stringify(c.formatIssues),
      c.formattedSuggestion,
      JSON.stringify(c.warnings),
      c.duplicateOf,
      c.excluded ? 1 : 0
    );
}

export async function createAuditRun(
  db: DatabaseClient,
  run: AuditRunSummary,
  citations: CitationResult[]
): Promise<AuditRunDetail> {
  const statements: PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO audit_runs
          (id, owner_id, title, input_format, citation_style, total_count, verified_count, mismatch_count, retracted_count, not_found_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        run.id,
        run.ownerId,
        run.title,
        run.inputFormat,
        run.citationStyle,
        run.totalCount,
        run.verifiedCount,
        run.mismatchCount,
        run.retractedCount,
        run.notFoundCount,
        run.createdAt
      ),
    ...citations.map((c) => buildInsertCitationStmt(db, c)),
  ];

  await db.batch(statements);
  return { run, citations };
}

export async function listAuditRuns(
  db: DatabaseClient,
  ownerId: string,
  limit = 50
): Promise<AuditRunSummary[]> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(Math.trunc(limit), 100)) : 50;
  const result = await db
    .prepare(
      `SELECT id, owner_id, title, input_format, citation_style, total_count, verified_count, mismatch_count, retracted_count, not_found_count, created_at
       FROM audit_runs
       WHERE owner_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .bind(ownerId, safeLimit)
    .all<AuditRunRow>();
  return (result.results ?? []).map(mapRunRow);
}

export async function getAuditRun(
  db: DatabaseClient,
  runId: string,
  ownerId: string
): Promise<AuditRunDetail | null> {
  const runRow = await db
    .prepare(
      `SELECT id, owner_id, title, input_format, citation_style, total_count, verified_count, mismatch_count, retracted_count, not_found_count, created_at
       FROM audit_runs
       WHERE id = ? AND owner_id = ?`
    )
    .bind(runId, ownerId)
    .first<AuditRunRow>();

  if (!runRow) return null;

  const citationsRes = await db
    .prepare(
      `SELECT ${CITATION_SELECT_COLUMNS}
       FROM citations
       WHERE run_id = ?
       ORDER BY position ASC`
    )
    .bind(runId)
    .all<CitationRow>();

  return {
    run: mapRunRow(runRow),
    citations: (citationsRes.results ?? []).map(mapCitationRow),
  };
}

export async function deleteAuditRun(
  db: DatabaseClient,
  runId: string,
  ownerId: string
): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM audit_runs WHERE id = ? AND owner_id = ?`)
    .bind(runId, ownerId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function appendCitationsToAuditRun(
  db: DatabaseClient,
  run: AuditRunSummary,
  newCitations: CitationResult[],
  allCitationsWithDuplicates: CitationResult[]
): Promise<AuditRunDetail> {
  const counts = countStatuses(allCitationsWithDuplicates);
  const statements: PreparedStatement[] = [
    ...newCitations.map((c) => buildInsertCitationStmt(db, c)),
    ...allCitationsWithDuplicates
      .filter((c) => !newCitations.some((n) => n.id === c.id))
      .map((c) =>
        db
          .prepare(`UPDATE citations SET duplicate_of = ?, warnings_json = ? WHERE id = ? AND run_id = ?`)
          .bind(c.duplicateOf, JSON.stringify(c.warnings), c.id, run.id)
      ),
    db
      .prepare(
        `UPDATE audit_runs
         SET total_count = ?, verified_count = ?, mismatch_count = ?, retracted_count = ?, not_found_count = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        counts.totalCount,
        counts.verifiedCount,
        counts.mismatchCount,
        counts.retractedCount,
        counts.notFoundCount,
        run.id,
        run.ownerId
      ),
  ];

  await db.batch(statements);
  return {
    run: { ...run, ...counts },
    citations: allCitationsWithDuplicates,
  };
}

export async function updateCitationInAuditRun(
  db: DatabaseClient,
  run: AuditRunSummary,
  allCitations: CitationResult[]
): Promise<AuditRunDetail> {
  const counts = countStatuses(allCitations);
  const statements: PreparedStatement[] = [
    ...allCitations.map((c) =>
      db
        .prepare(
          `UPDATE citations SET
            raw_text = ?, source_type = ?,
            parsed_title = ?, parsed_authors = ?, parsed_year = ?, parsed_venue = ?, parsed_isbn = ?, parsed_url = ?,
            parsed_doi = ?, parsed_arxiv_id = ?, parsed_pmid = ?,
            status = ?, confidence = ?,
            matched_title = ?, matched_authors = ?, matched_year = ?, matched_venue = ?,
            matched_volume = ?, matched_issue = ?, matched_pages = ?, matched_publisher = ?, matched_edition = ?,
            matched_isbn = ?, matched_doi = ?, matched_arxiv_id = ?, matched_pmid = ?, matched_url = ?,
            access_date = ?, mismatch_notes = ?, provider = ?, cached = ?,
            format_status = ?, format_issues_json = ?, formatted_suggestion = ?,
            warnings_json = ?, duplicate_of = ?, excluded = ?
           WHERE id = ? AND run_id = ?`
        )
        .bind(
          c.rawText,
          c.sourceType,
          c.parsedTitle,
          c.parsedAuthors,
          c.parsedYear,
          c.parsedVenue,
          c.parsedIsbn,
          c.parsedUrl,
          c.parsedDoi,
          c.parsedArxivId,
          c.parsedPmid,
          c.status,
          c.confidence,
          c.matchedTitle,
          c.matchedAuthors,
          c.matchedYear,
          c.matchedVenue,
          c.matchedVolume,
          c.matchedIssue,
          c.matchedPages,
          c.matchedPublisher,
          c.matchedEdition,
          c.matchedIsbn,
          c.matchedDoi,
          c.matchedArxivId,
          c.matchedPmid,
          c.matchedUrl,
          c.accessDate,
          c.mismatchNotes,
          c.provider,
          c.cached ? 1 : 0,
          c.formatStatus,
          JSON.stringify(c.formatIssues),
          c.formattedSuggestion,
          JSON.stringify(c.warnings),
          c.duplicateOf,
          c.excluded ? 1 : 0,
          c.id,
          run.id
        )
    ),
    db
      .prepare(
        `UPDATE audit_runs
         SET total_count = ?, verified_count = ?, mismatch_count = ?, retracted_count = ?, not_found_count = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        counts.totalCount,
        counts.verifiedCount,
        counts.mismatchCount,
        counts.retractedCount,
        counts.notFoundCount,
        run.id,
        run.ownerId
      ),
  ];

  await db.batch(statements);
  return {
    run: { ...run, ...counts },
    citations: allCitations,
  };
}

export async function pruneExpiredLookupCache(db: DatabaseClient): Promise<number> {
  const now = new Date().toISOString();
  const res = await db
    .prepare(`DELETE FROM lookup_cache WHERE expires_at <= ?`)
    .bind(now)
    .run();
  return res.meta?.changes ?? 0;
}

export function createLookupCache(db: DatabaseClient): LookupCacheStore {
  return {
    async get(cacheKey: string): Promise<LookupCacheEntry | null> {
      try {
        const now = new Date().toISOString();
        const row = await db
          .prepare(
            `SELECT provider, payload_json
             FROM lookup_cache
             WHERE cache_key = ? AND expires_at > ?`
          )
          .bind(cacheKey, now)
          .first<{ provider: string; payload_json: string }>();

        if (!row) return null;
        const parsed = JSON.parse(row.payload_json) as
          | LookupCacheEntry
          | ProviderCandidate
          | null;

        // Backward compatibility for v1 cached rows storing raw ProviderCandidate
        if (parsed && typeof parsed === "object" && "candidate" in parsed && "exactIdMatch" in parsed) {
          return parsed;
        }
        return {
          provider: row.provider === "none" ? null : (row.provider as ProviderName),
          candidate: parsed,
          exactIdMatch: false,
        };
      } catch (error) {
        console.error(
          JSON.stringify({
            message: "lookup cache read failed",
            error: error instanceof Error ? error.message : String(error),
          })
        );
        return null;
      }
    },

    async set(cacheKey, entry, ttlSeconds) {
      try {
        const now = new Date();
        const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
        await db
          .prepare(
            `INSERT INTO lookup_cache (cache_key, provider, payload_json, fetched_at, expires_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(cache_key) DO UPDATE SET
               provider = excluded.provider,
               payload_json = excluded.payload_json,
               fetched_at = excluded.fetched_at,
               expires_at = excluded.expires_at`
          )
          .bind(
            cacheKey,
            entry.provider ?? "none",
            JSON.stringify(entry),
            now.toISOString(),
            expiresAt
          )
          .run();
      } catch (error) {
        console.error(
          JSON.stringify({
            message: "lookup cache write failed",
            error: error instanceof Error ? error.message : String(error),
          })
        );
      }
    },
  };
}
