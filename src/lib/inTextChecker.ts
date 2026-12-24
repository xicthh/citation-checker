import type { CitationResult, CitationStyle, MissingReferenceItem } from "../types";
import { normalizeText } from "./matcher";
import { enrichCitationsWithInText, splitAuthorNames } from "./styleChecker";

export type { MissingReferenceItem };

export interface ExtractedInText {
  raw: string;
  author: string | null;
  year: number | null;
  yearSuffix?: string | null;
  isUndated?: boolean;
  shortTitle?: string | null;
  numericIndices?: number[];
  invalidRangeNote?: string;
  isCommaTwoAuthor?: boolean;
}

export interface MatchedReferenceSummary {
  citationId: string;
  title: string;
  position: number;
  count: number;
  possibleMatches: number;
}

export interface UncitedReferenceItem {
  citationId: string;
  title: string;
  position: number;
}

export interface CrossCheckReport {
  totalInText: number;
  matchedReferences: MatchedReferenceSummary[];
  missingFromBibliography: MissingReferenceItem[];
  uncitedReferences: UncitedReferenceItem[];
}

const SUPERSCRIPT_DIGITS = ["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"];
const SUPERSCRIPT_MAP: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁻": "-",
  "–": "-",
  "—": "-",
  "˒": ",",
};

const SI_OR_MATH_UNITS = new Set([
  "m",
  "cm",
  "mm",
  "km",
  "um",
  "µm",
  "nm",
  "s",
  "ms",
  "kg",
  "g",
  "mg",
  "l",
  "ml",
  "mol",
  "hz",
  "v",
  "a",
  "w",
  "j",
  "n",
  "pa",
  "k",
  "c",
  "f",
  "x",
  "y",
  "z",
  "e",
  "i",
  "r",
  "t",
  "b",
  "d",
  "p",
  "q",
  "u",
]);

// Curated stoplist for single-word prose false positives.
// Deliberately omits "he" (real surname tested in YS-001/YS-002), "may", and "march".
const NON_AUTHOR_WORDS = new Set([
  // Months
  "january",
  "february",
  "april",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "jan",
  "feb",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  // Weekdays
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "mon",
  "tue",
  "tues",
  "wed",
  "thu",
  "thur",
  "thurs",
  "fri",
  "sat",
  "sun",
  // Boilerplate
  "copyright",
  "license",
  "updated",
  "revised",
  "published",
  "accessed",
  "retrieved",
  "version",
  "edition",
  "draft",
  "isbn",
  "issn",
  "doi",
  "pmid",
  "arxiv",
  "vol",
  "volume",
  "issue",
  "appendix",
  "supplement",
  // Document labels
  "table",
  "tables",
  "figure",
  "figures",
  "fig",
  "figs",
  "chart",
  "graph",
  "diagram",
  "map",
  "listing",
  "algorithm",
  "equation",
  "eq",
  "section",
  "sec",
  "chapter",
  "ch",
  "part",
  "box",
  "panel",
  "exhibit",
  "note",
  "footnote",
  "source",
  "adapted",
  "reprinted",
  "dataset",
  "data",
  "study",
  "studies",
  "model",
  "project",
  "system",
  "method",
  "example",
  "summary",
  "introduction",
  "discussion",
  "conclusion",
  "abstract",
  "page",
  "line",
  "item",
  "step",
  "room",
  "slide",
  "grade",
  "level",
  "phase",
  "stage",
  "round",
  "case",
  "test",
  "trial",
  "group",
  "class",
  "type",
  // Cross-references
  "above",
  "below",
  "here",
  "there",
  "earlier",
  "later",
  "elsewhere",
  "previously",
  "formerly",
  "ibid",
  "idem",
  "supra",
  "infra",
  // Prepositions, adverbs, determiners, verbs
  "in",
  "on",
  "at",
  "by",
  "for",
  "from",
  "to",
  "of",
  "with",
  "without",
  "within",
  "about",
  "around",
  "circa",
  "approximately",
  "approx",
  "nearly",
  "almost",
  "roughly",
  "over",
  "under",
  "after",
  "before",
  "during",
  "since",
  "until",
  "between",
  "among",
  "through",
  "across",
  "against",
  "toward",
  "towards",
  "via",
  "per",
  "into",
  "onto",
  "upon",
  "as",
  "than",
  "like",
  "despite",
  "although",
  "though",
  "while",
  "when",
  "where",
  "which",
  "that",
  "this",
  "these",
  "those",
  "both",
  "all",
  "some",
  "many",
  "most",
  "more",
  "less",
  "few",
  "several",
  "each",
  "every",
  "other",
  "another",
  "such",
  "same",
  "also",
  "only",
  "even",
  "still",
  "already",
  "yet",
  "now",
  "then",
  "first",
  "second",
  "third",
  "last",
  "next",
  "prior",
  "past",
  "recent",
  "early",
  "late",
  "new",
  "old",
  "and",
  "or",
  "but",
  "if",
  "because",
  "however",
  "thus",
  "hence",
  "the",
  "a",
  "an",
  "we",
  "they",
  "she",
  "it",
  "you",
  "founded",
  "established",
  "created",
  "built",
  "born",
  "died",
  "started",
  "ended",
  "released",
  "launched",
  "see",
  "said",
  "reported",
  "shown",
  "according",
]);

