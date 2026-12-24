import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono, type Context } from "hono";
import { fireAndForget } from "../lib/background";
import {
  appendCitationsToAuditRun,
  buildAuditSummary,
  createAuditRun,
  createLookupCache,
  deleteAuditRun,
  getAuditRun,
  listAuditRuns,
  updateCitationInAuditRun,
} from "../lib/db";
import { crossCheckManuscript } from "../lib/inTextChecker";
import {
  MAX_CITATIONS_PER_BATCH,
  MAX_REQUEST_BYTES,
  MAX_TOTAL_CITATIONS_PER_AUDIT,
  parseCitations,
} from "../lib/parser";
import { resolveWebOwner } from "../lib/session";
import {
  buildCorrectedReferenceList,
  enrichCitationsWithInText,
  formatCitationSuggestion,
  parseCitationStyle,
} from "../lib/styleChecker";
import { detectDuplicates, verifyCitations, verifySingleCitation } from "../lib/verifier";
import {
  ALL_PROVIDERS,
  type AppEnv,
  type AuditRunDetail,
  type CitationStyle,
  type InputFormat,
  type ProviderName,
  type RateLimiter,
  type ReferenceListFormat,
  type SortMode,
} from "../types";

function withInText(detail: AuditRunDetail): AuditRunDetail {
  return {
    run: detail.run,
    citations: enrichCitationsWithInText(detail.citations, detail.run.citationStyle),
  };
}

interface CreateAuditBody {
  title?: string;
  text?: string;
  format?: InputFormat;
  inputFormat?: InputFormat;
  citationStyle?: CitationStyle;
  providers?: ProviderName[];
  forceRefresh?: boolean;
}

interface AppendAuditBody {
  text?: string;
  format?: InputFormat;
  inputFormat?: InputFormat;
  forceRefresh?: boolean;
}

interface PatchCitationBody {
  excluded?: boolean;
  rawText?: string;
  forceRefresh?: boolean;
  manuallyVerified?: boolean;
}

const VALID_INPUT_FORMATS: readonly InputFormat[] = ["auto", "bibtex", "ris", "markdown", "text"];
const VALID_LIST_FORMATS: readonly ReferenceListFormat[] = [
  "text",
  "html",
  "markdown",
  "bibtex",
  "ris",
  "rtf",
];
const VALID_SORT_MODES: readonly SortMode[] = ["auto", "alpha", "original"];

function normalizeProviders(input: unknown): ProviderName[] | undefined {
  if (!Array.isArray(input) || input.length === 0) return undefined;
  const valid = input.filter(
    (p): p is ProviderName =>
      typeof p === "string" && (ALL_PROVIDERS as readonly string[]).includes(p)
  );
  return valid.length > 0 ? valid : undefined;
}

function parseInputFormat(input: unknown): InputFormat | null {
  if (input === undefined || input === null) return "auto";
  if (typeof input !== "string") return null;
  const normalized = input.trim().toLowerCase();
  return (VALID_INPUT_FORMATS as readonly string[]).includes(normalized)
    ? (normalized as InputFormat)
    : null;
}

function resolveBodyInputFormat(body: { format?: unknown; inputFormat?: unknown }): {
  format?: InputFormat;
  error?: string;
} {
  const hasFormat = body.format !== undefined;
  const hasAlias = body.inputFormat !== undefined;
  const parsedFormat = hasFormat ? parseInputFormat(body.format) : undefined;
  const parsedAlias = hasAlias ? parseInputFormat(body.inputFormat) : undefined;

  if (hasFormat && !parsedFormat) {
    return { error: "Unsupported input format. Use auto, bibtex, ris, markdown, or text." };
  }
  if (hasAlias && !parsedAlias) {
    return { error: "Unsupported input format. Use auto, bibtex, ris, markdown, or text." };
  }
  if (parsedFormat && parsedAlias && parsedFormat !== parsedAlias) {
    return { error: "Conflicting format and inputFormat fields." };
  }
  return { format: parsedFormat ?? parsedAlias ?? "auto" };
}

function parseListFormat(input: string | undefined): ReferenceListFormat | null {
  if (input === undefined) return "text";
  const normalized = input.trim().toLowerCase();
  return (VALID_LIST_FORMATS as readonly string[]).includes(normalized)
    ? (normalized as ReferenceListFormat)
    : null;
}

