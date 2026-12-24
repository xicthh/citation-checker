import type { CitationWarning, ProviderCandidate } from "../../types";
import { extractYearFromString, fetchWithRetry } from "./common";
import type { ProviderCallOptions } from "./crossref";

interface PubMedSummaryDoc {
  uid?: string;
  title?: string;
  authors?: Array<{ name?: string }>;
  pubdate?: string;
  sortpubdate?: string;
  fulljournalname?: string;
  source?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  pubtype?: string[];
  articleids?: Array<{ idtype?: string; value?: string }>;
}

function mapPubMedDoc(doc: PubMedSummaryDoc): ProviderCandidate | null {
  const rawTitle = doc.title?.trim().replace(/\.$/, "");
  if (!rawTitle) return null;

  const pmid = doc.uid?.trim() || null;
  const doi =
    doc.articleids
      ?.find((a) => a.idtype?.toLowerCase() === "doi")
      ?.value?.trim()
      .toLowerCase() || null;
  const authors = (doc.authors ?? [])
    .map((a) => a.name?.trim() || "")
    .filter(Boolean);
  const pubtypes = (doc.pubtype ?? []).map((t) => t.toLowerCase());
  const retracted = pubtypes.some(
    (t) => t.includes("retracted publication") || t === "retraction of publication"
  );
  const hasConcern = pubtypes.some((t) => t.includes("expression of concern"));

  const warnings: CitationWarning[] = [];
  if (hasConcern) {
    warnings.push({
      code: "expression_of_concern",
      message: "PubMed lists an Expression of Concern for this article.",
      severity: "warn",
    });
  }

  return {
    provider: "pubmed",
    sourceType: "journal",
    title: rawTitle,
    authors,
    year: extractYearFromString(doc.pubdate || doc.sortpubdate),
    venue: doc.fulljournalname?.trim() || doc.source?.trim() || null,
    volume: doc.volume?.trim() || null,
    issue: doc.issue?.trim() || null,
    pages: doc.pages?.trim() || null,
    publisher: null,
    edition: null,
    isbn: null,
    url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : null,
    doi,
    arxivId: null,
    pmid,
    retracted,
    warnings,
  };
}

export async function lookupPubMedById(
  pmid: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate | null> {
  const url = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(pmid)}&retmode=json`;
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    result?: Record<string, PubMedSummaryDoc | string[]>;
  };
  const doc = data.result?.[pmid];
  if (!doc || Array.isArray(doc)) return null;
  return mapPubMedDoc(doc);
}

export async function searchPubMed(
  query: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate[]> {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}[Title]&retmode=json&retmax=5`;
  const searchRes = await fetchWithRetry(searchUrl, fetchFn, opts);
  if (!searchRes.ok) return [];
  const searchData = (await searchRes.json()) as {
    esearchresult?: { idlist?: string[] };
  };
  const ids = searchData.esearchresult?.idlist ?? [];
  if (ids.length === 0) return [];

  const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(ids.join(","))}&retmode=json`;
  const summaryRes = await fetchWithRetry(summaryUrl, fetchFn, opts);
  if (!summaryRes.ok) return [];
  const summaryData = (await summaryRes.json()) as {
    result?: Record<string, PubMedSummaryDoc | string[]>;
  };

  const results: ProviderCandidate[] = [];
  for (const id of ids) {
    const doc = summaryData.result?.[id];
    if (doc && !Array.isArray(doc)) {
      const mapped = mapPubMedDoc(doc);
      if (mapped) results.push(mapped);
    }
  }
  return results;
}