const LEADING_PREFIX_RE =
  /^(?:(?:see\s+also|see|cf\.?|e\.g\.?|i\.e\.?|adapted\s+from|cited\s+in|compare)\s*,?\s+)+/i;

const PARTICLE_CHAIN =
  "(?:(?:van|von|de|del|della|der|den|di|da|dos|das|du|la|le|al|el|st\\.?)\\s+)*";
const CAP_SURNAME = `${PARTICLE_CHAIN}(?:[dDlL]')?[A-ZÀ-ÿ][A-Za-zÀ-ÿ'-]+`;
const ANY_SURNAME = `${PARTICLE_CHAIN}(?:[dDlL]')?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]+`;
const CORP_WORD = "[A-ZÀ-ÿ][A-Za-zÀ-ÿ'-]+";
const CORP_CONNECTOR = "(?:of|for|the|and|on|in|to|by)";
const CORP_NAME = `${CORP_WORD}(?:\\s+(?:${CORP_CONNECTOR}\\s+)?${CORP_WORD}){1,5}`;

const DATE_GROUP = "(?:(1[4-9]\\d{2}|20\\d{2})([a-z])?|(n\\.d\\.)([a-z])?)";
const YEAR_LOCATOR =
  "(?:,\\s*(?:(?:pp?\\.?|para\\.?|sec\\.?|ch\\.?)\\s*[\\d–—-]+|\\d+(?:\\s*[-–—]\\s*\\d+)?))?";
const PAGE_RANGE = "\\d+(?:\\s*[-–—]\\s*\\d+)?";

function toSuperscript(num: number): string {
  return String(num)
    .split("")
    .map((ch) => SUPERSCRIPT_DIGITS[Number.parseInt(ch, 10)] ?? ch)
    .join("");
}

function superscriptToAscii(raw: string): string {
  return raw
    .split("")
    .map((ch) => SUPERSCRIPT_MAP[ch] ?? ch)
    .join("");
}

function isStopWord(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes(" ")) return false;
  return NON_AUTHOR_WORDS.has(trimmed.toLowerCase());
}

function stripLeadingCorporateStopWords(raw: string): string {
  const words = raw.trim().split(/\s+/);
  while (words.length > 0) {
    const lower = words[0].toLowerCase().replace(/[,.:;]+$/, "");
    if (NON_AUTHOR_WORDS.has(lower) || lower === "compare") {
      words.shift();
    } else {
      break;
    }
  }
  return words.join(" ");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

interface ExpandedNumericResult {
  indices: number[];
  invalidRanges: Array<{ raw: string; note: string }>;
}

function expandNumericList(inside: string): ExpandedNumericResult {
  const indices: number[] = [];
  const invalidRanges: Array<{ raw: string; note: string }> = [];
  const cleaned = inside.replace(/,\s*pp?\.?\s*[\d–—-]+$/i, "").trim();

  for (const chunk of cleaned.split(",")) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (range) {
      const start = Number.parseInt(range[1], 10);
      const end = Number.parseInt(range[2], 10);
      if (start > end) {
        invalidRanges.push({
          raw: trimmed,
          note: "Invalid reversed numeric range",
        });
      } else if (end - start > 50) {
        invalidRanges.push({
          raw: trimmed,
          note: "Numeric range exceeds maximum expansion limit (50)",
        });
      } else {
        for (let k = start; k <= end; k++) indices.push(k);
      }
    } else if (/^\d+$/.test(trimmed)) {
      indices.push(Number.parseInt(trimmed, 10));
    }
  }

  return { indices, invalidRanges };
}

function extractFirstAuthorFromList(listStr: string): string {
  return listStr
    .replace(/\s+et\s+al\.?,?$/i, "")
    .split(/,|\s+(?:&|and)\s+/i)[0]
    .trim();
}

function parseDateMatch(
  numYear: string | undefined,
  numSuffix: string | undefined,
  ndText: string | undefined,
  ndSuffix: string | undefined
): { year: number | null; yearSuffix: string | null; isUndated: boolean } {
  if (ndText) {
    return {
      year: null,
      yearSuffix: ndSuffix ? ndSuffix.toLowerCase() : null,
      isUndated: true,
    };
  }
  return {
    year: numYear ? Number.parseInt(numYear, 10) : null,
    yearSuffix: numSuffix ? numSuffix.toLowerCase() : null,
    isUndated: false,
  };
}

