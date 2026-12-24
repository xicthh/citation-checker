import type { ProviderCandidate } from "../../types";
import { extractYearFromString, fetchWithRetry } from "./common";
import type { ProviderCallOptions } from "./crossref";

interface OpenAirePid {
  scheme?: string;
  value?: string;
}

interface OpenAireInstance {
  urls?: string[];
  pids?: OpenAirePid[];
  publicationDate?: string;
}

interface OpenAireProduct {
  id?: string;
  mainTitle?: string;
  authors?: Array<{ fullName?: string; name?: string; surname?: string }>;
  publicationDate?: string;
  publisher?: string;
  container?: {
    name?: string;
    vol?: string;
    iss?: string;
    sp?: string;
    ep?: string;
  };
  pids?: OpenAirePid[];
  instances?: OpenAireInstance[];
}

function mapOpenAireProduct(item: OpenAireProduct): ProviderCandidate | null {
  const title = item.mainTitle?.trim();
  if (!title) return null;

  const authors = (item.authors ?? [])
    .map((a) => a.fullName?.trim() || [a.name, a.surname].filter(Boolean).join(" ").trim())
    .filter(Boolean);

  const allPids: OpenAirePid[] = [
    ...(item.pids ?? []),
    ...(item.instances ?? []).flatMap((inst) => inst.pids ?? []),
  ];
  const doiRaw = allPids.find((p) => (p.scheme || "").toLowerCase() === "doi")?.value;
  const doi = doiRaw
    ? doiRaw
        .trim()
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
        .replace(/^doi:\s*/i, "")
        .toLowerCase()
    : null;

  const instanceUrl = (item.instances ?? [])
    .flatMap((inst) => inst.urls ?? [])
    .find((u) => typeof u === "string" && /^https?:\/\//i.test(u))
    ?.trim();

  const sp = item.container?.sp?.trim();
  const ep = item.container?.ep?.trim();
  const pages = sp && ep ? `${sp}-${ep}` : sp || ep || null;

  const year =
    extractYearFromString(item.publicationDate) ??
    extractYearFromString(item.instances?.[0]?.publicationDate);

  return {
    provider: "openaire",
    sourceType: "journal",
    title,
    authors,
    year,
    venue: item.container?.name?.trim() || null,
    volume: item.container?.vol?.trim() || null,
    issue: item.container?.iss?.trim() || null,
    pages,
    publisher: item.publisher?.trim() || null,
    edition: null,
    isbn: null,
    url: doi ? `https://doi.org/${doi}` : instanceUrl || null,
    doi,
    arxivId: null,
    pmid: null,
    retracted: false,
  };
}

export async function searchOpenAire(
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

  const url = `https://api.openaire.eu/graph/v2/researchProducts?search=${encodeURIComponent(cleanQuery)}&pageSize=5`;
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (res.status === 404 || !res.ok) return [];
  const data = (await res.json()) as { results?: OpenAireProduct[] };
  return (data.results ?? [])
    .map(mapOpenAireProduct)
    .filter((c): c is ProviderCandidate => c !== null);
}