function parseSortMode(input: string | undefined): SortMode | null {
  if (input === undefined) return "auto";
  const normalized = input.trim().toLowerCase();
  return (VALID_SORT_MODES as readonly string[]).includes(normalized)
    ? (normalized as SortMode)
    : null;
}

function isJsonContentType(c: Context): boolean {
  const mediaType = (c.req.header("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json";
}

async function readBoundedJson<T extends object>(
  c: Context
): Promise<{ data?: T; error?: Response }> {
  if (!isJsonContentType(c)) {
    return {
      error: c.json({ error: "Content-Type must be application/json." }, 415),
    };
  }
  const contentLength = Number.parseInt(c.req.header("content-length") ?? "0", 10);
  if (contentLength > MAX_REQUEST_BYTES) {
    return {
      error: c.json({ error: `Payload exceeds maximum size of ${MAX_REQUEST_BYTES} bytes.` }, 413),
    };
  }
  const rawBody = await c.req.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
    return {
      error: c.json({ error: `Payload exceeds maximum size of ${MAX_REQUEST_BYTES} bytes.` }, 413),
    };
  }
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: c.json({ error: "Invalid JSON body." }, 400) };
    }
    return { data: parsed as T };
  } catch {
    return { error: c.json({ error: "Invalid JSON body." }, 400) };
  }
}

function resolveClientIp(c: Context): string {
  const forwarded = c.req.header("X-Forwarded-For")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  const realIp = c.req.header("X-Real-IP")?.trim();
  if (realIp) return realIp;
  try {
    const conn = getConnInfo(c);
    if (conn.remote.address) return conn.remote.address;
  } catch {
    // Unit tests calling app.request() do not provide Node HTTP socket info
  }
  return "unknown";
}

async function checkRateLimit(c: Context, limiter?: RateLimiter): Promise<Response | null> {
  if (!limiter) return null;
  const ip = resolveClientIp(c);
  const { success } = await limiter.limit(`audit:${ip}`);
  if (!success) {
    c.header("Retry-After", "60");
    return c.json({ error: "Too many requests. Please wait a minute and try again." }, 429);
  }
  return null;
}