function hasOverlap(spans: Array<[number, number]>, start: number, end: number): boolean {
  return spans.some(([s, e]) => start < e && end > s);
}

function addSpan(spans: Array<[number, number]>, start: number, end: number): void {
  spans.push([start, end]);
}

function extractIeee(text: string): ExtractedInText[] {
  const results: ExtractedInText[] = [];
  const numRe = /(?<![A-Za-z0-9_])\[(\d+(?:\s*[-–—,]\s*\d+)*(?:,\s*pp?\.?\s*[\d–—-]+)?)\]/g;
  let m: RegExpExecArray | null;
  while ((m = numRe.exec(text)) !== null) {
    const expanded = expandNumericList(m[1]);
    if (expanded.indices.length > 0) {
      results.push({ raw: m[0], author: null, year: null, numericIndices: expanded.indices });
    }
    for (const inv of expanded.invalidRanges) {
      results.push({
        raw: `[${inv.raw}]`,
        author: null,
        year: null,
        invalidRangeNote: inv.note,
      });
    }
  }
  return results;
}

function extractAma(text: string): ExtractedInText[] {
  const results: ExtractedInText[] = [];
  const supRe =
    /([⁰¹²³⁴⁵⁶⁷⁸⁹]+(?:\s*(?:[⁻–—-]|,|˒)\s*[⁰¹²³⁴⁵⁶⁷⁸⁹]+)*)(?:\((?:pp?\.?\s*[\d–—-]+)\))?/g;
  let m: RegExpExecArray | null;
  while ((m = supRe.exec(text)) !== null) {
    const prevChar = m.index > 0 ? text[m.index - 1] : "";
    if (/[\d⁻–—]/.test(prevChar)) continue;
    const beforeToken = text
      .slice(Math.max(0, m.index - 8), m.index)
      .match(/([A-Za-zµ]+)$/);
    if (beforeToken && SI_OR_MATH_UNITS.has(beforeToken[1].toLowerCase())) continue;

    const ascii = superscriptToAscii(m[1]);
    const expanded = expandNumericList(ascii);
    if (expanded.indices.length > 0) {
      results.push({ raw: m[0], author: null, year: null, numericIndices: expanded.indices });
    }
    for (const inv of expanded.invalidRanges) {
      results.push({
        raw: inv.raw,
        author: null,
        year: null,
        invalidRangeNote: inv.note,
      });
    }
  }
  return results;
}

