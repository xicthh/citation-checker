import type { ProviderCandidate } from "../../types";
import { extractYearFromString, fetchWithRetry } from "./common";
import type { ProviderCallOptions } from "./crossref";

interface DoajIdentifier {
  type?: string;
  id?: string;
}

interface DoajLink {
  type?: string;
  url?: string;
}

interface DoajArticle {
  id?: string;
  bibjson?: {
    title?: string;
    author?: Array<{ name?: string }>;
    year?: string;
    journal?: {
      title?: string;
      volume?: string;
      number?: string;
      publisher?: string;
    };
    start_page?: string;
    end_page?: string;
    identifier?: DoajIdentifier[];
    link?: DoajLink[];
  };
}

function mapDoajArticle(item: DoajArticle): ProviderCandidate | null {
  const b = item.bibjson;
  const title = b?.title?.trim();
  if (!title) return null;

  const authors = (b?.author ?? [])
    .map((a) => a.name?.trim())
    .filter((n): n is string => Boolean(n));

  const doiRaw = b?.identifier?.find((id) => (id.type || "").toLowerCase() === "doi")?.id;
  const doi = doiRaw
    ? doiRaw
        .trim()
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
        .replace(/^doi:\s*/i, "")
        .toLowerCase()
    : null;

  const fulltextUrl = b?.link?.find((l) => (l.type || "").toLowerCase() === "fulltext")?.url?.trim();
  const fallbackDoajUrl = item.id ? `https://doaj.org/article/${item.id}` : null;
  const url = doi ? `https://doi.org/${doi}` : fulltextUrl || fallbackDoajUrl || null;

  const sp = b?.start_page?.trim();
  const ep = b?.end_page?.trim();
  const pages = sp && ep ? `${sp}-${ep}` : sp || ep || null;

  return {
    provider: "doaj",
    sourceType: "journal",
    title,
    authors,
    year: extractYearFromString(b?.year),
    venue: b?.journal?.title?.trim() || null,
    volume: b?.journal?.volume?.trim() || null,
    issue: b?.journal?.number?.trim() || null,
    pages,
    publisher: b?.journal?.publisher?.trim() || null,
    edition: null,
    isbn: null,
    url,
    doi,
    arxivId: null,
    pmid: null,
    retracted: false,
  };
}

export async function searchDoaj(
  title: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate[]> {
  const cleanQuery = title
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (!cleanQuery || cleanQuery.length < 4) return [];

  const url = `https://doaj.org/api/search/articles/${encodeURIComponent(cleanQuery)}?pageSize=5`;
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (res.status === 404 || !res.ok) return [];
  const data = (await res.json()) as { results?: DoajArticle[] };
  return (data.results ?? [])
    .map(mapDoajArticle)
    .filter((c): c is ProviderCandidate => c !== null);
}
