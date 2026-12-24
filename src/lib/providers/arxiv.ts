import type { CitationWarning, ProviderCandidate } from "../../types";
import { extractFirstAuthorSurname, getMeaningfulTitleTokens } from "../matcher";
import { decodeXmlEntities, extractYearFromString, fetchWithRetry } from "./common";
import type { ProviderCallOptions } from "./crossref";

export interface ArxivCallOptions extends ProviderCallOptions {
  authors?: string | null;
  allowKeywordFallback?: boolean;
  allowTitleOnlyFallback?: boolean;
  preferTitleOnlyFallback?: boolean;
  maxRequests?: number;
}

function extractTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const match = block.match(re);
  return match ? decodeXmlEntities(match[1].replace(/\s+/g, " ").trim()) : null;
}

function parseArxivAtom(xml: string): ProviderCandidate[] {
  const entries: ProviderCandidate[] = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = extractTag(block, "title");
    if (!title || title.toLowerCase() === "error") continue;

    const idUrl = extractTag(block, "id");
    const arxivId = idUrl
      ? idUrl
          .replace(/^https?:\/\/arxiv\.org\/abs\//i, "")
          .replace(/v\d+$/i, "")
          .trim()
      : null;

    const authors: string[] = [];
    const authorRegex = /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = authorRegex.exec(block)) !== null) {
      const name = decodeXmlEntities(aMatch[1].replace(/\s+/g, " ").trim());
      if (name) authors.push(name);
    }

    const published = extractTag(block, "published");
    const doi = extractTag(block, "arxiv:doi");
    const journalRef = extractTag(block, "arxiv:journal_ref");
    const comment = extractTag(block, "arxiv:comment");
    const isWithdrawn = Boolean(comment && /\bwithdrawn\b/i.test(comment));

    const warnings: CitationWarning[] = [];
    if (isWithdrawn) {
      warnings.push({
        code: "withdrawn",
        message: `arXiv comment indicates this preprint was withdrawn (${comment}).`,
        severity: "warn",
      });
    }

    entries.push({
      provider: "arxiv",
      sourceType: journalRef ? "journal" : "preprint",
      title,
      authors,
      year: extractYearFromString(published),
      venue: journalRef || "arXiv",
      volume: null,
      issue: null,
      pages: null,
      publisher: null,
      edition: null,
      isbn: null,
      url: arxivId ? `https://arxiv.org/abs/${arxivId}` : idUrl,
      doi: doi ? doi.toLowerCase() : null,
      arxivId,
      pmid: null,
      retracted: isWithdrawn,
      warnings,
    });
  }

  return entries;
}

export async function lookupArxivById(
  arxivId: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate | null> {
  const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`;
  const res = await fetchWithRetry(url, fetchFn, {
    ...opts,
    headers: { Accept: "application/atom+xml" },
  });
  if (!res.ok) return null;
  const xml = await res.text();
  return parseArxivAtom(xml)[0] ?? null;
}

async function runArxivSearchQuery(
  searchQuery: string,
  fetchFn: typeof fetch,
  opts: ProviderCallOptions
): Promise<ProviderCandidate[]> {
  const url = `https://export.arxiv.org/api/query?search_query=${searchQuery}&max_results=5`;
  const res = await fetchWithRetry(url, fetchFn, {
    ...opts,
    headers: { Accept: "application/atom+xml" },
  });
  if (!res.ok) return [];
  const xml = await res.text();
  return parseArxivAtom(xml);
}

export async function searchArxiv(
  query: string,
  fetchFn: typeof fetch = fetch,
  opts: ArxivCallOptions = {}
): Promise<ProviderCandidate[]> {
  const cleaned = query.replace(/["'()]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  const maxRequests = Math.max(1, opts.maxRequests ?? 2);
  let requestsMade = 0;

  const rawSurname = extractFirstAuthorSurname(opts.authors);
  const authorSurname = rawSurname ? rawSurname.replace(/[^a-z0-9-]/gi, "").trim() : "";
  const titleQuery = `ti:${encodeURIComponent(`"${cleaned}"`)}`;

  if (!authorSurname) {
    return runArxivSearchQuery(titleQuery, fetchFn, opts);
  }

  const authorClause = `au:${encodeURIComponent(authorSurname)}`;
  requestsMade++;
  const exactHits = await runArxivSearchQuery(`${titleQuery}+AND+${authorClause}`, fetchFn, opts);
  if (exactHits.length > 0 || requestsMade >= maxRequests) {
    return exactHits;
  }

  // Only run fallbacks for non-generic titles (>= 3 meaningful content tokens)
  const contentWords = [...getMeaningfulTitleTokens(cleaned)];
  if (contentWords.length < 3) {
    return exactHits;
  }

  if (opts.preferTitleOnlyFallback && opts.allowTitleOnlyFallback) {
    requestsMade++;
    return runArxivSearchQuery(titleQuery, fetchFn, opts);
  }

  if (opts.allowKeywordFallback !== false && requestsMade < maxRequests) {
    const phrase = contentWords.slice(0, 2).join(" ");
    const keywordQuery = `all:${encodeURIComponent(`"${phrase}"`)}+AND+${authorClause}`;
    requestsMade++;
    const kwHits = await runArxivSearchQuery(keywordQuery, fetchFn, opts);
    if (kwHits.length > 0 || requestsMade >= maxRequests) {
      return kwHits;
    }
  }

  if (opts.allowTitleOnlyFallback && requestsMade < maxRequests) {
    requestsMade++;
    return runArxivSearchQuery(titleQuery, fetchFn, opts);
  }

  return [];
}