function extractMla(text: string): ExtractedInText[] {
  const results: ExtractedInText[] = [];

  const quotedWithPageRe = new RegExp(`^"([^"]{2,100})"\\s+(${PAGE_RANGE})$`);
  const quotedNoPageRe = /^"([^"]{2,100})"$/;
  const multiAuthorPageRe = new RegExp(
    `^(${CAP_SURNAME}(?:,\\s+${CAP_SURNAME})*,?\\s+(?:and|&)\\s+${CAP_SURNAME})\\s+(${PAGE_RANGE})$`
  );
  const etAlPageRe = new RegExp(`^(${ANY_SURNAME})\\s+et\\s+al\\.?\\s+(${PAGE_RANGE})$`, "i");
  const corpPageRe = new RegExp(`^(${CORP_NAME})\\s+(${PAGE_RANGE})$`);
  const singlePageRe = new RegExp(`^(${CAP_SURNAME})\\s+(${PAGE_RANGE})$`);
  const etAlNoPageRe = new RegExp(`^(${ANY_SURNAME})\\s+et\\s+al\\.?$`, "i");
  const multiAuthorNoPageRe = new RegExp(
    `^(${CAP_SURNAME}(?:,\\s+${CAP_SURNAME})*,?\\s+(?:and|&)\\s+${CAP_SURNAME})$`
  );

  const parenRe = /\(([^()]{2,2000})\)/g;
  let pm: RegExpExecArray | null;
  while ((pm = parenRe.exec(text)) !== null) {
    const parts = pm[1].split(";");
    for (const part of parts) {
      const rawEntry = part.trim();
      if (!rawEntry || rawEntry.length > 250) continue;
      const entry = rawEntry.replace(LEADING_PREFIX_RE, "").trim();
      if (!entry) continue;

      const qPage = entry.match(quotedWithPageRe);
      if (qPage) {
        results.push({
          raw: `(${rawEntry})`,
          author: null,
          shortTitle: qPage[1].trim(),
          year: null,
        });
        continue;
      }

      const qOnly = entry.match(quotedNoPageRe);
      if (qOnly) {
        results.push({
          raw: `(${rawEntry})`,
          author: null,
          shortTitle: qOnly[1].trim(),
          year: null,
        });
        continue;
      }

      const multi = entry.match(multiAuthorPageRe);
      if (multi) {
        const firstAuthor = extractFirstAuthorFromList(multi[1]);
        if (!isStopWord(firstAuthor)) {
          results.push({ raw: `(${rawEntry})`, author: firstAuthor, year: null });
        }
        continue;
      }

      const etAl = entry.match(etAlPageRe);
      if (etAl) {
        const firstAuthor = etAl[1].trim();
        if (!isStopWord(firstAuthor)) {
          results.push({ raw: `(${rawEntry})`, author: firstAuthor, year: null });
        }
        continue;
      }

      const corp = entry.match(corpPageRe);
      if (corp) {
        const cleanedCorp = stripLeadingCorporateStopWords(corp[1]);
        if (cleanedCorp.includes(" ")) {
          results.push({ raw: `(${rawEntry})`, author: cleanedCorp, year: null });
          continue;
        }
      }

      const single = entry.match(singlePageRe);
      if (single) {
        const author = single[1].trim();
        if (!isStopWord(author)) {
          results.push({ raw: `(${rawEntry})`, author, year: null });
        }
        continue;
      }

      const etAlOnly = entry.match(etAlNoPageRe);
      if (etAlOnly) {
        const firstAuthor = etAlOnly[1].trim();
        if (!isStopWord(firstAuthor)) {
          results.push({ raw: `(${rawEntry})`, author: firstAuthor, year: null });
        }
        continue;
      }

      const multiOnly = entry.match(multiAuthorNoPageRe);
      if (multiOnly) {
        const firstAuthor = extractFirstAuthorFromList(multiOnly[1]);
        if (!isStopWord(firstAuthor)) {
          results.push({ raw: `(${rawEntry})`, author: firstAuthor, year: null });
        }
      }
    }
  }

  // Narrative MLA: Author (438), LeCun et al. (438), Watson and Crick (737)
  const consumed: Array<[number, number]> = [];
  const narPatterns: Array<{ re: RegExp; extract: (m: RegExpExecArray) => string | null }> = [
    {
      re: new RegExp(
        `(${CAP_SURNAME}(?:,\\s+${CAP_SURNAME})*,?\\s+(?:and|&)\\s+${CAP_SURNAME})\\s+\\(${PAGE_RANGE}\\)`,
        "g"
      ),
      extract: (m) => {
        const first = extractFirstAuthorFromList(m[1]);
        return isStopWord(first) ? null : first;
      },
    },
    {
      re: new RegExp(`\\b(${ANY_SURNAME})\\s+et\\s+al\\.?,?\\s+\\(${PAGE_RANGE}\\)`, "gi"),
      extract: (m) => {
        const first = m[1].trim();
        return isStopWord(first) ? null : first;
      },
    },
    {
      re: new RegExp(`\\b(${CORP_NAME})\\s+\\(${PAGE_RANGE}\\)`, "g"),
      extract: (m) => {
        const cleaned = stripLeadingCorporateStopWords(m[1]);
        return cleaned.includes(" ") ? cleaned : null;
      },
    },
    {
      re: new RegExp(`\\b(${CAP_SURNAME})\\s+\\(${PAGE_RANGE}\\)`, "g"),
      extract: (m) => {
        const first = m[1].trim();
        return isStopWord(first) ? null : first;
      },
    },
  ];

  for (const { re, extract } of narPatterns) {
    let nm: RegExpExecArray | null;
    while ((nm = re.exec(text)) !== null) {
      const start = nm.index;
      const end = nm.index + nm[0].length;
      if (hasOverlap(consumed, start, end)) continue;
      const author = extract(nm);
      if (!author) continue;
      addSpan(consumed, start, end);
      results.push({ raw: nm[0], author, year: null });
    }
  }

  return results;
}

