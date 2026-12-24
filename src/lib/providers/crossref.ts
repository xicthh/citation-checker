import type { CitationWarning, ProviderCandidate, SourceType } from "../../types";
import { fetchWithRetry, type SubrequestBudget } from "./common";

interface CrossrefAuthor {
  given?: string;
  family?: string;
  name?: string;
}

interface CrossrefUpdateItem {
  type?: string;
  label?: string;
}

interface CrossrefWork {
  DOI?: string;
  type?: string;
  title?: string[];
  author?: CrossrefAuthor[];
  issued?: { "date-parts"?: number[][] };
  published?: { "date-parts"?: number[][] };
  "container-title"?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  "article-number"?: string;
  publisher?: string;
  "edition-number"?: string;
  ISBN?: string[];
  URL?: string;
  "update-to"?: CrossrefUpdateItem[];
  "updated-by"?: CrossrefUpdateItem[];
  relation?: Record<string, unknown>;
  "is-referenced-by-count"?: number;
}

function mapCrossrefType(type?: string): SourceType {
  switch ((type || "").toLowerCase()) {
    case "journal-article":
      return "journal";
    case "book":
    case "monograph":
    case "edited-book":
      return "book";
    case "book-chapter":
    case "book-section":
      return "chapter";
    case "proceedings-article":
    case "proceedings":
      return "conference";
    case "posted-content":
      return "preprint";
    case "dissertation":
      return "thesis";
    default:
      return "journal";
  }
}

function hasNonEmptyRelation(relation: Record<string, unknown> | undefined, key: string): boolean {
  if (!relation || !Object.hasOwn(relation, key)) return false;
  const val = relation[key];
  if (Array.isArray(val)) return val.length > 0;
  return Boolean(val);
}

