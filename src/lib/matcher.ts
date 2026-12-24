import type { CitationStatus, ParsedCitation, ProviderCandidate } from "../types";
import { isLikelyOrganizationName } from "./orgNames";

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  є: "ye",
  і: "i",
  ї: "yi",
  ґ: "g",
};

function transliterateCyrillic(value: string): string {
  if (!/[\u0400-\u04ff]/.test(value)) return value;
  let out = "";
  for (const ch of value.toLowerCase()) {
    out += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  return out;
}

export function normalizeText(value: string): string {
  return transliterateCyrillic(value)
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .replace(/ø/g, "o")
    .replace(/Ø/g, "O")
    .replace(/ß/g, "ss")
    .replace(/æ/gi, "ae")
    .replace(/œ/gi, "oe")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STATUS_PREFIX_RE =
  /^\s*(?:retracted(?:\s+(?:article|paper|study|publication|manuscript))?|withdrawn(?:\s+(?:article|paper|study|publication|manuscript))?|erratum|corrigendum|correction(?:\s+to)?)\s*[:—–-]\s*/i;

const NOTICE_TITLE_RE =
  /^\s*(?:(?:retraction|withdrawal|corrigendum|erratum)(?:\s+(?:notice|note|statement|of\s+publication))?\s*[:—–-]|(?:retraction|corrigendum|erratum)\s+(?:to|for|of)\s+(?:["'“]|the\s+)|retraction\s*$)/i;

const EDITION_PAREN_RE =
  /\s*\(\s*(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|rev(?:ised)?\.?|new|updated|expanded|anniversary|international|student|global|paperback|hardcover|annotated|abridged|unabridged)(?:\s+[\w.-]+){0,2}\s+(?:ed(?:ition|n)?\.?|printing|reprint)\s*\)\s*$/i;

const EDITION_SUFFIX_RE =
  /\s*[,.;]?\s+\d+(?:st|nd|rd|th)\s+ed(?:ition)?\.?\s*$/i;

const SERIES_PAREN_RE =
  /\s*\(\s*([^()]{6,90})\s*\)\s*$/;

const TITLE_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "by",
  "with",
  "from",
  "and",
  "or",
  "but",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "as",
  "into",
  "its",
  "their",
  "our",
  "this",
  "that",
  "these",
  "those",
  "via",
  "using",
  "about",
]);

const VENUE_STOPWORDS = new Set([
  "the",
  "of",
  "in",
  "on",
  "and",
  "for",
  "to",
  "a",
  "an",
  "proc",
  "proceedings",
  "international",
  "journal",
  "transactions",
  "conference",
  "symposium",
  "press",
]);

const PREPRINT_VENUES = new Set(["arxiv", "biorxiv", "medrxiv", "ssrn", "chemrxiv", "osf preprints"]);

export function stripStatusPrefix(title: string): string {
  let out = title.trim();
  let guard = 0;
  while (guard < 3) {
    const next = out.replace(STATUS_PREFIX_RE, "").trim();
    if (next === out) break;
    out = next;
    guard++;
  }
  return out || title.trim();
}

export function isNoticeQuery(title: string | null | undefined): boolean {
  if (!title) return false;
  return NOTICE_TITLE_RE.test(title.trim());
}

export function isNoticeCandidate(candidate: ProviderCandidate): boolean {
  if (isNoticeQuery(candidate.title)) return true;
  const firstAuthor = candidate.authors[0]?.trim() || "";
  return /^the\s+editors?\b/i.test(firstAuthor);
}

export function stripBookQualifiers(title: string): string {
  let out = title.trim();
  let guard = 0;
  while (guard < 4) {
    const prev = out;
    out = out.replace(EDITION_PAREN_RE, "").replace(EDITION_SUFFIX_RE, "").trim();
    const seriesMatch = out.match(SERIES_PAREN_RE);
    if (seriesMatch) {
      const inner = seriesMatch[1].trim();
      const words = inner.split(/\s+/).filter(Boolean);
      const looksLikePartOrVol = /\b(?:vol(?:ume)?|part|book|section|no|number)\b/i.test(inner);
      const looksLikeSeries =
        words.length >= 2 &&
        /^[A-Z]/.test(inner) &&
        !looksLikePartOrVol &&
        !/\b\d{4}\b/.test(inner);
      if (looksLikeSeries) {
        out = out.slice(0, seriesMatch.index).trim();
      }
    }
    if (out === prev) break;
    guard++;
  }
  return out || title.trim();
}

function canonicalizeAcademicTitle(value: string): string {
  return normalizeText(stripStatusPrefix(value)).replace(/\bnets\b/g, "networks");
}

export function getMeaningfulTitleTokens(title: string): Set<string> {
  const norm = canonicalizeAcademicTitle(title);
  if (!norm) return new Set();
  return new Set(
    norm.split(" ").filter((t) => t.length > 1 && !TITLE_STOPWORDS.has(t))
  );
}

function getBigrams(value: string): Set<string> {
  const norm = canonicalizeAcademicTitle(value);
  const result = new Set<string>();
  if (norm.length < 2) {
    if (norm) result.add(norm);
    return result;
  }
  for (let i = 0; i < norm.length - 1; i++) {
    result.add(norm.slice(i, i + 2));
  }
  return result;
}

export function titleSimilarity(a: string, b: string): number {
  const normA = canonicalizeAcademicTitle(a);
  const normB = canonicalizeAcademicTitle(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = new Set(normA.split(" ").filter((t) => t.length > 1));
  const tokensB = new Set(normB.split(" ").filter((t) => t.length > 1));
  let tokenOverlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) tokenOverlap++;
  }
  const tokenUnion = new Set([...tokensA, ...tokensB]).size;
  const jaccard = tokenUnion === 0 ? 0 : tokenOverlap / tokenUnion;

  const bigramsA = getBigrams(normA);
  const bigramsB = getBigrams(normB);
  let bigramOverlap = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) bigramOverlap++;
  }
  const dice =
    bigramsA.size + bigramsB.size === 0
      ? 0
      : (2 * bigramOverlap) / (bigramsA.size + bigramsB.size);

  return Math.round((jaccard * 0.6 + dice * 0.4) * 1000) / 1000;
}