function extractAuthorYear(text: string): ExtractedInText[] {
  const results: ExtractedInText[] = [];

  const quotedRe = new RegExp(`^["']([^"']{2,120}?)["'],?\\s+${DATE_GROUP}${YEAR_LOCATOR}$`, "i");
  const multiAuthorRe = new RegExp(
    `^(${CAP_SURNAME}(?:,\\s+${CAP_SURNAME})*,?\\s+(?:&|and)\\s+${CAP_SURNAME})[,\\s]+${DATE_GROUP}${YEAR_LOCATOR}$`,
    "i"
  );
  const etAlRe = new RegExp(
    `^(${ANY_SURNAME})\\s+et\\s+al\\.?,?[,\\s]+${DATE_GROUP}${YEAR_LOCATOR}$`,
    "i"
  );
  const commaTwoAuthorRe = new RegExp(
    `^(${CAP_SURNAME}),\\s+(${CAP_SURNAME}),\\s+${DATE_GROUP}${YEAR_LOCATOR}$`
  );
  const corpRe = new RegExp(`^(${CORP_NAME}),\\s+${DATE_GROUP}${YEAR_LOCATOR}$`);
  const singleAuthorRe = new RegExp(`^(${CAP_SURNAME}),?\\s+${DATE_GROUP}${YEAR_LOCATOR}$`);

  // Parenthetical author-year citations (linear scan up to 2000 chars per paren block)
  const parenRe = /\(([^()]{3,2000})\)/g;
  let pm: RegExpExecArray | null;
  while ((pm = parenRe.exec(text)) !== null) {
    const parts = pm[1].split(";");
    for (const part of parts) {
      const rawEntry = part.trim();
      if (!rawEntry || rawEntry.length > 250) continue;
      const entry = rawEntry.replace(LEADING_PREFIX_RE, "").trim();
      if (!entry) continue;

      const qm = entry.match(quotedRe);
      if (qm) {
        const dt = parseDateMatch(qm[2], qm[3], qm[4], qm[5]);
        results.push({
          raw: `(${rawEntry})`,
          author: null,
          shortTitle: qm[1].replace(/[.,;:\s]+$/, "").trim(),
          year: dt.year,
          yearSuffix: dt.yearSuffix,
          isUndated: dt.isUndated,
        });
        continue;
      }

      const mm = entry.match(multiAuthorRe);
      if (mm) {
        const firstAuthor = extractFirstAuthorFromList(mm[1]);
        if (!isStopWord(firstAuthor)) {
          const dt = parseDateMatch(mm[2], mm[3], mm[4], mm[5]);
          results.push({
            raw: `(${rawEntry})`,
            author: firstAuthor,
            year: dt.year,
            yearSuffix: dt.yearSuffix,
            isUndated: dt.isUndated,
          });
        }
        continue;
      }

      const em = entry.match(etAlRe);
      if (em) {
        const firstAuthor = em[1].trim();
        if (!isStopWord(firstAuthor)) {
          const dt = parseDateMatch(em[2], em[3], em[4], em[5]);
          results.push({
            raw: `(${rawEntry})`,
            author: firstAuthor,
            year: dt.year,
            yearSuffix: dt.yearSuffix,
            isUndated: dt.isUndated,
          });
        }
        continue;
      }

      const cm2 = entry.match(commaTwoAuthorRe);
      if (cm2) {
        const first = cm2[1].trim();
        const second = cm2[2].trim();
        if (!isStopWord(first) && !isStopWord(second)) {
          const dt = parseDateMatch(cm2[3], cm2[4], cm2[5], cm2[6]);
          results.push({
            raw: `(${rawEntry})`,
            author: first,
            year: dt.year,
            yearSuffix: dt.yearSuffix,
            isUndated: dt.isUndated,
            isCommaTwoAuthor: true,
          });
        }
        continue;
      }

      const corp = entry.match(corpRe);
      if (corp) {
        const cleanedCorp = stripLeadingCorporateStopWords(corp[1]);
        if (cleanedCorp.includes(" ")) {
          const dt = parseDateMatch(corp[2], corp[3], corp[4], corp[5]);
          results.push({
            raw: `(${rawEntry})`,
            author: cleanedCorp,
            year: dt.year,
            yearSuffix: dt.yearSuffix,
            isUndated: dt.isUndated,
          });
          continue;
        }
      }

      const sm = entry.match(singleAuthorRe);
      if (sm) {
        const author = sm[1].trim();
        if (!isStopWord(author)) {
          const dt = parseDateMatch(sm[2], sm[3], sm[4], sm[5]);
          results.push({
            raw: `(${rawEntry})`,
            author,
            year: dt.year,
            yearSuffix: dt.yearSuffix,
            isUndated: dt.isUndated,
          });
        }
      }
    }
  }

  // Narrative citations with span tracking so multi-author / corporate matches aren't double-counted
  const consumed: Array<[number, number]> = [];
  const narPatterns: Array<{
    re: RegExp;
    extract: (
      m: RegExpExecArray
    ) => { author: string; year: number | null; yearSuffix: string | null; isUndated: boolean } | null;
  }> = [
    {
      re: new RegExp(
        `(${CAP_SURNAME}(?:,\\s+${CAP_SURNAME})*,?\\s+(?:and|&)\\s+${CAP_SURNAME})\\s+\\(${DATE_GROUP}${YEAR_LOCATOR}\\)`,
        "g"
      ),
      extract: (m) => {
        const first = extractFirstAuthorFromList(m[1]);
        if (isStopWord(first)) return null;
        return { author: first, ...parseDateMatch(m[2], m[3], m[4], m[5]) };
      },
    },
    {
      re: new RegExp(
        `\\b(${ANY_SURNAME})\\s+et\\s+al\\.?,?\\s+\\(${DATE_GROUP}${YEAR_LOCATOR}\\)`,
        "gi"
      ),
      extract: (m) => {
        const first = m[1].trim();
        if (isStopWord(first)) return null;
        return { author: first, ...parseDateMatch(m[2], m[3], m[4], m[5]) };
      },
    },
    {
      re: new RegExp(`\\b(${CORP_NAME})\\s+\\(${DATE_GROUP}${YEAR_LOCATOR}\\)`, "g"),
      extract: (m) => {
        const cleaned = stripLeadingCorporateStopWords(m[1]);
        if (!cleaned.includes(" ")) return null;
        return { author: cleaned, ...parseDateMatch(m[2], m[3], m[4], m[5]) };
      },
    },
    {
      re: new RegExp(`\\b(${CAP_SURNAME})\\s+\\(${DATE_GROUP}${YEAR_LOCATOR}\\)`, "g"),
      extract: (m) => {
        const first = m[1].trim();
        if (isStopWord(first)) return null;
        return { author: first, ...parseDateMatch(m[2], m[3], m[4], m[5]) };
      },
    },
  ];

  for (const { re, extract } of narPatterns) {
    let nm: RegExpExecArray | null;
    while ((nm = re.exec(text)) !== null) {
      const start = nm.index;
      const end = nm.index + nm[0].length;
      if (hasOverlap(consumed, start, end)) continue;
      const parsed = extract(nm);
      if (!parsed) continue;
      addSpan(consumed, start, end);
      results.push({
        raw: nm[0],
        author: parsed.author,
        year: parsed.year,
        yearSuffix: parsed.yearSuffix,
        isUndated: parsed.isUndated,
      });
    }
  }

  return results;
}