function mapCrossrefWork(work: CrossrefWork): ProviderCandidate | null {
  const title = work.title?.[0]?.trim();
  if (!title) return null;

  const authors = (work.author ?? [])
    .map((a) => (a.name ? a.name : [a.given, a.family].filter(Boolean).join(" ")))
    .filter(Boolean);

  const year =
    work.issued?.["date-parts"]?.[0]?.[0] ??
    work.published?.["date-parts"]?.[0]?.[0] ??
    null;

  const updates = [...(work["update-to"] ?? []), ...(work["updated-by"] ?? [])];
  const hasRetractionRelation = hasNonEmptyRelation(work.relation, "is-retracted-by");
  const hasRetractionUpdate = updates.some((u) => {
    const t = `${u.type ?? ""} ${u.label ?? ""}`.toLowerCase();
    return t.includes("retraction") || t.includes("retracted");
  });
  const hasConcern =
    hasNonEmptyRelation(work.relation, "has-expression-of-concern") ||
    updates.some((u) => {
      const t = `${u.type ?? ""} ${u.label ?? ""}`.toLowerCase();
      return t.includes("expression-of-concern") || t.includes("expression of concern");
    });

  const warnings: CitationWarning[] = [];
  if (hasConcern) {
    warnings.push({
      code: "expression_of_concern",
      message: "An Expression of Concern has been issued for this publication.",
      severity: "warn",
    });
  }

  const doi = work.DOI?.toLowerCase() || null;
  const isPostedContent = (work.type || "").toLowerCase() === "posted-content";
  const isVersionOf = hasNonEmptyRelation(work.relation, "is-version-of");
  const citationCount =
    typeof work["is-referenced-by-count"] === "number" &&
    Number.isFinite(work["is-referenced-by-count"])
      ? work["is-referenced-by-count"]
      : undefined;

  return {
    provider: "crossref",
    sourceType: mapCrossrefType(work.type),
    title,
    authors,
    year: typeof year === "number" ? year : null,
    venue: work["container-title"]?.[0]?.trim() || null,
    volume: work.volume?.trim() || null,
    issue: work.issue?.trim() || null,
    pages: work.page?.trim() || work["article-number"]?.trim() || null,
    publisher: work.publisher?.trim() || null,
    edition: work["edition-number"]?.trim() || null,
    isbn: work.ISBN?.[0]?.replace(/[^0-9Xx]/g, "").toUpperCase() || null,
    url: doi ? `https://doi.org/${doi}` : work.URL || null,
    doi,
    arxivId: null,
    pmid: null,
    retracted: hasRetractionRelation || hasRetractionUpdate,
    warnings,
    ...(isPostedContent ? { isPostedContent: true } : {}),
    ...(isVersionOf ? { isVersionOf: true } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
  };
}

export interface ProviderCallOptions {
  contactEmail?: string;
  budget?: SubrequestBudget;
  skipRetryOn429?: boolean;
  retries?: number;
}

function normalizeCrossrefQuery(query: string): string {
  return query
    .replace(/[“”„"‘’`()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function lookupCrossrefByDoi(
  doi: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate | null> {
  const res = await fetchWithRetry(
    `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
    fetchFn,
    opts
  );
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const data = (await res.json()) as { message?: CrossrefWork };
  return data.message ? mapCrossrefWork(data.message) : null;
}

interface CslJsonWork {
  DOI?: string;
  type?: string;
  title?: string | string[];
  author?: CrossrefAuthor[];
  issued?: { "date-parts"?: number[][] };
  published?: { "date-parts"?: number[][] };
  "container-title"?: string | string[];
  volume?: string;
  issue?: string;
  page?: string;
  "article-number"?: string;
  publisher?: string;
  "edition-number"?: string;
  ISBN?: string[];
  URL?: string;
}

export async function lookupDoiViaContentNegotiation(
  doi: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate | null> {
  const res = await fetchWithRetry(
    `https://doi.org/${encodeURIComponent(doi)}`,
    fetchFn,
    {
      ...opts,
      headers: { Accept: "application/vnd.citationstyles.csl+json" },
    }
  );
  if (res.status === 404 || !res.ok) return null;
  const data = (await res.json()) as CslJsonWork;
  const work: CrossrefWork = {
    ...data,
    title: Array.isArray(data.title) ? data.title : data.title ? [data.title] : [],
    "container-title": Array.isArray(data["container-title"])
      ? data["container-title"]
      : data["container-title"]
        ? [data["container-title"]]
        : [],
  };
  return mapCrossrefWork(work);
}

export async function searchCrossref(
  query: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate[]> {
  const cleaned = normalizeCrossrefQuery(query);
  if (!cleaned) return [];
  const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(cleaned)}&rows=5`;
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (!res.ok) return [];
  const data = (await res.json()) as { message?: { items?: CrossrefWork[] } };
  const items = data.message?.items ?? [];
  return items.map(mapCrossrefWork).filter((c): c is ProviderCandidate => c !== null);
}

export async function searchCrossrefStructured(
  title: string,
  author: string | null | undefined,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate[]> {
  const cleanTitle = normalizeCrossrefQuery(title);
  if (!cleanTitle) return [];
  const params = new URLSearchParams({ "query.title": cleanTitle, rows: "5" });
  const cleanAuthor = author ? normalizeCrossrefQuery(author.split(";")[0] || author) : "";
  if (cleanAuthor) params.set("query.author", cleanAuthor.slice(0, 80));
  const res = await fetchWithRetry(
    `https://api.crossref.org/works?${params.toString()}`,
    fetchFn,
    opts
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { message?: { items?: CrossrefWork[] } };
  const items = data.message?.items ?? [];
  return items.map(mapCrossrefWork).filter((c): c is ProviderCandidate => c !== null);
}

export interface CrossrefJournalMatch {
  title: string;
  issn: string | null;
  publisher: string | null;
}

function normalizeJournalName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function checkJournalExistsInCrossref(
  venue: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<CrossrefJournalMatch | null> {
  const cleanVenue = normalizeCrossrefQuery(venue);
  if (!cleanVenue || cleanVenue.length < 4) return null;

  const res = await fetchWithRetry(
    `https://api.crossref.org/journals?query=${encodeURIComponent(cleanVenue)}&rows=5`,
    fetchFn,
    opts
  );
  if (!res.ok) return null;

  const data = (await res.json()) as {
    message?: {
      items?: Array<{
        title?: string;
        ISSN?: string[];
        publisher?: string;
      }>;
    };
  };
  const items = data.message?.items ?? [];
  const targetNorm = normalizeJournalName(cleanVenue);
  const stop = new Set(["the", "of", "and", "in", "on", "for", "a", "an"]);
  const targetTokens = targetNorm.split(" ").filter((t) => t.length > 1 && !stop.has(t));
  if (targetTokens.length === 0) return null;

  for (const item of items) {
    const itemTitle = item.title?.trim();
    if (!itemTitle) continue;
    const itemNorm = normalizeJournalName(itemTitle);
    if (itemNorm === targetNorm) {
      return {
        title: itemTitle,
        issn: item.ISSN?.[0] ?? null,
        publisher: item.publisher?.trim() || null,
      };
    }
    const itemTokens = new Set(itemNorm.split(" ").filter((t) => t.length > 1 && !stop.has(t)));
    const allTargetInItem = targetTokens.every((t) => itemTokens.has(t));
    if (allTargetInItem && itemTokens.size <= targetTokens.length + 2) {
      return {
        title: itemTitle,
        issn: item.ISSN?.[0] ?? null,
        publisher: item.publisher?.trim() || null,
      };
    }
  }
  return null;
}