export function compareTitleForCandidate(
  parsedTitle: string,
  candidateTitle: string,
  isExactBookMatch = false
): number {
  const a = isExactBookMatch ? stripBookQualifiers(parsedTitle) : parsedTitle;
  const b = isExactBookMatch ? stripBookQualifiers(candidateTitle) : candidateTitle;
  const fullSim = titleSimilarity(a, b);
  if (!isExactBookMatch) return fullSim;

  const aHasColon = a.includes(":");
  const bHasColon = b.includes(":");
  // When only one side omits the subtitle, allow comparing base title if it is sufficiently specific
  if (aHasColon !== bHasColon) {
    const baseA = a.split(":")[0].trim();
    const baseB = b.split(":")[0].trim();
    const shorter = baseA.length <= baseB.length ? baseA : baseB;
    if (shorter.length >= 8 && getMeaningfulTitleTokens(shorter).size >= 2) {
      return Math.max(fullSim, titleSimilarity(baseA, baseB));
    }
  }
  return fullSim;
}

const SURNAME_PARTICLES = new Set([
  "de",
  "del",
  "della",
  "der",
  "den",
  "di",
  "da",
  "dos",
  "das",
  "du",
  "la",
  "le",
  "van",
  "von",
  "al",
  "el",
  "st",
]);

function lastMeaningfulWord(text: string): string | null {
  const words = normalizeText(text).split(" ").filter((w) => w.length > 1);
  if (words.length === 0) return null;
  return words[words.length - 1];
}

export interface ParsedAuthor {
  surname: string;
  initial: string | null;
  compoundTokens: string[];
  raw: string;
}

