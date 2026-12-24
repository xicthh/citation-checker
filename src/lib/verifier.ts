import {
  ALL_PROVIDERS,
  type CitationResult,
  type CitationWarning,
  type ParsedCitation,
  type ProviderCandidate,
  type ProviderName,
  type VerifyOptions,
} from "../types";
import {
  classifyMatch,
  compareTitleForCandidate,
  evaluateAuthors,
  getMeaningfulTitleTokens,
  isNoticeCandidate,
  isNoticeQuery,
  normalizeText,
  titleSimilarity,
  venuesCompatible,
} from "./matcher";
import { checkCitationFormatting, formatCitationSuggestion } from "./styleChecker";
import { lookupArxivById, searchArxiv } from "./providers/arxiv";
import {
  DEFAULT_SUBREQUEST_BUDGET,
  ProviderFetchError,
  SubrequestBudget,
} from "./providers/common";
import {
  checkJournalExistsInCrossref,
  lookupCrossrefByDoi,
  lookupDoiViaContentNegotiation,
  searchCrossref,
  searchCrossrefStructured,
} from "./providers/crossref";
import { searchDoaj } from "./providers/doaj";
import { searchOpenAire } from "./providers/openaire";
import { lookupOpenAlexByDoi, searchOpenAlex } from "./providers/openalex";
import { lookupOpenLibraryByIsbn } from "./providers/openlibrary";
import { lookupPubMedById, searchPubMed } from "./providers/pubmed";
import { verifyWebUrl } from "./providers/webUrl";

const POSITIVE_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const NEGATIVE_CACHE_TTL_SECONDS = 60 * 60; // 1 hour
const DEFAULT_CONCURRENCY = 2;
const OUTDATED_THRESHOLD_YEARS = 10;
const DEFAULT_SEARCH_ORDER_KEYLESS: readonly ProviderName[] = [
  "crossref",
  "doaj",
  "openaire",
  "arxiv",
  "pubmed",
  "openalex",
];
const DEFAULT_SEARCH_ORDER_WITH_KEY: readonly ProviderName[] = [
  "openalex",
  "crossref",
  "doaj",
  "openaire",
  "arxiv",
  "pubmed",
];

// Conservative watchlist of known questionable / vanity venues for neutral "verify standing" hints
const SUSPICIOUS_VENUE_PATTERNS: RegExp[] = [
  /\bomics\s+international\b/i,
  /\binternational\s+journal\s+of\s+advanced\s+research\b/i,
  /\binternational\s+journal\s+of\s+engineering\s+research\s+and\s+applications\b/i,
  /\binternational\s+journal\s+of\s+scientific\s+&\s+engineering\s+research\b/i,
  /\bjournal\s+of\s+scientific\s+research\s+and\s+reports\b/i,
  /\bworld\s+academy\s+of\s+science,\s+engineering\s+and\s+technology\b/i,
];

interface BatchState {
  budget: SubrequestBudget;
  trippedProviders: Set<ProviderName>;
  trippedSearchProviders: Set<ProviderName>;
  consecutive429s: Map<ProviderName, number>;
  consecutiveServerErrors: Map<ProviderName, number>;
  totalCitations: number;
  remainingCitations: () => number;
}

interface CandidateEvaluation {
  score: number;
  titleSim: number;
  yearMatches: boolean;
  authorMatches: boolean;
  authorMismatch: boolean;
  venueIsPostedContentWithoutVenue: boolean;
  candidateYear: number;
  citationCount: number;
}

function buildCacheKey(parsed: ParsedCitation, enabled: Set<ProviderName>): string {
  const scope = ALL_PROVIDERS.filter((p) => enabled.has(p)).join(",");
  if (parsed.doi) return `v3:doi:${parsed.doi}|${scope}`;
  if (parsed.arxivId) return `v3:arxiv:${parsed.arxivId}|${scope}`;
  if (parsed.pmid) return `v3:pmid:${parsed.pmid}|${scope}`;
  if (parsed.isbn) return `v3:isbn:${parsed.isbn}|${scope}`;
  if (parsed.sourceType === "web" && parsed.url) {
    return `v3:url:${parsed.url}|${scope}`;
  }
  const titlePart = normalizeText(parsed.title || parsed.rawText).slice(0, 120);
  const authorPart = normalizeText(parsed.authors || "").slice(0, 40);
  const yearPart = parsed.year ? String(parsed.year) : "";
  return `v3:q:${titlePart}|a:${authorPart}|y:${yearPart}|${scope}`;
}

function hasMeaningfulTitle(parsed: ParsedCitation): boolean {
  if (!parsed.title) return false;
  const trimmed = parsed.title.trim();
  if (trimmed.length < 4) return false;
  if (parsed.isbn && normalizeText(trimmed) === normalizeText(parsed.isbn)) return false;

  const stripped = trimmed
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bdoi:\s*\S+/gi, " ")
    .replace(/\b10\.\d{4,9}\/\S+/gi, " ")
    .replace(/\barxiv:\s*\S+/gi, " ")
    .replace(/\bpmid:\s*\S+/gi, " ")
    .replace(/\bisbn(?:-1[03])?:?\s*[0-9Xx -]+/gi, " ")
    .replace(/[\s.,;:()[\]{}"'“”‘’/-]+/g, " ")
    .trim();

  if (stripped.length < 3) return false;
  return /\p{L}.*\p{L}/u.test(stripped);
}

function normalizePages(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[–—]/g, "-").replace(/\s+/g, "").toLowerCase();
  return cleaned || null;
}