export function extractInTextCitations(
  manuscriptText: string,
  style: CitationStyle
): ExtractedInText[] {
  const text = manuscriptText
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');

  if (style === "ieee") return extractIeee(text);
  if (style === "ama") return extractAma(text);
  if (style === "mla") return extractMla(text);
  return extractAuthorYear(text);
}

function collectAuthorKeys(rawAuthors: string | null): {
  firstSurname: string;
  allSurnames: Set<string>;
} {
  const authors = splitAuthorNames(rawAuthors);
  const firstSurname = normalizeText(authors[0]?.lastName || "");
  const allSurnames = new Set(authors.map((a) => normalizeText(a.lastName)).filter(Boolean));
  if (rawAuthors) {
    for (const chunk of rawAuthors.split(/\s*;\s*/)) {
      const normChunk = normalizeText(chunk);
      if (normChunk) allSurnames.add(normChunk);
    }
    const fullNorm = normalizeText(rawAuthors);
    if (fullNorm && !rawAuthors.includes(";")) {
      allSurnames.add(fullNorm);
    }
  }
  return { firstSurname, allSurnames };
}

function extractYearSuffixFromLabel(label: string | undefined): string | null {
  if (!label) return null;
  const m = label.match(/(?:^\d{4}|^n\.d\.)([a-z])$/i);
  return m ? m[1].toLowerCase() : null;
}

function matchAuthorFuzzy(
  citeAuthorNorm: string,
  target: string
): { dist: number; ok: boolean } {
  const minLen = Math.min(citeAuthorNorm.length, target.length);
  const maxDist = minLen <= 3 ? 0 : minLen <= 4 ? 1 : 2;
  const dist = levenshtein(citeAuthorNorm, target);
  return { dist, ok: dist <= maxDist };
}