function splitAuthorString(authors: string): { items: string[]; hasEtAl: boolean } {
  const hasEtAl = /\bet al\.?|\band others\b|\.\.\.|…/i.test(authors);
  const rawParts = authors
    .replace(/,\s*\.\.\.\s*(?=&|and\b|,|$)/gi, " ")
    .replace(/…/g, " ")
    .split(
      /(?<=\.)\s*,\s*(?:&\s*|[aA][nN][dD]\s+)?|\s*(?:;| [aA][nN][dD] |&)\s*|,\s*(?=(?:[A-ZÀ-ŸŁ]\.\s+)+[A-Za-zÀ-ÿŁł])|,\s*(?=[A-ZÀ-ŸŁ][a-zà-ÿł'’-]+\s+[A-Z]{1,3}(?:,|$))/
    )
    .map((s) => s.trim())
    .filter(Boolean);

  return { items: rawParts, hasEtAl };
}

function parseAuthorEntry(raw: string, allowPubmedFormat = true): ParsedAuthor | null {
  const cleaned = raw
    .trim()
    .replace(/\bet al\.?/gi, "")
    .replace(/\bothers\b/gi, "")
    .replace(/^\.{2,}\s*/, "")
    .replace(/,?\s*\b(?:Jr|Sr|II|III|IV)\.?$/i, "")
    .replace(/[,.\s]+$/, "")
    .trim();
  if (!cleaned || /^\.+$/.test(cleaned)) return null;

  // "Last, First" format (e.g., "D'Aquino, L.", "van der Berg, A.", "Kaiser, Ł.")
  if (cleaned.includes(",")) {
    const commaIdx = cleaned.indexOf(",");
    const lastPart = cleaned.slice(0, commaIdx).trim();
    const firstPart = cleaned.slice(commaIdx + 1).trim();
    const surname = lastMeaningfulWord(lastPart);
    if (!surname) return null;
    const normFirst = normalizeText(firstPart).replace(/\s+/g, "");
    const initial = normFirst && /^[a-z]/.test(normFirst) ? normFirst[0] : null;
    const compoundTokens = normalizeText(lastPart)
      .split(" ")
      .filter((w) => w.length >= 2 && !SURNAME_PARTICLES.has(w));
    return { surname, initial, compoundTokens, raw: cleaned };
  }

  // PubMed "Surname Initials" format (e.g., "Jinek M", "Modarelli GC", "van der Berg AB")
  if (allowPubmedFormat) {
    const pubmedMatch = cleaned.match(/^(.+?)\s+([A-Z]{1,3})$/);
    if (pubmedMatch) {
      const maybeSurname = pubmedMatch[1].trim();
      const words = normalizeText(maybeSurname).split(" ").filter(Boolean);
      const nonParticle = words.filter((w) => !SURNAME_PARTICLES.has(w));
      if (nonParticle.length > 0 && /[a-z]/.test(maybeSurname)) {
        const surname = nonParticle[nonParticle.length - 1];
        const initial = pubmedMatch[2][0].toLowerCase();
        const compoundTokens = nonParticle.filter((w) => w.length >= 2);
        return { surname, initial, compoundTokens, raw: cleaned };
      }
    }
  }

  // "First Last" or "F. Last" or Crossref ALL-CAPS "J. D. WATSON"
  const surname = lastMeaningfulWord(cleaned);
  if (!surname) return null;
  const normWords = normalizeText(cleaned).split(" ").filter(Boolean);
  const firstWord = normWords[0];
  const initial =
    normWords.length >= 2 && firstWord && !SURNAME_PARTICLES.has(firstWord) && /^[a-z]/.test(firstWord)
      ? firstWord[0]
      : null;
  const lastSegment = cleaned.split(/\s+/).pop() || cleaned;
  const compoundTokens = normalizeText(lastSegment)
    .split(" ")
    .filter((w) => w.length >= 2 && !SURNAME_PARTICLES.has(w));
  return { surname, initial, compoundTokens, raw: cleaned };
}

export function parseAuthorList(authors: string | string[] | null | undefined): {
  authors: ParsedAuthor[];
  hasEtAl: boolean;
} {
  if (!authors) return { authors: [], hasEtAl: false };
  const split = Array.isArray(authors)
    ? { items: authors, hasEtAl: authors.some((a) => /\bet al\.?/i.test(a)) }
    : splitAuthorString(authors);
  const hasAllCapsLongSurname = split.items.some((item) =>
    /[a-zà-ÿ].*\s+[A-ZÀ-Ÿ]{4,}(?:[,.\s]*$)/.test(item.trim())
  );
  const parsed: ParsedAuthor[] = [];
  for (const item of split.items) {
    const entry = parseAuthorEntry(item, !hasAllCapsLongSurname);
    if (entry) parsed.push(entry);
  }
  return { authors: parsed, hasEtAl: split.hasEtAl };
}

export function extractFirstAuthorSurname(authors: string | string[] | null | undefined): string | null {
  const { authors: parsed } = parseAuthorList(authors);
  return parsed[0]?.surname ?? null;
}

export function extractSurnames(authors: string | string[]): Set<string> {
  const { authors: parsed } = parseAuthorList(authors);
  return new Set(parsed.map((a) => a.surname));
}

function boundedEditDistance1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    edits++;
    if (edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

function surnamesMatch(a: ParsedAuthor, b: ParsedAuthor): boolean {
  if (a.surname === b.surname) return true;
  if (a.compoundTokens.length > 1 && a.compoundTokens.some((t) => t.length >= 4 && t === b.surname)) {
    return true;
  }
  if (b.compoundTokens.length > 1 && b.compoundTokens.some((t) => t.length >= 4 && t === a.surname)) {
    return true;
  }
  // Allow single-character transliteration variants on longer surnames (e.g., y/i/j, v/w, ev/yev)
  if (a.surname.length >= 5 && b.surname.length >= 5) {
    if (boundedEditDistance1(a.surname, b.surname)) return true;
    const normVariant = (s: string) =>
      s.replace(/yev/g, "ev").replace(/ya/g, "ia").replace(/yu/g, "iu").replace(/w/g, "v").replace(/j/g, "y").replace(/kh/g, "h");
    if (normVariant(a.surname) === normVariant(b.surname)) return true;
  }
  return false;
}

function orgAuthorsMatch(parsedRaw: string, candidateRaw: string): boolean {
  const pNorm = normalizeText(parsedRaw);
  const cNorm = normalizeText(candidateRaw);
  if (!pNorm || !cNorm) return false;
  if (pNorm === cNorm) return true;
  if (pNorm.length >= 4 && cNorm.length >= 4 && (pNorm.includes(cNorm) || cNorm.includes(pNorm))) {
    return true;
  }
  const stop = new Set(["of", "the", "and", "for", "on", "in", "to", "a", "an"]);
  const pTokens = pNorm.split(" ").filter((t) => t.length > 0 && !stop.has(t));
  const cTokens = cNorm.split(" ").filter((t) => t.length > 0 && !stop.has(t));
  if (pTokens.length === 0 || cTokens.length === 0) return false;

  // Acronym check (e.g. WHO <-> World Health Organization)
  if (pTokens.length === 1 && cTokens.length >= 2) {
    if (pTokens[0] === cTokens.map((t) => t[0]).join("")) return true;
  }
  if (cTokens.length === 1 && pTokens.length >= 2) {
    if (cTokens[0] === pTokens.map((t) => t[0]).join("")) return true;
  }

  const cSet = new Set(cTokens);
  let overlap = 0;
  for (const t of pTokens) {
    if (cSet.has(t)) overlap++;
  }
  return overlap / Math.min(pTokens.length, cTokens.length) >= 0.6;
}

function authorEntriesMatch(pa: ParsedAuthor, ca: ParsedAuthor): boolean {
  if (surnamesMatch(pa, ca)) return true;
  if (/[\u0400-\u04ff]/.test(ca.raw) || /[\u0400-\u04ff]/.test(pa.raw)) {
    const cTokens = normalizeText(ca.raw).split(" ").filter((t) => t.length >= 4);
    const pTokens = normalizeText(pa.raw).split(" ").filter((t) => t.length >= 4);
    if (cTokens.some((ct) => ct === pa.surname || (pa.surname.length >= 5 && boundedEditDistance1(ct, pa.surname)))) {
      return true;
    }
    if (pTokens.some((pt) => pt === ca.surname || (ca.surname.length >= 5 && boundedEditDistance1(pt, ca.surname)))) {
      return true;
    }
  }
  if (isLikelyOrganizationName(pa.raw) || isLikelyOrganizationName(ca.raw)) {
    return orgAuthorsMatch(pa.raw, ca.raw);
  }
  return false;
}

function initialsCompatible(a: ParsedAuthor, b: ParsedAuthor): boolean {
  if (!a.initial || !b.initial) return true;
  if (isLikelyOrganizationName(a.raw) || isLikelyOrganizationName(b.raw)) return true;
  return a.initial === b.initial;
}

export interface AuthorEvaluation {
  parsedCount: number;
  candidateCount: number;
  matchedCount: number;
  overlapRatio: number;
  firstAuthorMatches: boolean;
  firstAuthorInitialOk: boolean;
  hasAuthorlessCandidate: boolean;
  unmatchedParsed: ParsedAuthor[];
  tolerateMissingTrailing: boolean;
  hasMismatch: boolean;
  note: string | null;
}

export function evaluateAuthors(
  parsedAuthorsRaw: string | null | undefined,
  candidateAuthorsRaw: string[],
  exactIdMatch = false,
  provider?: ProviderCandidate["provider"]
): AuthorEvaluation {
  const parsedInfo = parseAuthorList(parsedAuthorsRaw);
  const candidateInfo = parseAuthorList(candidateAuthorsRaw);
  const parsedCount = parsedInfo.authors.length;
  const candidateCount = candidateInfo.authors.length;

  if (parsedCount === 0) {
    return {
      parsedCount: 0,
      candidateCount,
      matchedCount: 0,
      overlapRatio: 0,
      firstAuthorMatches: false,
      firstAuthorInitialOk: true,
      hasAuthorlessCandidate: false,
      unmatchedParsed: [],
      tolerateMissingTrailing: false,
      hasMismatch: false,
      note: null,
    };
  }

  if (candidateCount === 0) {
    return {
      parsedCount,
      candidateCount: 0,
      matchedCount: 0,
      overlapRatio: 0,
      firstAuthorMatches: false,
      firstAuthorInitialOk: false,
      hasAuthorlessCandidate: true,
      unmatchedParsed: parsedInfo.authors,
      tolerateMissingTrailing: false,
      hasMismatch: true,
      note: "Matched record did not include author metadata.",
    };
  }

  const unmatchedParsed: ParsedAuthor[] = [];
  let matchedCount = 0;
  for (const pa of parsedInfo.authors) {
    const match = candidateInfo.authors.find((ca) => authorEntriesMatch(pa, ca));
    if (match) {
      matchedCount++;
    } else {
      unmatchedParsed.push(pa);
    }
  }

  const firstAuthorMatches = authorEntriesMatch(parsedInfo.authors[0], candidateInfo.authors[0]);
  const firstAuthorInitialOk =
    firstAuthorMatches && initialsCompatible(parsedInfo.authors[0], candidateInfo.authors[0]);

  const tolerateMissingTrailing =
    exactIdMatch &&
    provider === "openlibrary" &&
    candidateCount < parsedCount &&
    firstAuthorMatches &&
    firstAuthorInitialOk;

  const overlapRatio = matchedCount / parsedCount;
  const candidatePreview = candidateAuthorsRaw.slice(0, 4).join(", ");

  let hasMismatch = false;
  let note: string | null = null;
  if (matchedCount === 0) {
    hasMismatch = true;
    note = `Author mismatch: submitted "${parsedAuthorsRaw}" does not overlap matched authors "${candidateAuthorsRaw.slice(0, 3).join(", ")}".`;
  } else if (!firstAuthorMatches) {
    hasMismatch = true;
    note = `First author mismatch: submitted "${parsedInfo.authors[0].raw}" does not match first matched author "${candidateAuthorsRaw[0]}".`;
  } else if (!firstAuthorInitialOk) {
    hasMismatch = true;
    note = `First author mismatch: submitted "${parsedInfo.authors[0].raw}" conflicts with first matched author "${candidateAuthorsRaw[0]}".`;
  } else if (unmatchedParsed.length > 0 && !tolerateMissingTrailing) {
    hasMismatch = true;
    note = `Unverified coauthor(s): ${unmatchedParsed
      .map((a) => a.raw)
      .slice(0, 3)
      .join(", ")} not found in matched authors "${candidatePreview}".`;
  }

  return {
    parsedCount,
    candidateCount,
    matchedCount,
    overlapRatio,
    firstAuthorMatches,
    firstAuthorInitialOk,
    hasAuthorlessCandidate: false,
    unmatchedParsed,
    tolerateMissingTrailing,
    hasMismatch,
    note,
  };
}

function getVenueTokens(venue: string): string[] {
  return normalizeText(venue)
    .split(" ")
    .filter((w) => w.length > 0 && !VENUE_STOPWORDS.has(w));
}

function venueAcronym(venue: string): string {
  return getVenueTokens(venue)
    .map((w) => w[0])
    .join("");
}

export function venuesCompatible(
  parsedVenue: string | null | undefined,
  candidateVenue: string | null | undefined,
  candidatePublisher?: string | null | undefined
): boolean {
  if (!parsedVenue || !candidateVenue) return true;
  const pNorm = normalizeText(parsedVenue);
  const cNorm = normalizeText(candidateVenue);
  const pubNorm = candidatePublisher ? normalizeText(candidatePublisher) : "";
  if (!pNorm || !cNorm) return true;
  if (PREPRINT_VENUES.has(cNorm)) return true;

  if (cNorm.includes(pNorm) || pNorm.includes(cNorm)) return true;
  if (pubNorm && (pubNorm.includes(pNorm) || pNorm.includes(pubNorm))) return true;

  // Handle canonical NeurIPS/NIPS naming equivalence
  if (
    (pNorm.includes("neurips") || pNorm.includes("nips")) &&
    cNorm.includes("neural information processing systems")
  ) {
    return true;
  }

  const pTokens = getVenueTokens(parsedVenue);
  const cTokens = getVenueTokens(candidateVenue);
  if (pTokens.length === 0 || cTokens.length === 0) return true;

  const pSet = new Set(pTokens);
  for (const ct of cTokens) {
    if (pSet.has(ct)) return true;
    if (ct.length >= 4 && pTokens.some((pt) => pt.length >= 3 && (ct.startsWith(pt) || pt.startsWith(ct)))) {
      return true;
    }
  }

  const cAcronym = venueAcronym(candidateVenue);
  const pAcronym = venueAcronym(parsedVenue);
  const pCompact = pTokens.join("");
  const cCompact = cTokens.join("");
  if (cAcronym.length >= 3 && (pCompact === cAcronym || pTokens.includes(cAcronym))) return true;
  if (pAcronym.length >= 3 && (cCompact === pAcronym || cTokens.includes(pAcronym))) return true;

  return false;
}

function computeMismatchConfidence(
  sim: number,
  hasYearMismatch: boolean,
  hasAuthorMismatch: boolean,
  hasAuthorlessCandidate: boolean,
  overlapRatio: number,
  yearDiff: number | null,
  isShortGenericTitle: boolean
): number {
  let score = sim;
  if (hasAuthorMismatch) {
    score *= overlapRatio > 0 ? 0.65 + 0.25 * overlapRatio : 0.45;
  } else if (hasAuthorlessCandidate) {
    score *= 0.6;
  }
  if (hasYearMismatch) {
    score *= yearDiff !== null && yearDiff <= 3 ? 0.85 : 0.72;
  }
  if (isShortGenericTitle && (hasAuthorMismatch || hasYearMismatch || hasAuthorlessCandidate)) {
    score = Math.min(score, 0.85);
  }
  return Math.max(0.1, Math.min(0.92, Math.round(score * 1000) / 1000));
}

export interface MatchClassification {
  status: CitationStatus;
  confidence: number;
  mismatchNotes: string | null;
}

export function classifyMatch(
  parsed: ParsedCitation,
  candidate: ProviderCandidate | null,
  exactIdMatch: boolean,
  hadProviderErrors = false
): MatchClassification {
  if (!candidate) {
    return {
      status: "not_found",
      confidence: 0,
      mismatchNotes: hadProviderErrors
        ? "Temporarily unable to reach one or more verification services — please retry."
        : "Unverified — manual check needed. No confident match found across checked sources.",
    };
  }

  if (candidate.provider === "web") {
    return {
      status: "verified",
      confidence: 0.9,
      mismatchNotes: null,
    };
  }

  if (candidate.provider === "journal_registry") {
    return {
      status: "verified",
      confidence: 0.8,
      mismatchNotes: candidate.journalRegistryIssn
        ? `Journal verified in serial registry (ISSN ${candidate.journalRegistryIssn}) with complete bibliographic details; no online article link was indexed.`
        : "Journal verified in serial registry with complete bibliographic details; no online article link was indexed.",
    };
  }

  const notes: string[] = [];
  const hasParsedTitle = Boolean(parsed.title && parsed.title.trim().length >= 4);
  const isExactBookMatch =
    exactIdMatch && (candidate.sourceType === "book" || parsed.sourceType === "book");
  const sim = hasParsedTitle
    ? compareTitleForCandidate(parsed.title!, candidate.title, isExactBookMatch)
    : exactIdMatch
      ? 1
      : 0;

  const authorEval = evaluateAuthors(
    parsed.authors,
    candidate.authors,
    exactIdMatch,
    candidate.provider
  );
  const hasAuthorStrongMatch =
    authorEval.parsedCount > 0 &&
    !authorEval.hasAuthorlessCandidate &&
    !authorEval.hasMismatch &&
    authorEval.firstAuthorMatches &&
    authorEval.firstAuthorInitialOk;

  // OpenLibrary ISBN records often carry a later printing year (e.g., 2006 vs 2008).
  // Widen year tolerance ONLY for exact OpenLibrary book matches where title + author strongly match.
  const yearTolerance =
    exactIdMatch && candidate.provider === "openlibrary" && sim >= 0.88 && hasAuthorStrongMatch
      ? 2
      : 1;

  const yearDiff =
    parsed.year !== null && candidate.year !== null
      ? Math.abs(parsed.year - candidate.year)
      : null;
  const hasYearMismatch = yearDiff !== null && yearDiff > yearTolerance;
  if (hasYearMismatch) {
    notes.push(`Year mismatch: submitted ${parsed.year}, matched ${candidate.year}.`);
  }

  const hasAuthorMismatch = authorEval.hasMismatch && !authorEval.hasAuthorlessCandidate;
  if (authorEval.note && (exactIdMatch ? hasAuthorMismatch : true)) {
    notes.push(authorEval.note);
  }

  if (exactIdMatch && hasParsedTitle && sim < 0.72) {
    notes.unshift(
      `Title mismatch on exact identifier: submitted "${parsed.title}", matched "${candidate.title}" (${Math.round(sim * 100)}% similarity).`
    );
  }

  if (candidate.retracted) {
    const isWithdrawn = candidate.warnings?.some((w) => w.code === "withdrawn");
    notes.unshift(
      isWithdrawn
        ? "Withdrawal notice detected in provider metadata."
        : "Retraction notice detected in provider metadata."
    );
    return {
      status: "retracted",
      confidence: Math.max(sim, exactIdMatch ? 0.99 : sim),
      mismatchNotes: notes.join(" "),
    };
  }

  if (exactIdMatch) {
    if (notes.length > 0) {
      return {
        status: "mismatch",
        confidence:
          hasYearMismatch || hasAuthorMismatch
            ? computeMismatchConfidence(
                sim,
                hasYearMismatch,
                hasAuthorMismatch,
                false,
                authorEval.overlapRatio,
                yearDiff,
                false
              )
            : Math.max(0.5, Math.min(0.85, sim)),
        mismatchNotes: notes.join(" "),
      };
    }
    return {
      status: "verified",
      confidence: hasParsedTitle ? Math.max(sim, 0.95) : 0.99,
      mismatchNotes: null,
    };
  }

  const meaningfulTokenCount = hasParsedTitle ? getMeaningfulTitleTokens(parsed.title!).size : 0;
  const isShortGenericTitle = meaningfulTokenCount <= 2;
  const venueConflict = !venuesCompatible(parsed.venue, candidate.venue, candidate.publisher);

  if (sim >= 0.75) {
    // Guard against false-positive verified/overconfident mismatches on 1–2 word generic titles
    if (isShortGenericTitle) {
      if (
        authorEval.hasAuthorlessCandidate ||
        hasAuthorMismatch ||
        (authorEval.parsedCount > 0 && !authorEval.firstAuthorMatches) ||
        (authorEval.parsedCount === 0 && !exactIdMatch)
      ) {
        return {
          status: "not_found",
          confidence: 0,
          mismatchNotes:
            "Unverified — manual check needed. Short or generic title did not match author metadata.",
        };
      }
      if (venueConflict && parsed.venue && candidate.venue) {
        notes.push(`Venue mismatch: submitted "${parsed.venue}", matched "${candidate.venue}".`);
      }
      if (sim >= 0.88 && (yearDiff === null || yearDiff === 0) && hasAuthorStrongMatch && !venueConflict) {
        return {
          status: "verified",
          confidence: sim,
          mismatchNotes: null,
        };
      }
      if (hasAuthorStrongMatch && (yearDiff === null || yearDiff <= 3 || sim >= 0.88)) {
        if (sim < 0.88) {
          notes.unshift(`Partial title match (${Math.round(sim * 100)}% similarity) — verify manually.`);
        } else if (notes.length === 0 && yearDiff !== null && yearDiff > 0) {
          notes.push(`Year mismatch: submitted ${parsed.year}, matched ${candidate.year}.`);
        }
        return {
          status: "mismatch",
          confidence: computeMismatchConfidence(
            sim,
            hasYearMismatch || (yearDiff !== null && yearDiff > 0),
            false,
            false,
            authorEval.overlapRatio,
            yearDiff,
            true
          ),
          mismatchNotes: notes.join(" "),
        };
      }
      return {
        status: "not_found",
        confidence: 0,
        mismatchNotes:
          "Unverified — manual check needed. Closest candidate did not meet confidence threshold.",
      };
    }

    // Authorless candidate guard on non-exact-ID matches (never return verified)
    if (authorEval.hasAuthorlessCandidate) {
      if (meaningfulTokenCount >= 4 && !hasYearMismatch && !venueConflict && sim >= 0.88) {
        return {
          status: "mismatch",
          confidence: computeMismatchConfidence(
            sim,
            false,
            false,
            true,
            0,
            yearDiff,
            false
          ),
          mismatchNotes: notes.join(" "),
        };
      }
      return {
        status: "not_found",
        confidence: 0,
        mismatchNotes:
          "Unverified — manual check needed. Closest candidate did not include author metadata.",
      };
    }

    if (sim >= 0.88) {
      if (hasYearMismatch || hasAuthorMismatch) {
        // Require author overlap OR high-specificity title (>= 4 meaningful tokens) to emit non-ID mismatch
        if (authorEval.matchedCount === 0 && meaningfulTokenCount < 4) {
          return {
            status: "not_found",
            confidence: 0,
            mismatchNotes:
              "Unverified — manual check needed. Closest candidate did not match author metadata.",
          };
        }
        return {
          status: "mismatch",
          confidence: computeMismatchConfidence(
            sim,
            hasYearMismatch,
            hasAuthorMismatch,
            false,
            authorEval.overlapRatio,
            yearDiff,
            false
          ),
          mismatchNotes: notes.join(" "),
        };
      }
      return {
        status: "verified",
        confidence: sim,
        mismatchNotes: null,
      };
    }

    // 0.75 <= sim < 0.88
    if (authorEval.matchedCount === 0 && meaningfulTokenCount < 4) {
      return {
        status: "not_found",
        confidence: 0,
        mismatchNotes: hadProviderErrors
          ? "Temporarily unable to reach one or more verification services — please retry."
          : "Unverified — manual check needed. Closest candidate did not meet confidence threshold.",
      };
    }
    notes.unshift(`Partial title match (${Math.round(sim * 100)}% similarity) — verify manually.`);
    return {
      status: "mismatch",
      confidence:
        hasYearMismatch || hasAuthorMismatch
          ? computeMismatchConfidence(
              sim,
              hasYearMismatch,
              hasAuthorMismatch,
              false,
              authorEval.overlapRatio,
              yearDiff,
              false
            )
          : sim,
      mismatchNotes: notes.join(" "),
    };
  }

  return {
    status: "not_found",
    confidence: 0,
    mismatchNotes: hadProviderErrors
      ? "Temporarily unable to reach one or more verification services — please retry."
      : "Unverified — manual check needed. Closest candidate did not meet confidence threshold.",
  };
}
