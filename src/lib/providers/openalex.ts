import type { ProviderCandidate, SourceType } from "../../types";
import { fetchWithRetry } from "./common";
import type { ProviderCallOptions } from "./crossref";

interface OpenAlexAuthorship {
  author?: { display_name?: string };
}

interface OpenAlexWork {
  id?: string;
  doi?: string;
  type?: string;
  title?: string;
  display_name?: string;
  publication_year?: number;
  is_retracted?: boolean;
  authorships?: OpenAlexAuthorship[];
  biblio?: {
    volume?: string | null;
    issue?: string | null;
    first_page?: string | null;
    last_page?: string | null;
  };
  ids?: {
    pmid?: string;
    doi?: string;
  };
  primary_location?: {
    landing_page_url?: string;
    source?: { display_name?: string; host_organization_name?: string };
  };
  cited_by_count?: number;
}

export interface OpenAlexCallOptions extends ProviderCallOptions {
  apiKey?: string;
}

function appendApiKey(url: string, apiKey?: string): string {
  const trimmed = apiKey?.trim();
  if (!trimmed) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}api_key=${encodeURIComponent(trimmed)}`;
}

function mapOpenAlexType(type?: string): SourceType {
  switch ((type || "").toLowerCase()) {
    case "article":
    case "review":
      return "journal";
    case "book":
    case "monograph":
      return "book";
    case "book-chapter":
      return "chapter";
    case "proceedings-article":
      return "conference";
    case "preprint":
      return "preprint";
    case "dissertation":
      return "thesis";
    default:
      return "journal";
  }
}

function mapOpenAlexWork(work: OpenAlexWork): ProviderCandidate | null {
  const title = (work.title || work.display_name || "").trim();
  if (!title) return null;

  const authors = (work.authorships ?? [])
    .map((a) => a.author?.display_name?.trim() || "")
    .filter(Boolean);

  const rawDoi = work.doi || work.ids?.doi || null;
  const doi = rawDoi
    ? rawDoi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").toLowerCase()
    : null;

  const pmid = work.ids?.pmid
    ? work.ids.pmid.replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "").replace(/\/$/, "")
    : null;

  const fp = work.biblio?.first_page?.trim() || null;
  const lp = work.biblio?.last_page?.trim() || null;
  const pages = fp ? (lp && lp !== fp ? `${fp}-${lp}` : fp) : null;
  const isPostedContent = (work.type || "").toLowerCase() === "preprint";
  const citationCount =
    typeof work.cited_by_count === "number" && Number.isFinite(work.cited_by_count)
      ? work.cited_by_count
      : undefined;

  return {
    provider: "openalex",
    sourceType: mapOpenAlexType(work.type),
    title,
    authors,
    year: typeof work.publication_year === "number" ? work.publication_year : null,
    venue: work.primary_location?.source?.display_name?.trim() || null,
    volume: work.biblio?.volume?.trim() || null,
    issue: work.biblio?.issue?.trim() || null,
    pages,
    publisher: work.primary_location?.source?.host_organization_name?.trim() || null,
    edition: null,
    isbn: null,
    url: doi ? `https://doi.org/${doi}` : work.primary_location?.landing_page_url || work.id || null,
    doi,
    arxivId: null,
    pmid,
    retracted: Boolean(work.is_retracted),
    ...(isPostedContent ? { isPostedContent: true } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
  };
}

export async function lookupOpenAlexByDoi(
  doi: string,
  fetchFn: typeof fetch = fetch,
  opts: OpenAlexCallOptions = {}
): Promise<ProviderCandidate | null> {
  const url = appendApiKey(
    `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`,
    opts.apiKey
  );
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (res.status === 404 || !res.ok) return null;
  const data = (await res.json()) as OpenAlexWork;
  return mapOpenAlexWork(data);
}

export async function searchOpenAlex(
  query: string,
  fetchFn: typeof fetch = fetch,
  opts: OpenAlexCallOptions = {}
): Promise<ProviderCandidate[]> {
  const url = appendApiKey(
    `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=3`,
    opts.apiKey
  );
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: OpenAlexWork[] };
  return (data.results ?? [])
    .map(mapOpenAlexWork)
    .filter((c): c is ProviderCandidate => c !== null);
}