export function crossCheckManuscript(
  manuscriptText: string,
  citations: CitationResult[],
  style: CitationStyle
): CrossCheckReport {
  const extracted = extractInTextCitations(manuscriptText, style);

  // Filter strictly to usable bibliography entries (matching buildCorrectedReferenceList)
  const usable = citations.filter(
    (c) => !c.excluded && !c.duplicateOf && (c.status === "verified" || c.status === "mismatch")
  );
  const enrichedUsable = enrichCitationsWithInText(usable, style);

  const countMap = new Map<string, { count: number; possible: number }>();
  for (const c of enrichedUsable) {
    countMap.set(c.id, { count: 0, possible: 0 });
  }

  const refMeta = enrichedUsable.map((c, idx) => {
    const rawAuthors = c.matchedAuthors || c.parsedAuthors;
    const { firstSurname, allSurnames } = collectAuthorKeys(rawAuthors);
    const year = c.matchedYear ?? c.parsedYear;
    const title = c.matchedTitle || c.parsedTitle || c.rawText.slice(0, 80);
    const referenceNumber = c.inTextMeta?.referenceNumber ?? idx + 1;
    const yearSuffix = extractYearSuffixFromLabel(c.inTextMeta?.yearLabel);
    const shortTitleNorm = normalizeText(c.inTextMeta?.shortTitle || "");
    const titleNorm = normalizeText(title);
    return {
      item: c,
      referenceNumber,
      firstSurname,
      allSurnames,
      year,
      yearSuffix,
      hasSuffixSiblings: yearSuffix !== null,
      title,
      shortTitleNorm,
      titleNorm,
    };
  });

  // Non-usable refs used ONLY to attach optional reason labels on missingFromBibliography
  const unusableMeta = citations
    .filter((c) => c.excluded || c.status === "retracted" || c.status === "not_found")
    .map((c) => {
      const rawAuthors = c.matchedAuthors || c.parsedAuthors;
      const { firstSurname, allSurnames } = collectAuthorKeys(rawAuthors);
      const year = c.matchedYear ?? c.parsedYear;
      const reason: "retracted" | "unverified" | "excluded" =
        c.status === "retracted"
          ? "retracted"
          : c.status === "not_found"
            ? "unverified"
            : "excluded";
      return { item: c, firstSurname, allSurnames, year, reason };
    });

  const findUnusableReason = (
    citeAuthorNorm: string,
    citeYear: number | null,
    isUndated: boolean,
    checkYear: boolean
  ): "retracted" | "unverified" | "excluded" | undefined => {
    if (!citeAuthorNorm) return undefined;
    const hit = unusableMeta.find((u) => {
      const authorHit = u.firstSurname === citeAuthorNorm || u.allSurnames.has(citeAuthorNorm);
      if (!authorHit) return false;
      if (!checkYear) return true;
      return isUndated ? u.year === null : u.year === citeYear;
    });
    return hit?.reason;
  };

  const findNearMatch = (
    citeAuthorNorm: string,
    citeYear: number | null,
    isUndated: boolean,
    checkYear: boolean
  ) => {
    if (!citeAuthorNorm) return undefined;

    const matchesYear = (r: (typeof refMeta)[number]) =>
      !checkYear || (isUndated ? r.year === null : r.year === citeYear);
    const yearClose = (r: (typeof refMeta)[number]) =>
      checkYear && !isUndated && r.year !== null && citeYear !== null && Math.abs(r.year - citeYear) <= 1;

    // 1. Exact first author with year off by 1
    const firstYearOff = refMeta.find((r) => r.firstSurname === citeAuthorNorm && yearClose(r));
    if (firstYearOff) return firstYearOff;

    // 2. Fuzzy first author with matching year
    let bestFirst: { ref: (typeof refMeta)[number]; dist: number } | undefined;
    for (const r of refMeta) {
      if (!r.firstSurname || !matchesYear(r)) continue;
      const res = matchAuthorFuzzy(citeAuthorNorm, r.firstSurname);
      if (res.ok && (!bestFirst || res.dist < bestFirst.dist)) {
        bestFirst = { ref: r, dist: res.dist };
      }
    }
    if (bestFirst) return bestFirst.ref;

    // 3. Exact co-author with year off by 1
    const coYearOff = refMeta.find((r) => r.allSurnames.has(citeAuthorNorm) && yearClose(r));
    if (coYearOff) return coYearOff;

    // 4. Fuzzy co-author with matching year
    let bestCo: { ref: (typeof refMeta)[number]; dist: number } | undefined;
    for (const r of refMeta) {
      if (!matchesYear(r)) continue;
      for (const s of r.allSurnames) {
        if (!s || s === r.firstSurname) continue;
        const res = matchAuthorFuzzy(citeAuthorNorm, s);
        if (res.ok && (!bestCo || res.dist < bestCo.dist)) {
          bestCo = { ref: r, dist: res.dist };
        }
      }
    }
    return bestCo?.ref;
  };

  const missingFromBibliography: MissingReferenceItem[] = [];
  let totalInText = 0;

  for (const cite of extracted) {
    if (cite.invalidRangeNote) {
      totalInText++;
      missingFromBibliography.push({
        raw: cite.raw,
        author: null,
        year: null,
        possibleMatchTitle: null,
        note: cite.invalidRangeNote,
      });
      continue;
    }

    if (cite.numericIndices && cite.numericIndices.length > 0) {
      for (const idx of cite.numericIndices) {
        totalInText++;
        const ref = refMeta.find((r) => r.referenceNumber === idx);
        if (ref) {
          countMap.get(ref.item.id)!.count++;
        } else {
          missingFromBibliography.push({
            raw: style === "ama" ? toSuperscript(idx) : `[${idx}]`,
            author: null,
            year: null,
            possibleMatchTitle: null,
          });
        }
      }
      continue;
    }

    const citeAuthorNorm = normalizeText(cite.author || "");
    const citeTitleNorm = normalizeText(cite.shortTitle || "");

    const matchesRefAuthorOrTitle = (r: (typeof refMeta)[number]): boolean => {
      if (citeTitleNorm) {
        return (
          (Boolean(r.shortTitleNorm) &&
            (r.shortTitleNorm === citeTitleNorm ||
              r.shortTitleNorm.startsWith(citeTitleNorm) ||
              citeTitleNorm.startsWith(r.shortTitleNorm))) ||
          (Boolean(r.titleNorm) && r.titleNorm.startsWith(citeTitleNorm))
        );
      }
      if (!citeAuthorNorm) return false;
      return r.firstSurname === citeAuthorNorm || r.allSurnames.has(citeAuthorNorm);
    };

    if (style === "mla") {
      totalInText++;
      const exactMla = refMeta.find(matchesRefAuthorOrTitle);
      if (exactMla) {
        countMap.get(exactMla.item.id)!.count++;
        continue;
      }
      const nearMla = findNearMatch(citeAuthorNorm, null, false, false);
      if (nearMla) {
        countMap.get(nearMla.item.id)!.possible++;
        missingFromBibliography.push({
          raw: cite.raw,
          author: cite.author,
          year: null,
          possibleMatchTitle: nearMla.title,
        });
      } else {
        const reason = findUnusableReason(citeAuthorNorm, null, false, false);
        missingFromBibliography.push({
          raw: cite.raw,
          author: cite.author,
          year: null,
          possibleMatchTitle: null,
          ...(reason ? { reason } : {}),
        });
      }
      continue;
    }

    // Author-year styles (APA, Chicago, Harvard)
    const yearMatches = refMeta.filter((r) => {
      if (!matchesRefAuthorOrTitle(r)) return false;
      return cite.isUndated ? r.year === null : r.year === cite.year;
    });

    if (yearMatches.length > 0) {
      if (cite.yearSuffix) {
        const exactSuffix = yearMatches.find((r) => r.yearSuffix === cite.yearSuffix);
        if (exactSuffix) {
          totalInText++;
          countMap.get(exactSuffix.item.id)!.count++;
          continue;
        }
        // Preserve CC-032: single non-disambiguated ref still matches suffixed citation
        const nonSibling = yearMatches.find((r) => !r.hasSuffixSiblings);
        if (nonSibling) {
          totalInText++;
          countMap.get(nonSibling.item.id)!.count++;
          continue;
        }
        // Wrong suffix when disambiguated siblings exist -> near-match warning
        totalInText++;
        const nearSibling = yearMatches[0];
        countMap.get(nearSibling.item.id)!.possible++;
        missingFromBibliography.push({
          raw: cite.raw,
          author: cite.author,
          year: cite.year,
          possibleMatchTitle: nearSibling.title,
        });
        continue;
      }

      // Bare citation when disambiguated siblings exist (e.g. (He et al., 2015) with 2015a/2015b)
      if (yearMatches.some((r) => r.hasSuffixSiblings)) {
        totalInText++;
        const nearSibling = yearMatches[0];
        countMap.get(nearSibling.item.id)!.possible++;
        missingFromBibliography.push({
          raw: cite.raw,
          author: cite.author,
          year: cite.year,
          possibleMatchTitle: nearSibling.title,
        });
        continue;
      }

      totalInText++;
      countMap.get(yearMatches[0].item.id)!.count++;
      continue;
    }

    const possibleHit = findNearMatch(citeAuthorNorm, cite.year, Boolean(cite.isUndated), true);
    if (possibleHit) {
      totalInText++;
      countMap.get(possibleHit.item.id)!.possible++;
      missingFromBibliography.push({
        raw: cite.raw,
        author: cite.author,
        year: cite.year,
        possibleMatchTitle: possibleHit.title,
      });
      continue;
    }

    const reason = findUnusableReason(citeAuthorNorm, cite.year, Boolean(cite.isUndated), true);
    if (cite.isCommaTwoAuthor && !reason) {
      // Avoid prose false positives like (Seattle, Washington, 2020)
      continue;
    }

    totalInText++;
    missingFromBibliography.push({
      raw: cite.raw,
      author: cite.author,
      year: cite.year,
      possibleMatchTitle: null,
      ...(reason ? { reason } : {}),
    });
  }

  const matchedReferences: MatchedReferenceSummary[] = [];
  const uncitedReferences: UncitedReferenceItem[] = [];

  for (const r of refMeta) {
    const counts = countMap.get(r.item.id)!;
    if (counts.count > 0 || counts.possible > 0) {
      matchedReferences.push({
        citationId: r.item.id,
        title: r.title,
        position: r.item.position,
        count: counts.count,
        possibleMatches: counts.possible,
      });
    } else {
      uncitedReferences.push({
        citationId: r.item.id,
        title: r.title,
        position: r.item.position,
      });
    }
  }

  return {
    totalInText,
    matchedReferences,
    missingFromBibliography,
    uncitedReferences,
  };
}