export function createAuditsRoute(appEnv: AppEnv): Hono {
  const route = new Hono();
  const scheduleBackground = appEnv.scheduleBackground ?? fireAndForget;

  route.use("*", async (c, next) => {
    const { ownerId, setCookieHeader } = await resolveWebOwner(c.req.raw);
    c.set("ownerId" as never, ownerId as never);
    await next();
    if (setCookieHeader) {
      c.header("Set-Cookie", setCookieHeader, { append: true });
    }
  });

  function getOwnerId(c: Context): string {
    return (c.get("ownerId" as never) as string | undefined) ?? "anonymous";
  }

  route.get("/", async (c) => {
    const limitParam = Number.parseInt(c.req.query("limit") ?? "50", 10);
    const runs = await listAuditRuns(
      appEnv.DB,
      getOwnerId(c),
      Number.isFinite(limitParam) ? limitParam : 50
    );
    return c.json({ runs });
  });

  route.get("/:id", async (c) => {
    const detail = await getAuditRun(appEnv.DB, c.req.param("id"), getOwnerId(c));
    if (!detail) return c.json({ error: "Audit run not found." }, 404);
    return c.json(withInText(detail));
  });

  route.delete("/:id", async (c) => {
    const id = c.req.param("id");
    const deleted = await deleteAuditRun(appEnv.DB, id, getOwnerId(c));
    if (!deleted) return c.json({ error: "Audit run not found." }, 404);
    return c.json({ deleted: true, id });
  });

  route.get("/:id/reference-list", async (c) => {
    const styleParam = c.req.query("style");
    let requestedStyle: CitationStyle | null = null;
    if (styleParam !== undefined) {
      requestedStyle = parseCitationStyle(styleParam);
      if (!requestedStyle) {
        return c.json(
          { error: "Unsupported citation style. Use apa, mla, chicago, ieee, ama, or harvard." },
          400
        );
      }
    }

    const format = parseListFormat(c.req.query("format"));
    if (!format) {
      return c.json(
        { error: "Unsupported reference list format. Use text, html, markdown, bibtex, ris, or rtf." },
        400
      );
    }

    const sort = parseSortMode(c.req.query("sort"));
    if (!sort) {
      return c.json({ error: "Unsupported sort mode. Use auto, alpha, or original." }, 400);
    }

    const detail = await getAuditRun(appEnv.DB, c.req.param("id"), getOwnerId(c));
    if (!detail) return c.json({ error: "Audit run not found." }, 404);

    const style = requestedStyle ?? detail.run.citationStyle;
    const includeUnverified =
      c.req.query("includeUnverified") === "true" || c.req.query("includeUnverified") === "1";

    const list = buildCorrectedReferenceList(detail.citations, style, format, {
      includeUnverified,
      sort,
      excludeDuplicates: true,
    });

    return c.json({ ...list, style, format, sort });
  });

  route.post("/", async (c) => {
    const limited = await checkRateLimit(c, appEnv.RATE_LIMITER);
    if (limited) return limited;

    const { data: body, error } = await readBoundedJson<CreateAuditBody>(c);
    if (error) return error;
    if (!body) return c.json({ error: "Invalid JSON body." }, 400);

    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      return c.json(
        { error: "Please provide bibliography text, BibTeX, RIS, or Markdown references." },
        400
      );
    }

    const resolvedFormat = resolveBodyInputFormat(body);
    if (resolvedFormat.error || !resolvedFormat.format) {
      return c.json({ error: resolvedFormat.error ?? "Unsupported input format." }, 400);
    }
    const format = resolvedFormat.format;

    let citationStyle: CitationStyle = "apa";
    if (body.citationStyle !== undefined && body.citationStyle !== null) {
      const parsedStyle = parseCitationStyle(body.citationStyle);
      if (!parsedStyle) {
        return c.json(
          { error: "Unsupported citation style. Use apa, mla, chicago, ieee, ama, or harvard." },
          400
        );
      }
      citationStyle = parsedStyle;
    }

    const providers = normalizeProviders(body.providers);
    const { detectedFormat, citations: parsed } = parseCitations(text, format);

    if (parsed.length === 0) {
      return c.json({ error: "No citations could be parsed from the submitted input." }, 400);
    }
    if (parsed.length > MAX_CITATIONS_PER_BATCH) {
      return c.json(
        {
          error: `Too many citations in one batch (${parsed.length}). Maximum per batch is ${MAX_CITATIONS_PER_BATCH}; use chunked append for up to ${MAX_TOTAL_CITATIONS_PER_AUDIT}.`,
        },
        400
      );
    }

    const runId = crypto.randomUUID();
    const ownerId = getOwnerId(c);
    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : `Audit (${parsed.length} ${parsed.length === 1 ? "citation" : "citations"})`;

    const cache = createLookupCache(appEnv.DB);

    const verified = await verifyCitations(runId, parsed, {
      providers,
      citationStyle,
      detectedFormat,
      cache,
      contactEmail: appEnv.CONTACT_EMAIL,
      openAlexApiKey: appEnv.OPENALEX_API_KEY,
      forceRefresh: Boolean(body.forceRefresh),
      scheduleBackground,
    });

    const summary = buildAuditSummary(runId, ownerId, title, detectedFormat, citationStyle, verified);
    const detail = await createAuditRun(appEnv.DB, summary, verified);

    console.log(
      JSON.stringify({
        message: "audit run completed",
        runId: summary.id,
        format: detectedFormat,
        citationStyle,
        total: summary.totalCount,
        verified: summary.verifiedCount,
        mismatch: summary.mismatchCount,
        retracted: summary.retractedCount,
        notFound: summary.notFoundCount,
      })
    );

    return c.json(withInText(detail), 201);
  });

  route.post("/:id/append", async (c) => {
    const limited = await checkRateLimit(c, appEnv.RATE_LIMITER);
    if (limited) return limited;

    const ownerId = getOwnerId(c);
    const existing = await getAuditRun(appEnv.DB, c.req.param("id"), ownerId);
    if (!existing) return c.json({ error: "Audit run not found." }, 404);

    const { data: body, error } = await readBoundedJson<AppendAuditBody>(c);
    if (error) return error;
    if (!body) return c.json({ error: "Invalid JSON body." }, 400);

    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return c.json({ error: "Missing citations text." }, 400);

    const resolvedFormat = resolveBodyInputFormat(body);
    if (resolvedFormat.error || !resolvedFormat.format) {
      return c.json({ error: resolvedFormat.error ?? "Unsupported input format." }, 400);
    }
    const format = resolvedFormat.format;

    const { detectedFormat, citations: parsedRaw } = parseCitations(text, format);
    if (parsedRaw.length === 0) {
      return c.json({ error: "No citations could be parsed from chunk." }, 400);
    }
    if (parsedRaw.length > MAX_CITATIONS_PER_BATCH) {
      return c.json({ error: `Chunk exceeds ${MAX_CITATIONS_PER_BATCH} citations.` }, 400);
    }
    if (existing.citations.length + parsedRaw.length > MAX_TOTAL_CITATIONS_PER_AUDIT) {
      return c.json(
        { error: `Audit exceeds maximum of ${MAX_TOTAL_CITATIONS_PER_AUDIT} citations.` },
        400
      );
    }

    const startPos = existing.citations.length;
    const parsed = parsedRaw.map((p, idx) => ({ ...p, position: startPos + idx }));
    const cache = createLookupCache(appEnv.DB);

    const newlyVerified = await verifyCitations(existing.run.id, parsed, {
      citationStyle: existing.run.citationStyle,
      detectedFormat,
      cache,
      contactEmail: appEnv.CONTACT_EMAIL,
      openAlexApiKey: appEnv.OPENALEX_API_KEY,
      forceRefresh: Boolean(body.forceRefresh),
      scheduleBackground,
    });

    const mergedWithDupes = detectDuplicates([...existing.citations, ...newlyVerified]);
    const updated = await appendCitationsToAuditRun(
      appEnv.DB,
      existing.run,
      mergedWithDupes.slice(startPos),
      mergedWithDupes
    );
    return c.json(withInText(updated), 200);
  });

  route.patch("/:id/citations/:citationId", async (c) => {
    const ownerId = getOwnerId(c);
    const existing = await getAuditRun(appEnv.DB, c.req.param("id"), ownerId);
    if (!existing) return c.json({ error: "Audit run not found." }, 404);

    const citationId = c.req.param("citationId");
    const idx = existing.citations.findIndex((item) => item.id === citationId);
    if (idx === -1) return c.json({ error: "Citation not found." }, 404);

    const { data: body, error } = await readBoundedJson<PatchCitationBody>(c);
    if (error) return error;
    if (!body) return c.json({ error: "Invalid JSON body." }, 400);

    const target = existing.citations[idx];
    let updatedTarget = target;

    if (typeof body.rawText === "string" && body.rawText.trim()) {
      const limited = await checkRateLimit(c, appEnv.RATE_LIMITER);
      if (limited) return limited;

      const { detectedFormat, citations: reparsed } = parseCitations(body.rawText.trim(), "auto");
      if (reparsed.length === 0) {
        return c.json({ error: "Could not parse the edited citation." }, 400);
      }
      const cache = createLookupCache(appEnv.DB);
      const rechecked = await verifySingleCitation(
        existing.run.id,
        { ...reparsed[0], position: target.position },
        {
          citationStyle: existing.run.citationStyle,
          detectedFormat,
          cache,
          contactEmail: appEnv.CONTACT_EMAIL,
          openAlexApiKey: appEnv.OPENALEX_API_KEY,
          forceRefresh: Boolean(body.forceRefresh),
          scheduleBackground,
        }
      );
      updatedTarget = {
        ...rechecked,
        id: target.id,
        excluded: typeof body.excluded === "boolean" ? body.excluded : target.excluded,
      };
    } else if (typeof body.manuallyVerified === "boolean") {
      if (body.manuallyVerified) {
        if (target.status === "retracted") {
          return c.json(
            { error: "Retracted citations cannot be marked as manually verified." },
            400
          );
        }
        if (target.status !== "not_found" && target.provider !== "manual") {
          return c.json(
            { error: "Only unverified citations can be marked as manually verified." },
            400
          );
        }
        const reparsed = parseCitations(target.rawText, "auto").citations[0];
        const parsedForSuggestion = {
          position: target.position,
          rawText: target.rawText,
          sourceType: target.sourceType || reparsed?.sourceType || "journal",
          title: target.parsedTitle ?? reparsed?.title ?? null,
          authors: target.parsedAuthors ?? reparsed?.authors ?? null,
          year: target.parsedYear ?? reparsed?.year ?? null,
          venue: target.parsedVenue ?? reparsed?.venue ?? null,
          volume: reparsed?.volume ?? target.matchedVolume ?? null,
          issue: reparsed?.issue ?? target.matchedIssue ?? null,
          pages: reparsed?.pages ?? target.matchedPages ?? null,
          publisher: reparsed?.publisher ?? target.matchedPublisher ?? null,
          edition: reparsed?.edition ?? target.matchedEdition ?? null,
          isbn: target.parsedIsbn ?? reparsed?.isbn ?? null,
          url: target.parsedUrl ?? reparsed?.url ?? null,
          accessDate: target.accessDate ?? reparsed?.accessDate ?? null,
          doi: target.parsedDoi ?? reparsed?.doi ?? null,
          arxivId: target.parsedArxivId ?? reparsed?.arxivId ?? null,
          pmid: target.parsedPmid ?? reparsed?.pmid ?? null,
        };
        const formattedSuggestion = formatCitationSuggestion(
          parsedForSuggestion,
          null,
          existing.run.citationStyle,
          target.position
        );
        updatedTarget = {
          ...target,
          status: "verified",
          provider: "manual",
          manuallyVerified: true,
          confidence: 1,
          excluded: typeof body.excluded === "boolean" ? body.excluded : false,
          mismatchNotes: "Manually verified by user.",
          matchedTitle: null,
          matchedAuthors: null,
          matchedYear: null,
          matchedVenue: null,
          matchedVolume: parsedForSuggestion.volume,
          matchedIssue: parsedForSuggestion.issue,
          matchedPages: parsedForSuggestion.pages,
          matchedPublisher: parsedForSuggestion.publisher,
          matchedEdition: parsedForSuggestion.edition,
          matchedIsbn: null,
          matchedDoi: null,
          matchedArxivId: null,
          matchedPmid: null,
          matchedUrl: null,
          formattedSuggestion,
        };
      } else {
        if (target.provider !== "manual") {
          return c.json({ error: "This citation is not manually verified." }, 400);
        }
        updatedTarget = {
          ...target,
          status: "not_found",
          provider: null,
          manuallyVerified: false,
          confidence: 0,
          mismatchNotes:
            "Unverified — manual check needed. No confident match found across checked sources.",
          matchedTitle: null,
          matchedAuthors: null,
          matchedYear: null,
          matchedVenue: null,
          matchedVolume: null,
          matchedIssue: null,
          matchedPages: null,
          matchedPublisher: null,
          matchedEdition: null,
          matchedIsbn: null,
          matchedDoi: null,
          matchedArxivId: null,
          matchedPmid: null,
          matchedUrl: null,
          formattedSuggestion: null,
        };
      }
    } else if (typeof body.excluded === "boolean") {
      updatedTarget = { ...target, excluded: body.excluded };
    }

    const nextList = [...existing.citations];
    nextList[idx] = updatedTarget;
    const deduped = detectDuplicates(nextList);
    const updated = await updateCitationInAuditRun(appEnv.DB, existing.run, deduped);
    return c.json(withInText(updated), 200);
  });

  route.post("/:id/cross-check", async (c) => {
    const ownerId = getOwnerId(c);
    const existing = await getAuditRun(appEnv.DB, c.req.param("id"), ownerId);
    if (!existing) return c.json({ error: "Audit run not found." }, 404);

    const { data: body, error } = await readBoundedJson<{ manuscriptText?: string }>(c);
    if (error) return error;
    if (!body) return c.json({ error: "Invalid JSON body." }, 400);

    const manuscriptText = typeof body.manuscriptText === "string" ? body.manuscriptText.trim() : "";
    if (!manuscriptText) {
      return c.json({ error: "Please provide manuscript text containing in-text citations." }, 400);
    }

    const enriched = enrichCitationsWithInText(existing.citations, existing.run.citationStyle);
    const report = crossCheckManuscript(manuscriptText, enriched, existing.run.citationStyle);
    return c.json(report);
  });

  return route;
}