function extractBibCuesFromRawText(parsed: ParsedCitation): {
  volume: string | null;
  pages: string | null;
} {
  let volume = parsed.volume;
  let pages = parsed.pages;
  if (!volume) {
    const volMatch =
      parsed.rawText.match(/\bvol(?:ume)?\.?\s*(\d{1,5})\b/i) ??
      parsed.rawText.match(
        /,\s*(\d{1,5})\s*(?:\(\s*[\w-]+\s*\))?\s*,\s*(?:e?\d+(?:\s*[-–]\s*\d+)?)/
      );
    if (volMatch) volume = volMatch[1];
  }
  if (!pages) {
    const pageMatch =
      parsed.rawText.match(/\bpp?\.?\s*(e?\d+(?:\s*[-–]\s*\d+)?)\b/i) ??
      parsed.rawText.match(/[,:]\s*(\d{1,6}\s*[-–]\s*\d{1,6})\b/);
    if (pageMatch) pages = pageMatch[1].replace(/[–—]/g, "-").replace(/\s+/g, "");
  }
  return { volume, pages };
}

function scoreCandidate(parsed: ParsedCitation, candidate: ProviderCandidate): CandidateEvaluation {
  const isBook = candidate.sourceType === "book" || parsed.sourceType === "book";
  const titleSim = parsed.title
    ? compareTitleForCandidate(parsed.title, candidate.title, isBook)
    : 0;
  let score = titleSim * 100;

  // Author contribution
  const authorEval = evaluateAuthors(parsed.authors, candidate.authors, false, candidate.provider);
  let authorMatches = false;
  let authorMismatch = false;
  if (authorEval.parsedCount > 0) {
    if (authorEval.hasAuthorlessCandidate) {
      score -= 20;
      authorMismatch = true;
    } else if (
      authorEval.firstAuthorMatches &&
      authorEval.firstAuthorInitialOk &&
      authorEval.unmatchedParsed.length === 0
    ) {
      score += 45;
      authorMatches = true;
    } else if (
      authorEval.firstAuthorMatches &&
      authorEval.firstAuthorInitialOk &&
      authorEval.matchedCount > 0
    ) {
      score += 28;
      authorMismatch = true;
    } else if (authorEval.matchedCount > 0) {
      score += 12 + 12 * authorEval.overlapRatio;
      authorMismatch = true;
    } else {
      score -= 30;
      authorMismatch = true;
    }
  }

  // Year contribution
  let yearMatches = parsed.year === null;
  if (parsed.year !== null && candidate.year !== null) {
    const diff = Math.abs(parsed.year - candidate.year);
    if (diff === 0) {
      score += 30;
      yearMatches = true;
    } else if (diff === 1) {
      score += 18;
      yearMatches = true;
    } else if (diff === 2) {
      score -= 5;
    } else {
      score -= 25;
    }
  }

  // Volume / pages / venue cues (falling back lightly to parsed.rawText when plain-text parser left them null)
  const cues = extractBibCuesFromRawText(parsed);
  if (cues.volume && candidate.volume) {
    if (cues.volume.trim() === candidate.volume.trim()) score += 15;
    else score -= 6;
  }
  const parsedPages = normalizePages(cues.pages);
  const candidatePages = normalizePages(candidate.pages);
  if (parsedPages && candidatePages) {
    const pStart = parsedPages.split("-")[0];
    const cStart = candidatePages.split("-")[0];
    if (parsedPages === candidatePages || (pStart && pStart === cStart)) score += 15;
    else score -= 6;
  }
  if (parsed.venue && candidate.venue) {
    const cVenueLower = candidate.venue.trim().toLowerCase();
    if (cVenueLower !== "arxiv") {
      if (venuesCompatible(parsed.venue, candidate.venue, candidate.publisher)) score += 10;
      else score -= 8;
    }
  }

  // Penalize retraction/erratum/corrigendum notices unless the submitted citation is itself a notice
  const candidateIsNotice = isNoticeCandidate(candidate);
  if (candidateIsNotice && !isNoticeQuery(parsed.title)) {
    score -= 60;
  }

  // Prefer peer-reviewed venue-bearing records over venue-less posted-content / version mirrors
  const venueIsPostedContentWithoutVenue = Boolean(
    candidate.isPostedContent && (!candidate.venue || candidate.isVersionOf)
  );
  if (venueIsPostedContentWithoutVenue) {
    score -= parsed.venue ? 28 : 18;
  } else if (
    !candidateIsNotice &&
    (candidate.sourceType === "journal" || candidate.sourceType === "conference") &&
    candidate.venue &&
    candidate.venue.trim().toLowerCase() !== "arxiv"
  ) {
    score += 8;
  }

  return {
    score,
    titleSim,
    yearMatches,
    authorMatches,
    authorMismatch,
    venueIsPostedContentWithoutVenue,
    candidateYear: candidate.year ?? Number.MAX_SAFE_INTEGER,
    citationCount: candidate.citationCount ?? 0,
  };
}

function isBetterEvaluation(next: CandidateEvaluation, current: CandidateEvaluation): boolean {
  if (Math.abs(next.score - current.score) > 2) {
    return next.score > current.score;
  }
  // Tie-break: prefer earlier original publication year, then higher citation count, then raw score
  if (next.candidateYear !== current.candidateYear) {
    return next.candidateYear < current.candidateYear;
  }
  if (next.citationCount !== current.citationCount) {
    return next.citationCount > current.citationCount;
  }
  return next.score > current.score;
}

function pickBestCandidate(
  parsed: ParsedCitation,
  candidates: ProviderCandidate[]
): { candidate: ProviderCandidate; eval: CandidateEvaluation } | null {
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestEval = scoreCandidate(parsed, best);
  for (let i = 1; i < candidates.length; i++) {
    const evalResult = scoreCandidate(parsed, candidates[i]);
    if (isBetterEvaluation(evalResult, bestEval)) {
      best = candidates[i];
      bestEval = evalResult;
    }
  }
  return { candidate: best, eval: bestEval };
}

function canEarlyExit(parsed: ParsedCitation, evalResult: CandidateEvaluation): boolean {
  if (evalResult.titleSim < 0.88) return false;
  if (parsed.year !== null && !evalResult.yearMatches) return false;
  if (parsed.authors && (evalResult.authorMismatch || !evalResult.authorMatches)) return false;
  if (evalResult.venueIsPostedContentWithoutVenue && parsed.venue) return false;
  return true;
}

