import type { ProviderCandidate } from "../../types";
import { normalizeIsbn } from "../parser";
import { extractYearFromString, fetchWithRetry } from "./common";
import type { ProviderCallOptions } from "./crossref";

interface OpenLibraryBook {
  title?: string;
  subtitle?: string;
  authors?: Array<{ name?: string }>;
  publish_date?: string;
  publishers?: Array<{ name?: string }>;
  url?: string;
  identifiers?: { isbn_13?: string[]; isbn_10?: string[] };
}

function isStrictlyValidIsbn(isbn: string): boolean {
  if (/^\d{9}[\dX]$/.test(isbn)) {
    if (/^(\d)\1+$/.test(isbn) || /^123456789[\dX]$/.test(isbn)) return false;
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      const value = isbn[i] === "X" ? 10 : Number.parseInt(isbn[i], 10);
      sum += value * (10 - i);
    }
    return sum % 11 === 0;
  }
  if (/^97[89]\d{10}$/.test(isbn)) {
    if (
      /^97[89]0{9}\d$/.test(isbn) ||
      /^97[89](\d)\1{8}\d$/.test(isbn) ||
      /^97[89]123456789\d$/.test(isbn)
    ) {
      return false;
    }
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const digit = Number.parseInt(isbn[i], 10);
      sum += digit * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    return check === Number.parseInt(isbn[12], 10);
  }
  return false;
}

function mergeBookTitle(rawTitle: string, rawSubtitle?: string): string {
  const title = rawTitle.trim();
  const subtitle = rawSubtitle?.trim() || "";
  if (!subtitle) return title;
  const lowerTitle = title.toLowerCase();
  const lowerSub = subtitle.toLowerCase();
  if (lowerTitle.endsWith(lowerSub) || lowerTitle.includes(`: ${lowerSub}`)) {
    return title;
  }
  return `${title.replace(/[:\s]+$/, "")}: ${subtitle}`;
}

export async function lookupOpenLibraryByIsbn(
  isbn: string,
  fetchFn: typeof fetch = fetch,
  opts: ProviderCallOptions = {}
): Promise<ProviderCandidate | null> {
  const normalized = normalizeIsbn(isbn);
  if (!normalized || !isStrictlyValidIsbn(normalized)) return null;

  const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(normalized)}&format=json&jscmd=data`;
  const res = await fetchWithRetry(url, fetchFn, opts);
  if (res.status === 404 || !res.ok) return null;
  const data = (await res.json()) as Record<string, OpenLibraryBook>;
  const book = data[`ISBN:${normalized}`];
  if (!book?.title) return null;

  return {
    provider: "openlibrary",
    sourceType: "book",
    title: mergeBookTitle(book.title, book.subtitle),
    authors: (book.authors ?? []).map((a) => a.name?.trim() || "").filter(Boolean),
    year: extractYearFromString(book.publish_date),
    venue: null,
    volume: null,
    issue: null,
    pages: null,
    publisher: book.publishers?.[0]?.name?.trim() || null,
    edition: null,
    isbn: book.identifiers?.isbn_13?.[0] || book.identifiers?.isbn_10?.[0] || normalized,
    url: book.url || `https://openlibrary.org/isbn/${normalized}`,
    doi: null,
    arxivId: null,
    pmid: null,
    retracted: false,
  };
}