function mergeCandidates(
  primary: ProviderCandidate,
  secondary: ProviderCandidate
): ProviderCandidate {
  const warningsMap = new Map<string, CitationWarning>();
  for (const w of [...(primary.warnings ?? []), ...(secondary.warnings ?? [])]) {
    warningsMap.set(`${w.code}:${w.message}`, w);
  }
  return {
    ...primary,
    sourceType: primary.sourceType !== "other" ? primary.sourceType : secondary.sourceType,
    volume: primary.volume || secondary.volume,
    issue: primary.issue || secondary.issue,
    pages: primary.pages || secondary.pages,
    publisher: primary.publisher || secondary.publisher,
    edition: primary.edition || secondary.edition,
    isbn: primary.isbn || secondary.isbn,
    doi: primary.doi || secondary.doi,
    pmid: primary.pmid || secondary.pmid,
    venue:
      primary.venue && primary.venue.toLowerCase() !== "arxiv"
        ? primary.venue
        : secondary.venue || primary.venue,
    url: primary.doi ? `https://doi.org/${primary.doi}` : primary.url || secondary.url,
    retracted: primary.retracted || secondary.retracted,
    warnings: [...warningsMap.values()],
  };
}

function collectIntegrityWarnings(
  candidate: ProviderCandidate | null,
  parsed: ParsedCitation,
  providerErrors: string[]
): CitationWarning[] {
  const warnings: CitationWarning[] = [];
  const seen = new Set<string>();
  const push = (w: CitationWarning) => {
    const key = `${w.code}:${w.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      warnings.push(w);
    }
  };

  if (candidate?.warnings) {
    for (const w of candidate.warnings) push(w);
  }

  const year = candidate?.year ?? parsed.year;
  const currentYear = new Date().getUTCFullYear();
  if (year && currentYear - year > OUTDATED_THRESHOLD_YEARS) {
    push({
      code: "outdated",
      message: `Published in ${year} (${currentYear - year} years ago) — check if newer evidence is expected.`,
      severity: "info",
    });
  }

  const venue = candidate?.venue || parsed.venue || "";
  if (venue && SUSPICIOUS_VENUE_PATTERNS.some((re) => re.test(venue))) {
    push({
      code: "suspicious_venue",
      message: `Venue "${venue}" appears on a cautionary list — verify peer-review standing independently.`,
      severity: "warn",
    });
  }

  if (providerErrors.length > 0 && !candidate) {
    push({
      code: "provider_error",
      message: `Could not complete lookup against: ${[...new Set(providerErrors)].join(", ")}.`,
      severity: "warn",
    });
  }

  return warnings;
}

function isCompleteLinklessJournal(parsed: ParsedCitation): boolean {
  if (parsed.sourceType !== "journal") return false;
  if (parsed.doi || parsed.url || parsed.arxivId || parsed.pmid || parsed.isbn) return false;
  if (!parsed.authors?.trim()) return false;
  if (parsed.year === null) return false;
  if (!hasMeaningfulTitle(parsed) || getMeaningfulTitleTokens(parsed.title!).size < 3) return false;
  if (!parsed.venue?.trim()) return false;
  if (SUSPICIOUS_VENUE_PATTERNS.some((re) => re.test(parsed.venue!))) return false;
  const cues = extractBibCuesFromRawText(parsed);
  return Boolean(cues.volume || cues.pages || parsed.issue);
}

function createBatchState(budget: SubrequestBudget, totalCitations: number, remainingFn?: () => number): BatchState {
  return {
    budget,
    trippedProviders: new Set<ProviderName>(),
    trippedSearchProviders: new Set<ProviderName>(),
    consecutive429s: new Map<ProviderName, number>(),
    consecutiveServerErrors: new Map<ProviderName, number>(),
    totalCitations,
    remainingCitations: remainingFn ?? (() => 0),
  };
}

async function resolveWithProviders(
  parsed: ParsedCitation,
  enabled: Set<ProviderName>,
  searchOrder: readonly ProviderName[],
  fetchFn: typeof fetch,
  options: {
    contactEmail?: string;
    openAlexApiKey?: string;
    explicitProviders: boolean;
    state: BatchState;
  }
): Promise<{
  provider: ProviderName | null;
  candidate: ProviderCandidate | null;
  exactIdMatch: boolean;
  providerErrors: string[];
  doiLookupIncomplete?: boolean;
  webErrorReason?: string;
}> {
  const { state, contactEmail, openAlexApiKey, explicitProviders } = options;
  const providerErrors: string[] = [];
  let hadCleanResponse = false;
  let doiLookupIncomplete = false;

  const baseCallOpts = {
    contactEmail,
    budget: state.budget,
    skipRetryOn429: true,
  };
  const crossrefDoiOpts = {
    contactEmail,
    budget: state.budget,
    skipRetryOn429: false,
    retries: 1,
  };
  const openAlexOpts = {
    ...baseCallOpts,
    apiKey: openAlexApiKey,
  };

  const canQueryProvider = (name: ProviderName, count = 1, reserve = 0): boolean =>
    enabled.has(name) &&
    !state.trippedProviders.has(name) &&
    state.budget.canSpend(count, reserve);

  const canSearchProvider = (name: ProviderName, count = 1, reserve = 0): boolean =>
    canQueryProvider(name, count, reserve) && !state.trippedSearchProviders.has(name);

  const safeCall = async <T>(
    label: ProviderName,
    fn: () => Promise<T>,
    opts: { isOptional?: boolean; isSearch?: boolean; tripOnFirst429?: boolean } = {}
  ): Promise<T | null> => {
    const { isOptional = false, isSearch = false, tripOnFirst429 = false } = opts;
    try {
      const result = await fn();
      state.consecutiveServerErrors.set(label, 0);
      state.consecutive429s.set(label, 0);
      if (!isOptional) hadCleanResponse = true;
      return result;
    } catch (error) {
      if (error instanceof ProviderFetchError) {
        if (error.code === "budget_exhausted") {
          if (!isOptional && !hadCleanResponse) {
            providerErrors.push(label);
          }
          return null;
        }
        if (error.status === 429) {
          if (isSearch) {
            // Search rate limits (e.g. OpenAlex daily_budget on keyless search) must NOT block exact-ID lookups
            state.trippedSearchProviders.add(label);
          } else {
            const count429 = (state.consecutive429s.get(label) ?? 0) + 1;
            state.consecutive429s.set(label, count429);
            if (tripOnFirst429 || label !== "crossref" || count429 >= 2) {
              state.trippedProviders.add(label);
            }
          }
        } else if (error.status >= 500) {
          const count = (state.consecutiveServerErrors.get(label) ?? 0) + 1;
          state.consecutiveServerErrors.set(label, count);
          if (count >= 2) {
            state.trippedProviders.add(label);
          }
        }
      }
      if (!isOptional) {
        providerErrors.push(label);
      }
      console.error(
        JSON.stringify({
          message: "provider lookup failed",
          provider: label,
          error: error instanceof Error ? error.message : String(error),
        })
      );
      return null;
    }
  };

  const enrichRetractionViaOpenAlex = async (
    primary: ProviderCandidate
  ): Promise<ProviderCandidate> => {
    const reserve = state.remainingCitations();
    if (
      !primary.doi ||
      primary.provider === "openalex" ||
      !canQueryProvider("openalex", 1, state.totalCitations >= 4 ? reserve : 0)
    ) {
      return primary;
    }
    const extra = await safeCall(
      "openalex",
      () => lookupOpenAlexByDoi(primary.doi!, fetchFn, openAlexOpts),
      { isOptional: true }
    );
    return extra ? mergeCandidates(primary, extra) : primary;
  };

  const enrichMissingFields = async (
    primary: ProviderCandidate
  ): Promise<ProviderCandidate> => {
    const missingLink = !primary.doi && !primary.url;
    const missingBiblio =
      primary.sourceType === "journal" && (!primary.volume || !primary.pages);
    if (!missingLink && !missingBiblio) return primary;

    const reserve = state.totalCitations >= 4 ? state.remainingCitations() : 0;
    if (primary.doi && primary.provider !== "openalex" && canQueryProvider("openalex", 1, reserve)) {
      const extra = await safeCall(
        "openalex",
        () => lookupOpenAlexByDoi(primary.doi!, fetchFn, openAlexOpts),
        { isOptional: true }
      );
      if (extra) return mergeCandidates(primary, extra);
    }

    if (missingLink && primary.title && primary.provider !== "crossref" && canSearchProvider("crossref", 1, reserve)) {
      const candidates = await safeCall(
        "crossref",
        () => searchCrossrefStructured(primary.title, primary.authors[0] ?? parsed.authors, fetchFn, baseCallOpts),
        { isOptional: true, isSearch: true }
      );
      if (candidates && candidates.length > 0) {
        const picked = pickBestCandidate(parsed, candidates);
        if (picked && picked.eval.titleSim >= 0.85 && picked.eval.yearMatches) {
          return mergeCandidates(primary, picked.candidate);
        }
      }
    }

    if (missingLink && primary.title && primary.provider !== "doaj" && canSearchProvider("doaj", 1, reserve)) {
      const candidates = await safeCall(
        "doaj",
        () => searchDoaj(primary.title, fetchFn, baseCallOpts),
        { isOptional: true, isSearch: true }
      );
      if (candidates && candidates.length > 0) {
        const picked = pickBestCandidate(parsed, candidates);
        if (picked && picked.eval.titleSim >= 0.85 && picked.eval.yearMatches) {
          return mergeCandidates(primary, picked.candidate);
        }
      }
    }

    return primary;
  };

  // 0. Direct webpage URL verification (stops webpages from burning scholarly API quotas)
  const hasAcademicId = Boolean(parsed.doi || parsed.arxivId || parsed.pmid || parsed.isbn);
  if (parsed.sourceType === "web" && parsed.url && !hasAcademicId && enabled.has("web")) {
    const webRes = await verifyWebUrl(parsed.url, parsed, fetchFn, {
      contactEmail,
      budget: state.budget,
    }).catch((err) => {
      if (err instanceof ProviderFetchError) {
        providerErrors.push("web");
      }
      return { accessible: false, candidate: null, discoveredDoi: null, errorReason: "Could not reach URL." };
    });

    if (webRes.discoveredDoi && canQueryProvider("crossref")) {
      const doiHit = await safeCall(
        "crossref",
        () => lookupCrossrefByDoi(webRes.discoveredDoi!, fetchFn, crossrefDoiOpts),
        { isOptional: true }
      );
      if (doiHit) {
        const enriched = await enrichRetractionViaOpenAlex(doiHit);
        return { provider: "crossref", candidate: enriched, exactIdMatch: true, providerErrors };
      }
    }

    if (webRes.accessible && webRes.candidate) {
      return { provider: "web", candidate: webRes.candidate, exactIdMatch: false, providerErrors };
    }

    return {
      provider: null,
      candidate: null,
      exactIdMatch: false,
      providerErrors,
      webErrorReason: webRes.errorReason || "Submitted URL could not be accessed.",
    };
  }

  // 1. Exact identifier routing (4-tier DOI cascade prevents silent skips and false unverified results)
  if (parsed.doi) {
    let doiTriedAny = false;
    if (canQueryProvider("crossref")) {
      doiTriedAny = true;
      const hit = await safeCall(
        "crossref",
        () => lookupCrossrefByDoi(parsed.doi!, fetchFn, crossrefDoiOpts)
      );
      if (hit) {
        const enriched = await enrichRetractionViaOpenAlex(hit);
        return { provider: "crossref", candidate: enriched, exactIdMatch: true, providerErrors };
      }
    } else if (enabled.has("crossref")) {
      doiLookupIncomplete = true;
      if (!providerErrors.includes("crossref")) providerErrors.push("crossref");
    }

    if (canQueryProvider("openalex")) {
      doiTriedAny = true;
      const hit = await safeCall("openalex", () =>
        lookupOpenAlexByDoi(parsed.doi!, fetchFn, openAlexOpts)
      );
      if (hit) {
        return { provider: "openalex", candidate: hit, exactIdMatch: true, providerErrors };
      }
    } else if (enabled.has("openalex")) {
      doiLookupIncomplete = true;
      if (!providerErrors.includes("openalex")) providerErrors.push("openalex");
    }

    // Tier 3: doi.org CSL-JSON content negotiation (works even when Crossref/OpenAlex APIs are rate-limited)
    if (enabled.has("crossref") && state.budget.canSpend(1)) {
      doiTriedAny = true;
      const hit = await safeCall(
        "crossref",
        () => lookupDoiViaContentNegotiation(parsed.doi!, fetchFn, baseCallOpts),
        { isOptional: true }
      );
      if (hit) {
        return { provider: "crossref", candidate: hit, exactIdMatch: true, providerErrors };
      }
    } else if (enabled.has("crossref")) {
      doiLookupIncomplete = true;
    }

    if (!doiTriedAny) {
      doiLookupIncomplete = true;
    }
  }

  if (parsed.arxivId && canQueryProvider("arxiv")) {
    const hit = await safeCall("arxiv", () =>
      lookupArxivById(parsed.arxivId!, fetchFn, baseCallOpts)
    );
    if (hit) {
      const enriched = await enrichRetractionViaOpenAlex(hit);
      return { provider: "arxiv", candidate: enriched, exactIdMatch: true, providerErrors };
    }
  }

  if (parsed.pmid && canQueryProvider("pubmed")) {
    const hit = await safeCall("pubmed", () =>
      lookupPubMedById(parsed.pmid!, fetchFn, baseCallOpts)
    );
    if (hit) {
      const enriched = await enrichRetractionViaOpenAlex(hit);
      return { provider: "pubmed", candidate: enriched, exactIdMatch: true, providerErrors };
    }
  }

  if (parsed.isbn && canQueryProvider("openlibrary")) {
    const hit = await safeCall("openlibrary", () =>
      lookupOpenLibraryByIsbn(parsed.isbn!, fetchFn, baseCallOpts)
    );
    if (hit) {
      return { provider: "openlibrary", candidate: hit, exactIdMatch: true, providerErrors };
    }
  }

  // Stop immediately on unmatched/invalid exact IDs with no meaningful title (prevents rawText fallback waste)
  const hasExactId = Boolean(parsed.doi || parsed.arxivId || parsed.pmid || parsed.isbn);
  if (hasExactId && !hasMeaningfulTitle(parsed)) {
    return {
      provider: null,
      candidate: null,
      exactIdMatch: false,
      providerErrors,
      doiLookupIncomplete,
    };
  }

  // 2. Title/bibliographic fallback chain
  const query = (parsed.title || parsed.rawText).trim();
  if (!query || query.length < 4) {
    return {
      provider: null,
      candidate: null,
      exactIdMatch: false,
      providerErrors,
      doiLookupIncomplete,
    };
  }

  const reserve = state.totalCitations >= 4 ? state.remainingCitations() : 0;
  const perCitationCap =
    state.totalCitations >= 4
      ? Math.max(2, Math.floor((state.budget.max - 2) / state.totalCitations))
      : state.budget.max;
  let usedForCitation = 0;

  interface RankedHit {
    provider: ProviderName;
    candidate: ProviderCandidate;
    eval: CandidateEvaluation;
  }

  let bestOverall: RankedHit | null = null;

  const evaluateProviderCandidates = (
    provider: ProviderName,
    candidates: ProviderCandidate[] | null
  ): RankedHit | null => {
    if (!candidates || candidates.length === 0) return null;
    const picked = pickBestCandidate(parsed, candidates);
    if (!picked) return null;
    return { provider, candidate: picked.candidate, eval: picked.eval };
  };

  const mergeBest = (current: RankedHit | null, next: RankedHit | null): RankedHit | null => {
    if (!next) return current;
    if (!current || isBetterEvaluation(next.eval, current.eval)) return next;
    return current;
  };

  for (const name of searchOrder) {
    if (!canSearchProvider(name)) continue;

    if (name === "openalex") {
      const capAllow =
        explicitProviders || Boolean(openAlexApiKey?.trim()) || usedForCitation + 1 <= perCitationCap;
      if (!capAllow || !state.budget.canSpend(1, explicitProviders ? 0 : reserve)) continue;
      usedForCitation += 1;
      const candidates = await safeCall(
        "openalex",
        () => searchOpenAlex(query, fetchFn, openAlexOpts),
        { isSearch: true }
      );
      const hit = evaluateProviderCandidates("openalex", candidates);
      bestOverall = mergeBest(bestOverall, hit);
      if (hit && canEarlyExit(parsed, hit.eval)) {
        const enriched = await enrichMissingFields(hit.candidate);
        return {
          provider: hit.provider,
          candidate: enriched,
          exactIdMatch: false,
          providerErrors,
          doiLookupIncomplete,
        };
      }
      continue;
    }

    if (name === "crossref") {
      if (!state.budget.canSpend(1, explicitProviders ? 0 : reserve)) continue;
      usedForCitation += 1;
      const bibQuery = [query, parsed.authors, parsed.year].filter(Boolean).join(" ");
      const candidates = await safeCall(
        "crossref",
        () => searchCrossref(bibQuery, fetchFn, baseCallOpts),
        { isSearch: true }
      );
      const hit = evaluateProviderCandidates("crossref", candidates);
      bestOverall = mergeBest(bestOverall, hit);
      if (hit && canEarlyExit(parsed, hit.eval)) {
        const enriched = await enrichRetractionViaOpenAlex(hit.candidate);
        return {
          provider: hit.provider,
          candidate: enriched,
          exactIdMatch: false,
          providerErrors,
          doiLookupIncomplete,
        };
      }
      continue;
    }

    if (name === "doaj") {
      if (!parsed.title || !state.budget.canSpend(1, explicitProviders ? 0 : reserve)) continue;
      if (state.totalCitations >= 4 && !explicitProviders && usedForCitation + 1 > perCitationCap) {
        continue;
      }
      usedForCitation += 1;
      const candidates = await safeCall(
        "doaj",
        () => searchDoaj(parsed.title!, fetchFn, baseCallOpts),
        { isSearch: true, isOptional: true }
      );
      const hit = evaluateProviderCandidates("doaj", candidates);
      bestOverall = mergeBest(bestOverall, hit);
      if (hit && canEarlyExit(parsed, hit.eval)) {
        const enriched = await enrichMissingFields(hit.candidate);
        return {
          provider: hit.provider,
          candidate: enriched,
          exactIdMatch: false,
          providerErrors,
          doiLookupIncomplete,
        };
      }
      continue;
    }

    if (name === "openaire") {
      if (!parsed.title || !state.budget.canSpend(1, explicitProviders ? 0 : reserve)) continue;
      if (state.totalCitations >= 4 && !explicitProviders && usedForCitation + 1 > perCitationCap) {
        continue;
      }
      usedForCitation += 1;
      const candidates = await safeCall(
        "openaire",
        () => searchOpenAire(parsed.title!, fetchFn, baseCallOpts),
        { isSearch: true, isOptional: true }
      );
      const hit = evaluateProviderCandidates("openaire", candidates);
      bestOverall = mergeBest(bestOverall, hit);
      if (hit && canEarlyExit(parsed, hit.eval)) {
        const enriched = await enrichMissingFields(hit.candidate);
        return {
          provider: hit.provider,
          candidate: enriched,
          exactIdMatch: false,
          providerErrors,
          doiLookupIncomplete,
        };
      }
      continue;
    }

    if (name === "arxiv") {
      if (!parsed.title || !state.budget.canSpend(1, explicitProviders ? 0 : reserve)) continue;
      const remainingCap = Math.max(1, perCitationCap - usedForCitation);
      const bestSawTitleMismatch = Boolean(
        bestOverall &&
          bestOverall.eval.titleSim >= 0.88 &&
          !bestOverall.eval.authorMatches &&
          (bestOverall.eval.venueIsPostedContentWithoutVenue || !bestOverall.eval.yearMatches)
      );
      const hasSpecificTitle = getMeaningfulTitleTokens(parsed.title!).size >= 3;
      const allowKeywordFallback =
        hasSpecificTitle &&
        remainingCap >= 2 &&
        state.budget.canSpend(2, explicitProviders ? 0 : reserve) &&
        !bestSawTitleMismatch;
      const allowTitleOnlyFallback =
        hasSpecificTitle &&
        bestSawTitleMismatch &&
        remainingCap >= 2 &&
        state.budget.canSpend(2, explicitProviders ? 0 : reserve);
      const maxRequests = Math.min(remainingCap, allowKeywordFallback || allowTitleOnlyFallback ? 2 : 1);
      usedForCitation += maxRequests;

      const candidates = await safeCall(
        "arxiv",
        () =>
          searchArxiv(parsed.title!, fetchFn, {
            ...baseCallOpts,
            authors: parsed.authors,
            allowKeywordFallback,
            allowTitleOnlyFallback,
            preferTitleOnlyFallback: bestSawTitleMismatch,
            maxRequests,
          }),
        { isSearch: true }
      );
      const hit = evaluateProviderCandidates("arxiv", candidates);
      bestOverall = mergeBest(bestOverall, hit);
      if (hit && canEarlyExit(parsed, hit.eval)) {
        const enriched = await enrichRetractionViaOpenAlex(hit.candidate);
        return {
          provider: hit.provider,
          candidate: enriched,
          exactIdMatch: false,
          providerErrors,
          doiLookupIncomplete,
        };
      }
      continue;
    }

    if (name === "pubmed") {
      if (
        !parsed.title ||
        !state.budget.canSpend(2, explicitProviders ? 0 : reserve) ||
        (state.totalCitations >= 4 && !explicitProviders && usedForCitation + 2 > perCitationCap)
      ) {
        continue;
      }
      usedForCitation += 2;
      const candidates = await safeCall(
        "pubmed",
        () => searchPubMed(parsed.title!, fetchFn, baseCallOpts),
        { isSearch: true }
      );
      const hit = evaluateProviderCandidates("pubmed", candidates);
      bestOverall = mergeBest(bestOverall, hit);
      if (hit && canEarlyExit(parsed, hit.eval)) {
        const enriched = await enrichRetractionViaOpenAlex(hit.candidate);
        return {
          provider: hit.provider,
          candidate: enriched,
          exactIdMatch: false,
          providerErrors,
          doiLookupIncomplete,
        };
      }
    }
  }

  if (bestOverall) {
    const withRetraction =
      !bestOverall.candidate.retracted && bestOverall.candidate.doi
        ? await enrichRetractionViaOpenAlex(bestOverall.candidate)
        : bestOverall.candidate;
    const finalCandidate = await enrichMissingFields(withRetraction);
    const provisional = classifyMatch(parsed, finalCandidate, false, providerErrors.length > 0);
    if (provisional.status !== "not_found") {
      return {
        provider: bestOverall.provider,
        candidate: finalCandidate,
        exactIdMatch: false,
        providerErrors,
        doiLookupIncomplete,
      };
    }
  }

  // 3. Fallback: accessible URL verification for DOI or non-web citations with a URL
  const fallbackUrl = parsed.url || (parsed.doi ? `https://doi.org/${parsed.doi}` : null);
  if (fallbackUrl && enabled.has("web") && state.budget.canSpend(1)) {
    const webRes = await verifyWebUrl(fallbackUrl, parsed, fetchFn, {
      contactEmail,
      budget: state.budget,
    }).catch(() => ({ accessible: false, candidate: null, errorReason: "Could not reach URL." }));
    if (webRes.accessible && webRes.candidate) {
      return {
        provider: "web",
        candidate: webRes.candidate,
        exactIdMatch: false,
        providerErrors,
        doiLookupIncomplete,
      };
    }
  }

  // 4. Option B: Complete linkless journal article verified via Crossref /journals serial registry
  if (isCompleteLinklessJournal(parsed) && canQueryProvider("crossref")) {
    const journalMatch = await safeCall(
      "crossref",
      () => checkJournalExistsInCrossref(parsed.venue!, fetchFn, baseCallOpts),
      { isOptional: true }
    );
    if (journalMatch) {
      const cues = extractBibCuesFromRawText(parsed);
      return {
        provider: "journal_registry",
        candidate: {
          provider: "journal_registry",
          sourceType: "journal",
          title: parsed.title!,
          authors: [],
          year: parsed.year,
          venue: journalMatch.title || parsed.venue,
          volume: cues.volume,
          issue: parsed.issue,
          pages: cues.pages,
          publisher: journalMatch.publisher || parsed.publisher,
          edition: null,
          isbn: null,
          url: null,
          doi: null,
          arxivId: null,
          pmid: null,
          retracted: false,
          journalRegistryIssn: journalMatch.issn,
        },
        exactIdMatch: false,
        providerErrors,
        doiLookupIncomplete,
      };
    }
  }

  return {
    provider: null,
    candidate: null,
    exactIdMatch: false,
    providerErrors,
    doiLookupIncomplete,
  };
}

export function detectDuplicates(citations: CitationResult[]): CitationResult[] {
  const seenById = new Map<string, string>();
  const seenTitles: Array<{ id: string; title: string }> = [];

  return citations.map((item) => {
    const keys: string[] = [];
    const doi = item.matchedDoi || item.parsedDoi;
    const arxivId = item.matchedArxivId || item.parsedArxivId;
    const pmid = item.matchedPmid || item.parsedPmid;
    const isbn = item.matchedIsbn || item.parsedIsbn;
    if (doi) keys.push(`doi:${doi.toLowerCase()}`);
    if (arxivId) keys.push(`arxiv:${arxivId.toLowerCase()}`);
    if (pmid) keys.push(`pmid:${pmid}`);
    if (isbn) keys.push(`isbn:${isbn}`);

    let duplicateOf: string | null = null;
    for (const k of keys) {
      const existing = seenById.get(k);
      if (existing && existing !== item.id) {
        duplicateOf = existing;
        break;
      }
    }

    const effectiveTitle = (item.matchedTitle || item.parsedTitle || "").trim();
    if (!duplicateOf && effectiveTitle.length >= 12) {
      for (const prev of seenTitles) {
        if (prev.id !== item.id && titleSimilarity(effectiveTitle, prev.title) >= 0.94) {
          duplicateOf = prev.id;
          break;
        }
      }
    }

    for (const k of keys) {
      if (!seenById.has(k)) seenById.set(k, item.id);
    }
    if (effectiveTitle.length >= 12) {
      seenTitles.push({ id: item.id, title: effectiveTitle });
    }

    const cleanedWarnings = item.warnings.filter((w) => w.code !== "duplicate");
    if (duplicateOf) {
      cleanedWarnings.push({
        code: "duplicate",
        message: "Duplicate of an earlier reference in this list.",
        severity: "info",
      });
    }

    return {
      ...item,
      duplicateOf,
      warnings: cleanedWarnings,
    };
  });
}

export async function verifySingleCitation(
  runId: string,
  parsed: ParsedCitation,
  options: VerifyOptions = {},
  sharedBudget?: SubrequestBudget,
  sharedBatchState?: BatchState
): Promise<CitationResult> {
  const explicitProviders = Boolean(
    options.providers &&
      options.providers.length > 0 &&
      options.providers.length < ALL_PROVIDERS.length
  );
  const enabledList = explicitProviders ? options.providers! : [...ALL_PROVIDERS];
  const enabled = new Set<ProviderName>(enabledList);
  const searchOrder = explicitProviders
    ? options.providers!
    : options.openAlexApiKey?.trim()
      ? DEFAULT_SEARCH_ORDER_WITH_KEY
      : DEFAULT_SEARCH_ORDER_KEYLESS;
  const citationStyle = options.citationStyle ?? "apa";
  const detectedFormat = options.detectedFormat ?? "text";
  const fetchFn = options.fetchFn ?? fetch;
  const cacheKey = buildCacheKey(parsed, enabled);
  const budget =
    sharedBatchState?.budget ??
    sharedBudget ??
    new SubrequestBudget(options.maxExternalSubrequests ?? DEFAULT_SUBREQUEST_BUDGET);
  const state = sharedBatchState ?? createBatchState(budget, 1);

  let provider: ProviderName | null = null;
  let candidate: ProviderCandidate | null = null;
  let exactIdMatch = false;
  let cached = false;
  let providerErrors: string[] = [];
  let doiLookupIncomplete = false;
  let webErrorReason: string | undefined;

  if (options.cache && !options.forceRefresh) {
    const cachedEntry = await options.cache.get(cacheKey);
    if (cachedEntry) {
      provider = cachedEntry.provider;
      candidate = cachedEntry.candidate;
      exactIdMatch = Boolean(cachedEntry.candidate && cachedEntry.exactIdMatch);
      cached = true;
    }
  }

  if (!cached) {
    const resolved = await resolveWithProviders(parsed, enabled, searchOrder, fetchFn, {
      contactEmail: options.contactEmail,
      openAlexApiKey: options.openAlexApiKey,
      explicitProviders,
      state,
    });
    provider = resolved.provider;
    candidate = resolved.candidate;
    exactIdMatch = resolved.exactIdMatch;
    providerErrors = resolved.providerErrors;
    doiLookupIncomplete = Boolean(resolved.doiLookupIncomplete);
    webErrorReason = resolved.webErrorReason;

    if (options.cache) {
      if (provider && candidate) {
        const writePromise = options.cache.set(
          cacheKey,
          { provider, candidate, exactIdMatch },
          POSITIVE_CACHE_TTL_SECONDS
        );
        if (options.scheduleBackground) {
          options.scheduleBackground(writePromise);
        } else {
          await writePromise;
        }
      } else if (!candidate && providerErrors.length === 0 && !doiLookupIncomplete) {
        const writePromise = options.cache.set(
          cacheKey,
          { provider: null, candidate: null, exactIdMatch: false },
          NEGATIVE_CACHE_TTL_SECONDS
        );
        if (options.scheduleBackground) {
          options.scheduleBackground(writePromise);
        } else {
          await writePromise;
        }
      }
    }
  }

  const classification = classifyMatch(
    parsed,
    candidate,
    exactIdMatch,
    providerErrors.length > 0 || doiLookupIncomplete
  );
  const isJournalRegistry = provider === "journal_registry" && candidate !== null;
  const hasWorkingLink = Boolean(candidate?.url && /^https?:\/\//i.test(candidate.url));
  const effectiveCandidate =
    classification.status === "not_found" ||
    (classification.status === "retracted" && !hasWorkingLink)
      ? null
      : candidate;

  const effectiveSourceType =
    effectiveCandidate?.sourceType && effectiveCandidate.sourceType !== "other"
      ? effectiveCandidate.sourceType
      : parsed.sourceType;
  const parsedWithType: ParsedCitation = { ...parsed, sourceType: effectiveSourceType };
  const styleCheck = checkCitationFormatting(parsed, citationStyle, detectedFormat);
  const formattedSuggestion =
    classification.status === "verified" || classification.status === "mismatch"
      ? formatCitationSuggestion(
          parsedWithType,
          isJournalRegistry ? null : effectiveCandidate,
          citationStyle,
          parsed.position
        )
      : null;

  const warnings = collectIntegrityWarnings(
    classification.status === "not_found" ? null : candidate,
    parsedWithType,
    providerErrors
  );

  // Subtle info note when missing link/DOI was discovered and auto-filled
  if (
    effectiveCandidate &&
    !isJournalRegistry &&
    !parsed.doi &&
    !parsed.url &&
    (effectiveCandidate.doi || effectiveCandidate.url)
  ) {
    warnings.push({
      code: "metadata_filled",
      message: "Missing source link was found and added to the corrected citation.",
      severity: "info",
    });
  }

  const mismatchNotes =
    !effectiveCandidate && webErrorReason && providerErrors.length === 0
      ? `Submitted link could not be accessed: ${webErrorReason}`
      : classification.mismatchNotes;

  return {
    id: crypto.randomUUID(),
    runId,
    position: parsed.position,
    rawText: parsed.rawText,
    sourceType: effectiveSourceType,
    parsedTitle: parsed.title,
    parsedAuthors: parsed.authors,
    parsedYear: parsed.year,
    parsedVenue: parsed.venue,
    parsedIsbn: parsed.isbn,
    parsedUrl: parsed.url,
    parsedDoi: parsed.doi,
    parsedArxivId: parsed.arxivId,
    parsedPmid: parsed.pmid,
    status: classification.status,
    confidence: effectiveCandidate ? classification.confidence : 0,
    matchedTitle: isJournalRegistry ? null : (effectiveCandidate?.title ?? null),
    matchedAuthors: isJournalRegistry
      ? null
      : effectiveCandidate
        ? effectiveCandidate.authors.slice(0, 50).join("; ")
        : null,
    matchedYear: isJournalRegistry ? null : (effectiveCandidate?.year ?? null),
    matchedVenue: isJournalRegistry ? null : (effectiveCandidate?.venue ?? null),
    matchedVolume: effectiveCandidate?.volume ?? parsed.volume ?? null,
    matchedIssue: effectiveCandidate?.issue ?? parsed.issue ?? null,
    matchedPages: effectiveCandidate?.pages ?? parsed.pages ?? null,
    matchedPublisher: effectiveCandidate?.publisher ?? parsed.publisher ?? null,
    matchedEdition: effectiveCandidate?.edition ?? parsed.edition ?? null,
    matchedIsbn: isJournalRegistry ? null : (effectiveCandidate?.isbn ?? null),
    matchedDoi: isJournalRegistry ? null : (effectiveCandidate?.doi ?? null),
    matchedArxivId: isJournalRegistry ? null : (effectiveCandidate?.arxivId ?? null),
    matchedPmid: isJournalRegistry ? null : (effectiveCandidate?.pmid ?? null),
    matchedUrl: isJournalRegistry ? null : (effectiveCandidate?.url ?? null),
    accessDate: parsed.accessDate,
    mismatchNotes,
    provider: effectiveCandidate ? provider : null,
    manuallyVerified: false,
    cached,
    formatStatus: styleCheck.formatStatus,
    formatIssues: styleCheck.formatIssues,
    formattedSuggestion,
    warnings,
    duplicateOf: null,
    excluded: false,
  };
}

export async function verifyCitations(
  runId: string,
  parsedList: ParsedCitation[],
  options: VerifyOptions = {}
): Promise<CitationResult[]> {
  const concurrency = Math.max(1, Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, 6));
  const sharedBudget = new SubrequestBudget(
    options.maxExternalSubrequests ?? DEFAULT_SUBREQUEST_BUDGET
  );
  let completedCount = 0;
  const batchState = createBatchState(
    sharedBudget,
    parsedList.length,
    () => Math.max(0, parsedList.length - completedCount - 1)
  );
  const results = new Array<CitationResult>(parsedList.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < parsedList.length) {
      const current = nextIndex++;
      try {
        results[current] = await verifySingleCitation(
          runId,
          parsedList[current],
          options,
          sharedBudget,
          batchState
        );
      } finally {
        completedCount++;
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, parsedList.length) }, () => worker());
  await Promise.all(workers);
  return detectDuplicates(results);
}
