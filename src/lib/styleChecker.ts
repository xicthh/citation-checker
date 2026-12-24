import {
  ALL_CITATION_STYLES,
  type CitationResult,
  type CitationStyle,
  type DetectedFormat,
  type FormatStatus,
  type InTextMeta,
  type InTextVariant,
  type ParsedCitation,
  type ProviderCandidate,
  type ReferenceListFormat,
  type SortMode,
  type SourceType,
} from "../types";
import { isLikelyOrganizationName, looksLikeUninvertedPersonalName } from "./orgNames";
import { parseCitations } from "./parser";

export const CITATION_STYLE_LABELS: Record<CitationStyle, string> = {
  apa: "APA (7th)",
  mla: "MLA (9th)",
  chicago: "Chicago (17th)",
  ieee: "IEEE",
  ama: "AMA (11th)",
  harvard: "Harvard",
};

export function normalizeCitationStyle(input: unknown): CitationStyle {
  if (
    typeof input === "string" &&
    (ALL_CITATION_STYLES as readonly string[]).includes(input.toLowerCase())
  ) {
    return input.toLowerCase() as CitationStyle;
  }
  return "apa";
}

export function parseCitationStyle(input: unknown): CitationStyle | null {
  if (typeof input !== "string") return null;
  const normalized = input.trim().toLowerCase();
  if (!normalized) return null;
  if ((ALL_CITATION_STYLES as readonly string[]).includes(normalized)) {
    return normalized as CitationStyle;
  }
  return null;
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

const MINOR_TITLE_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "into",
  "nor",
  "of",
  "on",
  "or",
  "over",
  "per",
  "the",
  "to",
  "via",
  "with",
]);

const KNOWN_ACRONYMS = new Set([
  "AI",
  "ML",
  "LLM",
  "NLP",
  "DNA",
  "RNA",
  "MRNA",
  "CRISPR",
  "COVID",
  "SARS",
  "HIV",
  "USA",
  "UK",
  "EU",
  "WHO",
  "UN",
  "IEEE",
  "ACM",
  "APA",
  "MLA",
  "AMA",
  "PDF",
  "API",
  "GPU",
  "CPU",
  "SQL",
  "HTTP",
  "HTTPS",
  "URL",
  "DOI",
  "ISBN",
  "PMID",
  "PCR",
  "MRI",
  "ECG",
]);

const PRESERVED_AUTHOR_ACRONYMS = new Set([
  "WHO",
  "UN",
  "IEEE",
  "ACM",
  "NASA",
  "CDC",
  "NIH",
  "FDA",
  "UNESCO",
  "ISO",
  "NIST",
  "OECD",
  "NATO",
  "CERN",
  "MIT",
  "IBM",
  "APA",
  "MLA",
  "AMA",
  "USA",
  "UK",
  "EU",
  "NOAA",
  "EPA",
  "NSF",
  "DARPA",
  "UNICEF",
  "WTO",
  "IMF",
]);

function titleCaseAuthorSegment(seg: string, isSurname: boolean): string {
  if (!seg) return seg;
  if (isSurname && seg.length >= 4 && /^MC[\p{Lu}]/u.test(seg)) {
    return "Mc" + seg[2].toUpperCase() + seg.slice(3).toLowerCase();
  }
  return seg[0].toUpperCase() + seg.slice(1).toLowerCase();
}

export function normalizeAuthorTokenCase(raw: string, isSurname = true): string {
  if (!raw || /\p{Ll}/u.test(raw)) return raw;
  if (raw.length === 1 || PRESERVED_AUTHOR_ACRONYMS.has(raw.toUpperCase())) return raw;

  const words = raw.split(/\s+/);
  return words
    .map((w, idx) => {
      if (!w) return w;
      if (w.length === 1 || PRESERVED_AUTHOR_ACRONYMS.has(w.toUpperCase())) return w;
      if (
        isSurname &&
        words.length > 1 &&
        idx < words.length - 1 &&
        SURNAME_PARTICLES.has(w.toLowerCase())
      ) {
        return w.toLowerCase();
      }
      return w
        .split(/([-''’])/)
        .map((part) => (part === "-" || part === "'" || part === "’" ? part : titleCaseAuthorSegment(part, isSurname)))
        .join("");
    })
    .join(" ");
}

function isPreservedToken(word: string): boolean {
  const bare = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
  if (!bare) return false;
  if (KNOWN_ACRONYMS.has(bare.toUpperCase()) && bare === bare.toUpperCase()) return true;
  if (/^[A-Z0-9-]{2,}$/.test(bare) && /[A-Z]/.test(bare) && !/[a-z]/.test(bare)) return true;
  // Mixed-case proper/brand terms like "PubMed", "iPhone", "eQTL", "CAS9"
  if (/^[a-z][A-Z]/.test(bare) || /[a-z][A-Z]/.test(bare)) return true;
  return false;
}

export function toSentenceCase(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return "";
  const words = trimmed.split(/\s+/);
  let capitalizeNext = true;

  return words
    .map((word, idx) => {
      if (isPreservedToken(word)) {
        capitalizeNext = /[:?!]$/.test(word);
        return word;
      }

      const out = capitalizeNext
        ? word.toLowerCase().replace(/[a-zà-ÿ]/, (ch) => ch.toUpperCase())
        : word.toLowerCase();

      capitalizeNext = /[:?!]$/.test(word);
      if (idx === 0 && !capitalizeNext && /^[a-z]/.test(out)) {
        return out[0].toUpperCase() + out.slice(1);
      }
      return out;
    })
    .join(" ");
}

export function toTitleCase(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return "";
  const words = trimmed.split(/\s+/);
  let capitalizeNext = true;

  return words
    .map((word, idx) => {
      const isLast = idx === words.length - 1;
      if (isPreservedToken(word)) {
        capitalizeNext = /[:?!-]$/.test(word);
        return word;
      }
      const lower = word.toLowerCase();
      const bare = lower.replace(/^[^a-z]+|[^a-z]+$/g, "");
      const shouldCap = capitalizeNext || isLast || !MINOR_TITLE_WORDS.has(bare);
      capitalizeNext = /[:?!]$/.test(word);
      if (!shouldCap) return lower;
      return lower.replace(/[a-zà-ÿ]/, (ch) => ch.toUpperCase());
    })
    .join(" ");
}

function stripEndPeriodOnly(value: string): string {
  return value.trim().replace(/\.+$/, "");
}

function appendPunct(text: string, punct: "." | ","): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (/[?!]$/.test(trimmed)) return trimmed;
  if (trimmed.endsWith(punct)) return trimmed;
  return `${trimmed.replace(/[.,;]+$/, "")}${punct}`;
}

function cleanEntryForStyleCheck(rawText: string, style: CitationStyle): string {
  let text = rawText.trim().replace(/\s+/g, " ");
  if (style !== "ieee") {
    text = text.replace(/^(?:[-*+]|\d+[.)]|\[\d+\])\s+/, "").trim();
  } else {
    text = text.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim();
  }
  return text;
}

function normalizeQuotes(text: string): string {
  return text.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
}

function getAuthorPrefix(text: string): string {
  const yearMatch = text.match(/\(?\b(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,24})?\)?|\(n\.d\.\)|\(in press\)/i);
  if (yearMatch && yearMatch.index !== undefined && yearMatch.index > 0) {
    return text.slice(0, yearMatch.index).trim();
  }
  const quoteIdx = text.indexOf('"');
  if (quoteIdx > 0) return text.slice(0, quoteIdx).trim();
  const dotIdx = text.indexOf(". ");
  if (dotIdx > 0) return text.slice(0, dotIdx + 1).trim();
  return text.slice(0, 80).trim();
}

function endsWithUrlOrDoi(text: string): boolean {
  return /(?:https?:\/\/\S+|doi:\s*10\.\d{4,9}\/\S+|10\.\d{4,9}\/\S+)$/i.test(text);
}

function hasDoubleQuotedTitle(text: string): boolean {
  return /"[^"]{4,}"/.test(text);
}

function hasApaYearAfterAuthor(text: string): boolean {
  return /^[^"]{2,2000}?\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,24})?|n\.d\.|in press)\s*\)/i.test(
    text
  );
}

function hasLegacyDoi(text: string): boolean {
  return /\bdoi:\s*10\.\d{4,9}\//i.test(text) || /http:\/\/(?:dx\.)?doi\.org\//i.test(text);
}

function hasHttpsDoi(text: string): boolean {
  return /https:\/\/doi\.org\/10\.\d{4,9}\//i.test(text);
}

function startsWithAuthorSurname(prefix: string): boolean {
  // Accept uppercase, accented capitals, lowercase surname particles ("de Vries,", "van der Berg,", "d'Aquino,")
  return /^(?:(?:de|del|della|der|den|di|da|dos|das|du|la|le|van|von|al|el|d'|l')\s*)*[A-Za-zÀ-ÿ][^\s,]*,/i.test(
    prefix
  );
}

export interface StyleCheckResult {
  formatStatus: FormatStatus;
  formatIssues: string[];
}

export function checkCitationFormatting(
  parsed: ParsedCitation,
  style: CitationStyle,
  detectedFormat: DetectedFormat
): StyleCheckResult {
  if (
    detectedFormat === "bibtex" ||
    detectedFormat === "ris" ||
    parsed.rawText.trim().startsWith("@") ||
    /^TY\s{1,3}-/im.test(parsed.rawText.trim())
  ) {
    return { formatStatus: "not_applicable", formatIssues: [] };
  }

  const text = normalizeQuotes(cleanEntryForStyleCheck(parsed.rawText, style));
  if (!text) {
    return { formatStatus: "issues", formatIssues: ["Empty citation entry."] };
  }

  const sourceType: SourceType = parsed.sourceType || "journal";
  const isQuoteTitleType = sourceType === "journal" || sourceType === "chapter" || sourceType === "conference";

  const issues: string[] = [];
  const authorPrefix = getAuthorPrefix(text);
  const yearPresent = /\b(?:1[4-9]\d{2}|20\d{2})[a-z]?\b|\bn\.d\.\b|\bin press\b/i.test(text);
  const hasUrlEnd = endsWithUrlOrDoi(text);

  switch (style) {
    case "apa": {
      if (!hasApaYearAfterAuthor(text)) {
        issues.push(
          yearPresent
            ? "APA 7th places the year in parentheses immediately after the author list, e.g., Author, A. A. (2020)."
            : "Missing publication year in parentheses, e.g., (2020) or (n.d.)."
        );
      }
      // Only flag "and" inside author-initial lists (avoid corporate names like "National Heart and Lung Institute")
      if (/\b[A-Z]\.,?\s+and\s+[A-Za-zÀ-ÿ]/i.test(authorPrefix)) {
        issues.push("APA 7th reference entries use '&' (not 'and') before the final author.");
      }
      if (/\bet al\.?/i.test(authorPrefix)) {
        issues.push("APA 7th lists up to 20 authors in the reference list (do not use 'et al.' for ≤20 authors).");
      }
      if (/[A-Z]\.[A-Z]\./.test(authorPrefix)) {
        issues.push("APA 7th puts a space between author initials (e.g., 'G. C.', not 'G.C.').");
      }
      if (looksLikeUninvertedPersonalName(authorPrefix)) {
        issues.push("Start APA references with the author's surname followed by a comma and initials, e.g., Smith, J.");
      }
      if (hasDoubleQuotedTitle(text)) {
        issues.push("APA 7th does not wrap article or book titles in quotation marks.");
      }
      if (hasLegacyDoi(text)) {
        issues.push("Use the modern DOI URL format (https://doi.org/10.xxxx/...) instead of 'doi:' or 'http://dx.doi.org/'.");
      }
      if (/(?:https?:\/\/\S+|10\.\d{4,9}\/\S+)\.$/.test(text)) {
        issues.push("Do not put a period after a DOI or URL at the end of an APA 7th reference.");
      } else if (!hasUrlEnd && !/\.$/.test(text)) {
        issues.push("End the APA reference with a period (unless it ends with a DOI or URL).");
      }
      break;
    }

    case "mla": {
      if (hasApaYearAfterAuthor(text)) {
        issues.push("MLA 9th does not put the publication year in parentheses right after the author; place it near the end.");
      }
      if (/&/.test(authorPrefix) && !isLikelyOrganizationName(authorPrefix)) {
        issues.push("MLA 9th uses 'and' (not '&') between authors.");
      }
      if (looksLikeUninvertedPersonalName(authorPrefix)) {
        issues.push("Invert the first author's name in MLA style: Last Name, First Name.");
      }
      if (isQuoteTitleType && parsed.title && !hasDoubleQuotedTitle(text)) {
        issues.push('MLA 9th puts article and chapter titles in double quotation marks, e.g., "Title."');
      }
      if (/"\.\s/.test(text) || /"\.$/.test(text)) {
        issues.push('In MLA style, place the period inside the closing quotation marks (e.g., "Title.").');
      }
      if (/\bdoi:\s*10\./i.test(text) && !hasHttpsDoi(text)) {
        issues.push("MLA 9th prefers full DOI links formatted as https://doi.org/10.xxxx/...");
      }
      if (!/\.$/.test(text)) {
        issues.push("End the MLA Works Cited entry with a period.");
      }
      break;
    }

    case "chicago": {
      if (hasApaYearAfterAuthor(text)) {
        issues.push("Chicago 17th Bibliography places the year later in the entry without parentheses after the author.");
      }
      if (/&/.test(authorPrefix) && !isLikelyOrganizationName(authorPrefix)) {
        issues.push("Chicago Bibliography style uses 'and' (not '&') before the last author.");
      }
      if (looksLikeUninvertedPersonalName(authorPrefix)) {
        issues.push("Invert the first author's name in Chicago Bibliography style: Last Name, First Name.");
      }
      if (isQuoteTitleType && parsed.title && !hasDoubleQuotedTitle(text)) {
        issues.push('Chicago Bibliography puts article titles in double quotation marks, e.g., "Title."');
      }
      if (/"\.\s/.test(text) || /"\.$/.test(text)) {
        issues.push('In Chicago style, place the period inside the closing quotation marks (e.g., "Title.").');
      }
      if (hasLegacyDoi(text)) {
        issues.push("Chicago 17th recommends https://doi.org/10.xxxx/... instead of 'doi:' or 'http://dx.doi.org/'.");
      }
      if (!/\.$/.test(text)) {
        issues.push("End the Chicago Bibliography entry with a period.");
      }
      break;
    }

    case "ieee": {
      const hasBracketNumber = /^\[\d+\]\s+/.test(text);
      const body = text.replace(/^\[\d+\]\s+/, "");
      const ieeeAuthorPrefix = getAuthorPrefix(body);

      if (!hasBracketNumber) {
        issues.push("IEEE references start with a bracketed reference number, e.g., [1] J. Smith, ...");
      }
      if (startsWithAuthorSurname(body) && /^[A-Za-zÀ-ÿ''-]+,\s+[A-Z]\./.test(body)) {
        issues.push("IEEE places initials before the surname (e.g., A. B. Smith, not Smith, A. B.).");
      }
      if (/&/.test(ieeeAuthorPrefix) && !isLikelyOrganizationName(ieeeAuthorPrefix)) {
        issues.push("IEEE uses 'and' (not '&') before the final author.");
      }
      if (/^\s*[^"]{2,2000}?\(\s*(?:1[4-9]\d{2}|20\d{2})[a-z]?\s*\)/.test(body)) {
        issues.push("IEEE places the publication year near the end, not in parentheses right after the authors.");
      }
      if (isQuoteTitleType && !hasDoubleQuotedTitle(body)) {
        issues.push('IEEE wraps article titles in double quotation marks with a comma inside: "Title,"');
      } else if (/"\s*,/.test(body)) {
        issues.push('In IEEE style, put the comma inside the closing quotation mark: "Title,"');
      }
      if (!/\.$/.test(body)) {
        issues.push("End the IEEE reference with a period.");
      }
      break;
    }

    case "ama": {
      if (hasApaYearAfterAuthor(text)) {
        issues.push("AMA 11th does not place the year in parentheses after the authors; use 'Year;Vol(Issue):Pages.' after the journal.");
      }
      if (/^[A-Za-zÀ-ÿ''-]+,\s+[A-Z]\.?/.test(authorPrefix)) {
        issues.push("AMA omits the comma between surname and initials (use 'Smith JA', not 'Smith, J. A.').");
      }
      if (/\b[A-Z]\.\s*[A-Z]\./.test(authorPrefix) || /^[A-Za-zÀ-ÿ''-]+\s+[A-Z]\./.test(authorPrefix)) {
        issues.push("AMA does not use periods in author initials (e.g., 'LeCun Y, Bengio Y').");
      }
      if (/\s(&|and)\s/i.test(authorPrefix) && !isLikelyOrganizationName(authorPrefix)) {
        issues.push("AMA separates authors with commas only (no '&' or 'and' between authors).");
      }
      if (hasDoubleQuotedTitle(text)) {
        issues.push("AMA 11th does not put article titles in quotation marks.");
      }
      if (sourceType === "journal" && yearPresent && !/\b(?:1[4-9]\d{2}|20\d{2});/.test(text)) {
        issues.push("AMA journal citations follow the year with a semicolon, e.g., 2015;521(7553):436-444.");
      }
      if (hasHttpsDoi(text)) {
        issues.push("AMA 11th formats DOIs with the 'doi:' prefix (e.g., doi:10.1038/nature14539), not https://doi.org/.");
      }
      break;
    }

    case "harvard": {
      if (!hasApaYearAfterAuthor(text)) {
        issues.push(
          yearPresent
            ? "Harvard style places the year in parentheses right after the authors, e.g., Smith, J. (2020)"
            : "Missing publication year in parentheses, e.g., (2020)."
        );
      }
      if (looksLikeUninvertedPersonalName(authorPrefix)) {
        issues.push("Start Harvard references with the author's surname followed by a comma and initials (e.g., Smith, J.).");
      }
      if (hasDoubleQuotedTitle(text)) {
        issues.push("Harvard style uses single quotation marks ('Title') or plain italics rather than double quotes.");
      }
      if (sourceType === "web" && !/available at:/i.test(text)) {
        issues.push("Harvard web references usually include 'Available at: <URL> (Accessed: Date).'");
      }
      if (!hasUrlEnd && !/\.$/.test(text)) {
        issues.push("End the Harvard reference with a period.");
      }
      break;
    }
  }

  return {
    formatStatus: issues.length === 0 ? "valid" : "issues",
    formatIssues: issues,
  };
}

export interface NameParts {
  firstNames: string[];
  lastName: string;
  isOrganization?: boolean;
}

export function splitAuthorNames(rawAuthors: string[] | string | null): NameParts[] {
  if (!rawAuthors) return [];
  let list: string[];
  if (Array.isArray(rawAuthors)) {
    list = rawAuthors;
  } else {
    const trimmedAll = rawAuthors.trim().replace(/[,.\s]+$/, "").trim();
    if (!trimmedAll) return [];
    // Keep single organization names intact (e.g. "Food and Drug Administration", "Western Institute for Food Safety & Security")
    if (!trimmedAll.includes(";") && !/\b[A-Z]\.\s*/.test(trimmedAll) && isLikelyOrganizationName(trimmedAll)) {
      list = [trimmedAll];
    } else {
      list = rawAuthors
        .split(/(?<=\.),\s*(?:&\s*|and\s+)?|\s*(?:;| and |&)\s*/i)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  const hasAllCapsLongSurname = list.some((item) =>
    /[a-zà-ÿ].*\s+[A-ZÀ-Ÿ]{4,}(?:[,.\s]*$)/.test(item.trim())
  );

  const parsed: NameParts[] = [];
  for (const raw of list) {
    const cleaned = raw
      .trim()
      .replace(/\bet al\.?/i, "")
      .replace(/\b(?:Jr|Sr|II|III|IV)\.?$/i, "")
      .replace(/[,.\s]+$/, "")
      .trim();
    if (!cleaned) continue;

    // Organization / corporate author (keep uninverted)
    if (isLikelyOrganizationName(cleaned)) {
      parsed.push({ lastName: cleaned, firstNames: [], isOrganization: true });
      continue;
    }

    // "Last, First" format
    if (cleaned.includes(",")) {
      const [last, rest] = cleaned.split(",", 2).map((s) => s.trim());
      if (!last) continue;
      const firstNames = (rest ?? "")
        .split(/[\s.]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      parsed.push({ lastName: last, firstNames });
      continue;
    }

    // PubMed "Surname Initials" format (e.g., "Jinek M", "Modarelli GC", "van der Berg AB")
    const pubmedMatch = cleaned.match(/^(.+?)\s+([A-Z]{1,3})$/);
    if (!hasAllCapsLongSurname && pubmedMatch && /[a-zà-ÿ]/.test(pubmedMatch[1])) {
      const lastName = pubmedMatch[1].trim();
      const firstNames = pubmedMatch[2].split("");
      parsed.push({ lastName, firstNames });
      continue;
    }

    // "First Last" format (preserving surname particles like "van der Berg")
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      parsed.push({ lastName: parts[0], firstNames: [], isOrganization: true });
    } else {
      let splitIdx = parts.length - 1;
      while (splitIdx > 1 && SURNAME_PARTICLES.has(parts[splitIdx - 1].toLowerCase())) {
        splitIdx--;
      }
      const lastName = parts.slice(splitIdx).join(" ");
      const firstNames = parts
        .slice(0, splitIdx)
        .map((p) => p.replace(/\.+$/, ""))
        .filter(Boolean);
      parsed.push({ lastName, firstNames });
    }
  }
  return parsed;
}

function formatInitialToken(name: string, withDots: boolean): string {
  // Preserve hyphenated first names: "Jean-Luc" -> "J.-L." or "JL"
  if (name.includes("-")) {
    return name
      .split("-")
      .filter(Boolean)
      .map((part) => part[0].toUpperCase() + (withDots ? "." : ""))
      .join(withDots ? "-" : "");
  }
  return name[0].toUpperCase() + (withDots ? "." : "");
}

function toInitials(firstNames: string[], withDots: boolean, spaced: boolean): string {
  return firstNames.map((n) => formatInitialToken(n, withDots)).join(spaced ? " " : "");
}

function formatAuthorsForStyle(authors: NameParts[], style: CitationStyle): string {
  if (authors.length === 0) return "";

  const normAuthors: NameParts[] = authors.map((a) =>
    a.isOrganization
      ? {
          lastName: /\p{Ll}/u.test(a.lastName) ? a.lastName : normalizeAuthorTokenCase(a.lastName, false),
          firstNames: [],
          isOrganization: true,
        }
      : {
          lastName: normalizeAuthorTokenCase(a.lastName, true),
          firstNames: a.firstNames.map((n) => (n.length > 1 ? normalizeAuthorTokenCase(n, false) : n)),
        }
  );

  switch (style) {
    case "apa": {
      const formatOne = (a: NameParts) =>
        a.firstNames.length > 0 ? `${a.lastName}, ${toInitials(a.firstNames, true, true)}` : a.lastName;
      if (normAuthors.length === 1) return formatOne(normAuthors[0]);
      if (normAuthors.length <= 20) {
        const formatted = normAuthors.map(formatOne);
        return `${formatted.slice(0, -1).join(", ")}, & ${formatted[formatted.length - 1]}`;
      }
      const first19 = normAuthors.slice(0, 19).map(formatOne);
      const last = formatOne(normAuthors[normAuthors.length - 1]);
      return `${first19.join(", ")}, ... ${last}`;
    }

    case "harvard": {
      const formatOne = (a: NameParts) =>
        a.firstNames.length > 0 ? `${a.lastName}, ${toInitials(a.firstNames, true, false)}` : a.lastName;
      if (normAuthors.length === 1) return formatOne(normAuthors[0]);
      if (normAuthors.length > 3) return `${formatOne(normAuthors[0])} et al.`;
      const formatted = normAuthors.map(formatOne);
      return `${formatted.slice(0, -1).join(", ")} and ${formatted[formatted.length - 1]}`;
    }

    case "mla": {
      const first =
        normAuthors[0].firstNames.length > 0
          ? `${normAuthors[0].lastName}, ${normAuthors[0].firstNames.join(" ")}`
          : normAuthors[0].lastName;
      if (normAuthors.length === 1) return first;
      if (normAuthors.length >= 3) return `${first}, et al.`;
      const second =
        normAuthors[1].firstNames.length > 0
          ? `${normAuthors[1].firstNames.join(" ")} ${normAuthors[1].lastName}`
          : normAuthors[1].lastName;
      return `${first}, and ${second}`;
    }

    case "chicago": {
      // Chicago 17th Bibliography lists up to 10 authors; for 11+, list first 7 + et al.
      const formatFirst = (a: NameParts) =>
        a.firstNames.length > 0 ? `${a.lastName}, ${a.firstNames.join(" ")}` : a.lastName;
      const formatRest = (a: NameParts) =>
        a.firstNames.length > 0 ? `${a.firstNames.join(" ")} ${a.lastName}` : a.lastName;
      if (normAuthors.length === 1) return formatFirst(normAuthors[0]);
      if (normAuthors.length > 10) {
        return `${formatFirst(normAuthors[0])}, ${normAuthors.slice(1, 7).map(formatRest).join(", ")}, et al.`;
      }
      const rest = normAuthors.slice(1).map(formatRest);
      return `${formatFirst(normAuthors[0])}, ${rest.length === 1 ? `and ${rest[0]}` : `${rest.slice(0, -1).join(", ")}, and ${rest[rest.length - 1]}`}`;
    }

    case "ieee": {
      const formatOne = (a: NameParts) =>
        a.firstNames.length > 0 ? `${toInitials(a.firstNames, true, true)} ${a.lastName}` : a.lastName;
      if (normAuthors.length === 1) return formatOne(normAuthors[0]);
      if (normAuthors.length > 6) return `${formatOne(normAuthors[0])} et al.`;
      const formatted = normAuthors.map(formatOne);
      if (formatted.length === 2) return `${formatted[0]} and ${formatted[1]}`;
      return `${formatted.slice(0, -1).join(", ")}, and ${formatted[formatted.length - 1]}`;
    }

    case "ama": {
      const formatOne = (a: NameParts) =>
        a.firstNames.length > 0 ? `${a.lastName} ${toInitials(a.firstNames, false, false)}` : a.lastName;
      if (normAuthors.length > 6) {
        return `${normAuthors.slice(0, 3).map(formatOne).join(", ")}, et al.`;
      }
      return normAuthors.map(formatOne).join(", ");
    }
  }
}

interface CitationParts {
  authorStr: string;
  yearStr: string;
  titleFormatted: string;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
  edition: string;
  isbn: string;
  doi: string;
  url: string;
  accessDate: string;
  sourceType: SourceType;
}

function buildCitationParts(
  parsed: ParsedCitation,
  candidate: ProviderCandidate | null,
  style: CitationStyle,
  yearSuffix = ""
): CitationParts | null {
  const rawTitle = stripEndPeriodOnly(candidate?.title || parsed.title || "");
  const authorsRaw =
    candidate && candidate.authors.length > 0 ? candidate.authors : parsed.authors;
  const authors = splitAuthorNames(authorsRaw);
  if (!rawTitle && authors.length === 0) return null;

  const sourceType: SourceType =
    candidate?.sourceType && candidate.sourceType !== "other"
      ? candidate.sourceType
      : parsed.sourceType || "journal";

  const titleFormatted =
    style === "apa" || style === "ama" || style === "harvard"
      ? toSentenceCase(rawTitle)
      : toTitleCase(rawTitle);

  const year = candidate?.year ?? parsed.year;
  const yearStr = year ? `${year}${yearSuffix}` : "n.d.";
  const doi = (candidate?.doi || parsed.doi || "").trim().toLowerCase();
  const url =
    doi
      ? `https://doi.org/${doi}`
      : candidate?.url ||
        parsed.url ||
        (candidate?.arxivId || parsed.arxivId
          ? `https://arxiv.org/abs/${candidate?.arxivId || parsed.arxivId}`
          : "");

  return {
    authorStr: formatAuthorsForStyle(authors, style),
    yearStr,
    titleFormatted,
    venue: stripEndPeriodOnly(candidate?.venue || parsed.venue || ""),
    volume: (candidate?.volume || parsed.volume || "").trim(),
    issue: (candidate?.issue || parsed.issue || "").trim(),
    pages: (candidate?.pages || parsed.pages || "").trim(),
    publisher: stripEndPeriodOnly(candidate?.publisher || parsed.publisher || ""),
    edition: (candidate?.edition || parsed.edition || "").trim(),
    isbn: (candidate?.isbn || parsed.isbn || "").trim(),
    doi,
    url,
    accessDate: (parsed.accessDate || "").trim(),
    sourceType,
  };
}

interface FormattedSegment {
  text: string;
  italic?: boolean;
  href?: string;
}

function buildSegments(parts: CitationParts, style: CitationStyle, index: number): FormattedSegment[] {
  const segs: FormattedSegment[] = [];
  const push = (text: string, italic = false, href?: string) => {
    if (!text) return;
    segs.push({ text, italic, href });
  };

  const isBookLike = parts.sourceType === "book" || parts.sourceType === "thesis";
  const doiHref = parts.doi ? `https://doi.org/${parts.doi}` : parts.url;
  const doiPlain = parts.doi ? `doi:${parts.doi}` : parts.url;

  switch (style) {
    case "apa": {
      if (parts.authorStr) push(`${parts.authorStr.replace(/\.$/, "")}. `);
      push(`(${parts.yearStr}). `);
      if (parts.titleFormatted) {
        if (isBookLike) {
          push(parts.titleFormatted, true);
          push(parts.edition ? ` (${parts.edition} ed.). ` : ". ");
        } else {
          push(`${appendPunct(parts.titleFormatted, ".")} `);
        }
      }
      if (parts.venue && !isBookLike) {
        push(parts.venue, true);
        if (parts.volume) {
          push(", ");
          push(parts.volume, true);
          if (parts.issue) push(`(${parts.issue})`);
        }
        if (parts.pages) push(`, ${parts.pages}`);
        push(". ");
      } else if (parts.publisher) {
        push(`${parts.publisher}. `);
      }
      if (doiHref) push(doiHref, false, doiHref);
      break;
    }

    case "mla": {
      if (parts.authorStr) push(`${parts.authorStr.replace(/\.$/, "")}. `);
      if (parts.titleFormatted) {
        if (isBookLike) {
          push(parts.titleFormatted, true);
          push(". ");
        } else {
          push(`"${appendPunct(parts.titleFormatted, ".")}" `);
        }
      }
      if (parts.venue && !isBookLike) {
        push(parts.venue, true);
        if (parts.volume) push(`, vol. ${parts.volume}`);
        if (parts.issue) push(`, no. ${parts.issue}`);
        push(`, ${parts.yearStr}`);
        if (parts.pages) push(`, pp. ${parts.pages}`);
        push(". ");
      } else {
        if (parts.publisher) push(`${parts.publisher}, `);
        push(`${parts.yearStr}. `);
      }
      if (doiHref) {
        push(doiHref, false, doiHref);
        push(".");
      }
      break;
    }

    case "chicago": {
      if (parts.authorStr) push(`${parts.authorStr.replace(/\.$/, "")}. `);
      if (parts.titleFormatted) {
        if (isBookLike) {
          push(parts.titleFormatted, true);
          push(". ");
        } else {
          push(`"${appendPunct(parts.titleFormatted, ".")}" `);
        }
      }
      if (parts.venue && !isBookLike) {
        push(parts.venue, true);
        if (parts.volume) push(` ${parts.volume}`);
        if (parts.issue) push(`, no. ${parts.issue}`);
        push(` (${parts.yearStr})`);
        if (parts.pages) push(`: ${parts.pages}`);
        push(". ");
      } else {
        if (parts.publisher) push(`${parts.publisher}, `);
        push(`${parts.yearStr}. `);
      }
      if (doiHref) {
        push(doiHref, false, doiHref);
        push(".");
      }
      break;
    }

    case "ieee": {
      push(`[${index + 1}] `);
      if (parts.authorStr) push(`${parts.authorStr}, `);
      if (parts.titleFormatted) {
        if (isBookLike) {
          push(parts.titleFormatted, true);
          push(". ");
        } else {
          push(`"${appendPunct(parts.titleFormatted, ",")}" `);
        }
      }
      if (parts.venue && !isBookLike) {
        push(parts.venue, true);
        if (parts.volume) push(`, vol. ${parts.volume}`);
        if (parts.issue) push(`, no. ${parts.issue}`);
        if (parts.pages) push(`, pp. ${parts.pages}`);
        push(`, ${parts.yearStr}`);
      } else {
        if (parts.publisher) push(`${parts.publisher}, `);
        push(parts.yearStr);
      }
      if (doiPlain) {
        push(`, ${doiPlain}`);
      }
      push(".");
      break;
    }

    case "ama": {
      if (parts.authorStr) push(`${parts.authorStr.replace(/\.$/, "")}. `);
      if (parts.titleFormatted) {
        if (isBookLike) {
          push(parts.titleFormatted, true);
          push(". ");
        } else {
          push(`${appendPunct(parts.titleFormatted, ".")} `);
        }
      }
      if (parts.venue && !isBookLike) {
        push(`${parts.venue}. `, true);
        push(parts.yearStr);
        if (parts.volume) {
          push(`;${parts.volume}`);
          if (parts.issue) push(`(${parts.issue})`);
          if (parts.pages) push(`:${parts.pages}`);
        } else {
          push(";");
        }
        push(". ");
      } else {
        if (parts.publisher) push(`${parts.publisher}; `);
        push(`${parts.yearStr}. `);
      }
      if (doiPlain) push(doiPlain, false, doiHref || undefined);
      break;
    }

    case "harvard": {
      if (parts.authorStr) push(`${parts.authorStr} `);
      push(`(${parts.yearStr}) `);
      if (parts.titleFormatted) {
        if (isBookLike) {
          push(parts.titleFormatted, true);
          push(". ");
        } else {
          push(`'${parts.titleFormatted}', `);
        }
      }
      if (parts.venue && !isBookLike) {
        push(parts.venue, true);
        if (parts.volume) {
          push(`, ${parts.volume}`);
          if (parts.issue) push(`(${parts.issue})`);
        }
        if (parts.pages) push(`, pp. ${parts.pages}`);
        push(". ");
      } else if (parts.publisher) {
        push(`${parts.publisher}. `);
      }
      if (parts.sourceType === "web" && parts.url) {
        push("Available at: ");
        push(parts.url, false, parts.url);
        if (parts.accessDate) push(` (Accessed: ${parts.accessDate})`);
        push(".");
      } else if (doiHref) {
        push(doiHref, false, doiHref);
      }
      break;
    }
  }

  return segs;
}

function segmentsToPlainText(segs: FormattedSegment[]): string {
  return segs.map((s) => s.text).join("").replace(/\s+/g, " ").trim();
}

function segmentsToMarkdown(segs: FormattedSegment[]): string {
  return segs
    .map((s) => {
      if (s.href && /^https?:\/\//i.test(s.href)) {
        return `[${s.text}](${s.href})`;
      }
      if (s.italic) {
        const trimmed = s.text.trim();
        const lead = s.text.startsWith(" ") ? " " : "";
        const trail = s.text.endsWith(" ") ? " " : "";
        return trimmed ? `${lead}*${trimmed}*${trail}` : s.text;
      }
      return s.text;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function segmentsToHtml(segs: FormattedSegment[]): string {
  const inner = segs
    .map((s) => {
      const escaped = escapeHtml(s.text);
      if (s.href && /^https?:\/\//i.test(s.href)) {
        return `<a href="${escapeHtml(s.href)}">${escaped}</a>`;
      }
      if (s.italic) return `<i>${escaped}</i>`;
      return escaped;
    })
    .join("")
    .trim();
  return `<p style="padding-left:2em;text-indent:-2em;margin:0 0 1em 0;line-height:1.6;">${inner}</p>`;
}

function escapeRtf(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 32;
    if (ch === "\\" || ch === "{" || ch === "}") {
      out += `\\${ch}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code <= 0x7fff) {
      out += `\\u${code}?`;
    } else if (code <= 0xffff) {
      out += `\\u${code - 0x10000}?`;
    } else {
      out += "?";
    }
  }
  return out;
}

function segmentsToRtf(segs: FormattedSegment[]): string {
  const body = segs
    .map((s) => {
      const text = escapeRtf(s.text);
      return s.italic ? `\\i ${text}\\i0 ` : text;
    })
    .join("")
    .trim();
  return `\\pard\\li720\\fi-720\\sa200\\sl360\\slmult1 ${body}\\par`;
}

export function formatCitationSuggestion(
  parsed: ParsedCitation,
  candidate: ProviderCandidate | null,
  style: CitationStyle,
  index = 0
): string | null {
  const parts = buildCitationParts(parsed, candidate, style);
  if (!parts) return null;
  return segmentsToPlainText(buildSegments(parts, style, index));
}

const KEY_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "at",
  "by",
  "for",
  "from",
  "in",
  "is",
  "of",
  "on",
  "the",
  "to",
  "with",
]);

function toAsciiSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function escapeBibtexValue(value: string): string {
  return value
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([%&$#_])/g, "\\$1");
}

function getEffectiveParsedAndCandidate(item: CitationResult): {
  parsed: ParsedCitation;
  candidate: ProviderCandidate | null;
} {
  const needsFallback =
    (!item.matchedVolume || !item.matchedIssue || !item.matchedPages || !item.matchedPublisher || !item.matchedEdition) &&
    Boolean(item.rawText?.trim());
  const reparsed = needsFallback ? parseCitations(item.rawText, "auto").citations[0] : undefined;

  const parsed: ParsedCitation = {
    position: item.position,
    rawText: item.rawText,
    sourceType: item.sourceType || "journal",
    title: item.parsedTitle,
    authors: item.parsedAuthors,
    year: item.parsedYear,
    venue: item.parsedVenue,
    volume: item.matchedVolume || reparsed?.volume || null,
    issue: item.matchedIssue || reparsed?.issue || null,
    pages: item.matchedPages || reparsed?.pages || null,
    publisher: item.matchedPublisher || reparsed?.publisher || null,
    edition: item.matchedEdition || reparsed?.edition || null,
    isbn: item.parsedIsbn,
    url: item.parsedUrl,
    accessDate: item.accessDate || reparsed?.accessDate || null,
    doi: item.parsedDoi,
    arxivId: item.parsedArxivId,
    pmid: item.parsedPmid,
  };
  const doi = extractDoiFromCitation(item);
  const candidate: ProviderCandidate | null =
    item.matchedTitle ||
    item.matchedAuthors ||
    item.matchedYear ||
    item.matchedVenue ||
    item.matchedUrl ||
    item.matchedDoi
      ? {
          provider: item.provider ?? "crossref",
          sourceType: item.sourceType || "journal",
          title: item.matchedTitle || item.parsedTitle || "",
          authors: item.matchedAuthors
            ? item.matchedAuthors
                .split(/\s*;\s*/)
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
          year: item.matchedYear,
          venue: item.matchedVenue,
          volume: item.matchedVolume,
          issue: item.matchedIssue,
          pages: item.matchedPages,
          publisher: item.matchedPublisher,
          edition: item.matchedEdition,
          isbn: item.matchedIsbn,
          url: item.matchedUrl,
          doi,
          arxivId: item.matchedArxivId || item.parsedArxivId,
          pmid: item.matchedPmid || item.parsedPmid,
          retracted: item.status === "retracted",
        }
      : null;

  return { parsed, candidate };
}

export function extractDoiFromCitation(item: CitationResult): string | null {
  if (item.matchedDoi) return item.matchedDoi.trim().toLowerCase();
  if (item.matchedUrl) {
    const match = item.matchedUrl.match(/doi\.org\/(10\.\d{4,9}\/(?:[^\s?#()]|\([^\s?#()]+\))+)/i);
    if (match) {
      return match[1].replace(/[.,;\]]+$/, "").toLowerCase();
    }
  }
  if (item.parsedDoi) {
    return item.parsedDoi
      .trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .replace(/[.,;\]]+$/, "")
      .toLowerCase();
  }
  return null;
}

function getEffectiveFields(item: CitationResult) {
  const needsFallback =
    (!item.matchedVolume || !item.matchedIssue || !item.matchedPages || !item.matchedPublisher || !item.matchedEdition) &&
    Boolean(item.rawText?.trim());
  const reparsed = needsFallback ? parseCitations(item.rawText, "auto").citations[0] : undefined;

  const title = stripEndPeriodOnly(item.matchedTitle || item.parsedTitle || "");
  const authors = splitAuthorNames(item.matchedAuthors || item.parsedAuthors);
  const year = item.matchedYear ?? item.parsedYear;
  const venue = stripEndPeriodOnly(item.matchedVenue || item.parsedVenue || "");
  const volume = item.matchedVolume || reparsed?.volume || null;
  const issue = item.matchedIssue || reparsed?.issue || null;
  const pages = item.matchedPages || reparsed?.pages || null;
  const publisher = item.matchedPublisher || reparsed?.publisher || null;
  const edition = item.matchedEdition || reparsed?.edition || null;
  const isbn = item.matchedIsbn || item.parsedIsbn || null;
  const doi = extractDoiFromCitation(item);
  const arxivId = (item.matchedArxivId || item.parsedArxivId || "").trim() || null;
  const pmid = (item.matchedPmid || item.parsedPmid || "").trim() || null;
  const url =
    doi
      ? `https://doi.org/${doi}`
      : item.matchedUrl ||
        item.parsedUrl ||
        (arxivId ? `https://arxiv.org/abs/${arxivId}` : null);
  return {
    sourceType: item.sourceType || "journal",
    title,
    authors,
    year,
    venue,
    volume,
    issue,
    pages,
    publisher,
    edition,
    isbn,
    doi,
    arxivId,
    pmid,
    url,
    accessDate: item.accessDate || reparsed?.accessDate || null,
  };
}

function buildBibtexKey(
  authors: NameParts[],
  year: number | null,
  title: string,
  usedKeys: Set<string>
): string {
  const firstAuthor = authors[0]?.lastName ? toAsciiSlug(authors[0].lastName) : "ref";
  const yearPart = year ? String(year) : "nd";
  const titleWords = title
    .split(/\s+/)
    .map(toAsciiSlug)
    .filter((w) => w.length > 0 && !KEY_STOP_WORDS.has(w));
  const titleWord = titleWords[0] || "work";
  const baseKey = `${firstAuthor || "ref"}${yearPart}${titleWord}`;

  if (!usedKeys.has(baseKey)) {
    usedKeys.add(baseKey);
    return baseKey;
  }

  let suffixCode = 97;
  while (suffixCode <= 122) {
    const candidateKey = `${baseKey}${String.fromCharCode(suffixCode)}`;
    if (!usedKeys.has(candidateKey)) {
      usedKeys.add(candidateKey);
      return candidateKey;
    }
    suffixCode++;
  }

  let num = 2;
  while (usedKeys.has(`${baseKey}${num}`)) num++;
  const fallbackKey = `${baseKey}${num}`;
  usedKeys.add(fallbackKey);
  return fallbackKey;
}

function mapSourceTypeToBibtex(sourceType: SourceType, isArxivOnly: boolean): string {
  if (isArxivOnly) return "misc";
  switch (sourceType) {
    case "book":
      return "book";
    case "chapter":
      return "incollection";
    case "conference":
      return "inproceedings";
    case "thesis":
      return "phdthesis";
    case "web":
    case "preprint":
    case "other":
      return "misc";
    case "journal":
    default:
      return "article";
  }
}

export function formatBibtexEntry(item: CitationResult, usedKeys: Set<string>): string {
  const f = getEffectiveFields(item);
  const isArxivOnly = Boolean(f.arxivId) && (!f.venue || f.venue.toLowerCase() === "arxiv");
  const entryType = mapSourceTypeToBibtex(f.sourceType, isArxivOnly);
  const key = buildBibtexKey(f.authors, f.year, f.title, usedKeys);

  const fields: string[] = [];
  if (f.title) fields.push(`  title = {${escapeBibtexValue(f.title)}}`);
  if (f.authors.length > 0) {
    const bibAuthors = f.authors
      .map((a) => {
        if (a.isOrganization || (a.firstNames.length === 0 && /\s/.test(a.lastName))) {
          return `{${escapeBibtexValue(a.lastName)}}`;
        }
        return a.firstNames.length > 0
          ? `${escapeBibtexValue(a.lastName)}, ${escapeBibtexValue(a.firstNames.join(" "))}`
          : escapeBibtexValue(a.lastName);
      })
      .join(" and ");
    fields.push(`  author = {${bibAuthors}}`);
  }
  if (f.year) fields.push(`  year = {${f.year}}`);
  if (f.venue && !isArxivOnly) {
    const fieldName =
      entryType === "inproceedings" || entryType === "incollection" ? "booktitle" : "journal";
    fields.push(`  ${fieldName} = {${escapeBibtexValue(f.venue)}}`);
  }
  if (f.volume) fields.push(`  volume = {${escapeBibtexValue(f.volume)}}`);
  if (f.issue) fields.push(`  number = {${escapeBibtexValue(f.issue)}}`);
  if (f.pages) fields.push(`  pages = {${escapeBibtexValue(f.pages.replace(/-/g, "--"))}}`);
  if (f.publisher) fields.push(`  publisher = {${escapeBibtexValue(f.publisher)}}`);
  if (f.edition) fields.push(`  edition = {${escapeBibtexValue(f.edition)}}`);
  if (f.isbn) fields.push(`  isbn = {${f.isbn}}`);
  if (f.doi) fields.push(`  doi = {${f.doi}}`);
  if (f.pmid) fields.push(`  pmid = {${f.pmid}}`);
  if (f.arxivId) {
    fields.push(`  eprint = {${f.arxivId}}`);
    fields.push(`  archivePrefix = {arXiv}`);
  }
  if (f.accessDate) fields.push(`  urldate = {${escapeBibtexValue(f.accessDate)}}`);
  if (!f.doi && f.url) fields.push(`  url = {${f.url}}`);

  return [`@${entryType}{${key},`, fields.join(",\n"), "}"].filter(Boolean).join("\n");
}

function mapSourceTypeToRis(sourceType: SourceType): string {
  switch (sourceType) {
    case "journal":
      return "JOUR";
    case "book":
      return "BOOK";
    case "chapter":
      return "CHAP";
    case "conference":
      return "CONF";
    case "thesis":
      return "THES";
    case "web":
      return "ELEC";
    case "preprint":
    case "other":
    default:
      return "GEN";
  }
}

export function formatRisEntry(item: CitationResult): string {
  const f = getEffectiveFields(item);
  const lines: string[] = [`TY  - ${mapSourceTypeToRis(f.sourceType)}`];
  for (const author of f.authors) {
    const name =
      author.firstNames.length > 0
        ? `${author.lastName}, ${author.firstNames.join(" ")}`
        : author.lastName;
    lines.push(`AU  - ${name}`);
  }
  if (f.title) lines.push(`TI  - ${f.title}`);
  if (f.venue) lines.push(`JO  - ${f.venue}`);
  if (f.year) lines.push(`PY  - ${f.year}`);
  if (f.volume) lines.push(`VL  - ${f.volume}`);
  if (f.issue) lines.push(`IS  - ${f.issue}`);
  if (f.pages) {
    const [sp, ep] = f.pages.split(/[-–]+/);
    if (sp) lines.push(`SP  - ${sp.trim()}`);
    if (ep) lines.push(`EP  - ${ep.trim()}`);
  }
  if (f.publisher) lines.push(`PB  - ${f.publisher}`);
  if (f.isbn) lines.push(`SN  - ${f.isbn}`);
  if (f.doi) lines.push(`DO  - ${f.doi}`);
  if (f.url) lines.push(`UR  - ${f.url}`);
  lines.push("ER  - ");
  return lines.join("\n");
}

const SUPERSCRIPT_DIGITS = ["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"];

function toSuperscript(num: number): string {
  return String(num)
    .split("")
    .map((ch) => SUPERSCRIPT_DIGITS[Number.parseInt(ch, 10)] ?? ch)
    .join("");
}

function buildShortTitle(rawTitle: string | null | undefined): string | null {
  if (!rawTitle) return null;
  const cleaned = rawTitle
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/[.,;:!?]+$/, "")
    .trim();
  if (!cleaned) return null;
  const words = cleaned.split(/\s+/).slice(0, 4).join(" ");
  let shortened = words.length > 36 ? words.slice(0, 36).replace(/\s+\S*$/, "") : words;
  shortened = shortened.replace(/[.,;:!?\-]+$/, "").trim();
  return shortened || null;
}

function cleanPageInput(page?: string): { text: string; isRange: boolean } {
  const raw = (page ?? "")
    .trim()
    .replace(/^pp?\.\s*/i, "")
    .replace(/^[,\s]+|[,;\s]+$/g, "")
    .trim();
  if (!raw) return { text: "", isRange: false };
  return { text: raw, isRange: /[-–—,]/.test(raw) };
}

export interface InTextSnippetsResult {
  parenthetical: string;
  narrative: string;
  variants: InTextVariant[];
  meta: InTextMeta;
}

export function formatInTextSnippets(
  item: CitationResult,
  style: CitationStyle,
  index: number,
  page?: string,
  yearSuffix = ""
): InTextSnippetsResult {
  const refNumber = index + 1;
  const { text: cleanPage, isRange } = cleanPageInput(page);
  const pWord = isRange ? "pp." : "p.";
  const amaPWord = isRange ? "pp" : "p";

  const authors = splitAuthorNames(item.matchedAuthors || item.parsedAuthors).map((a) => ({
    ...a,
    lastName: a.isOrganization
      ? /\p{Ll}/u.test(a.lastName)
        ? a.lastName
        : normalizeAuthorTokenCase(a.lastName, false)
      : normalizeAuthorTokenCase(a.lastName, true),
  }));
  const baseYear = item.matchedYear ?? item.parsedYear ?? "n.d.";
  const yearLabel = `${baseYear}${yearSuffix}`;
  const shortTitle = authors.length === 0 ? buildShortTitle(item.matchedTitle || item.parsedTitle) : null;

  let authorLabel: string | null = null;
  let narrativeAuthorLabel: string | null = null;

  if (authors.length === 1) {
    authorLabel = authors[0].lastName;
    narrativeAuthorLabel = authors[0].lastName;
  } else if (authors.length === 2) {
    const sep = style === "apa" ? " & " : " and ";
    authorLabel = `${authors[0].lastName}${sep}${authors[1].lastName}`;
    narrativeAuthorLabel = `${authors[0].lastName} and ${authors[1].lastName}`;
  } else if (authors.length === 3) {
    if (style === "chicago") {
      const label = `${authors[0].lastName}, ${authors[1].lastName}, and ${authors[2].lastName}`;
      authorLabel = label;
      narrativeAuthorLabel = label;
    } else if (style === "ama") {
      authorLabel = `${authors[0].lastName} et al`;
      narrativeAuthorLabel = `${authors[0].lastName} et al`;
    } else {
      authorLabel = `${authors[0].lastName} et al.`;
      narrativeAuthorLabel = `${authors[0].lastName} et al.`;
    }
  } else if (authors.length >= 4) {
    const etAl = style === "ama" ? "et al" : "et al.";
    authorLabel = `${authors[0].lastName} ${etAl}`;
    narrativeAuthorLabel = authorLabel;
  }

  const meta: InTextMeta = {
    style,
    authorLabel,
    narrativeAuthorLabel,
    shortTitle,
    yearLabel,
    referenceNumber: refNumber,
  };

  if (style === "ieee") {
    const numCite = cleanPage ? `[${refNumber}, ${pWord} ${cleanPage}]` : `[${refNumber}]`;
    const variants: InTextVariant[] = [
      { kind: "numeric", label: "Numeric", text: numCite },
    ];
    let narrative = numCite;
    if (authorLabel) {
      narrative = `${authorLabel} ${numCite}`;
      variants.push({ kind: "narrative", label: "Narrative", text: narrative });
    }
    return { parenthetical: numCite, narrative, variants, meta };
  }

  if (style === "ama") {
    const sup = toSuperscript(refNumber);
    const amaPage = cleanPage ? `(${amaPWord}${cleanPage})` : "";
    const supCite = `${sup}${amaPage}`;
    const variants: InTextVariant[] = [
      { kind: "superscript", label: "Superscript", text: supCite },
    ];
    let narrative = `Reference ${refNumber}${amaPage}`;
    if (authorLabel) {
      narrative = `${authorLabel}${supCite}`;
      variants.push({ kind: "narrative", label: "Narrative", text: narrative });
    }
    return { parenthetical: supCite, narrative, variants, meta };
  }

  const qOpen = style === "harvard" ? "'" : '"';
  const qClose = style === "harvard" ? "'" : '"';
  const fallbackName = shortTitle ? `${qOpen}${shortTitle}${qClose}` : "Anonymous";
  const parenName = authorLabel ?? (style === "apa" && shortTitle ? `${qOpen}${shortTitle},${qClose}` : fallbackName);
  const narName = narrativeAuthorLabel ?? fallbackName;

  if (style === "mla") {
    const parenthetical = `(${authorLabel ?? fallbackName}${cleanPage ? ` ${cleanPage}` : ""})`;
    const narrative = `${narName}${cleanPage ? ` (${cleanPage})` : ""}`;
    return {
      parenthetical,
      narrative,
      variants: [
        { kind: "parenthetical", label: "Parenthetical", text: parenthetical },
        { kind: "narrative", label: "Narrative", text: narrative },
      ],
      meta,
    };
  }

  if (style === "chicago") {
    const pagePart = cleanPage ? `, ${cleanPage}` : "";
    const parenthetical = `(${authorLabel ?? fallbackName} ${yearLabel}${pagePart})`;
    const narrative = `${narName} (${yearLabel}${pagePart})`;
    return {
      parenthetical,
      narrative,
      variants: [
        { kind: "parenthetical", label: "Parenthetical", text: parenthetical },
        { kind: "narrative", label: "Narrative", text: narrative },
      ],
      meta,
    };
  }

  // APA & Harvard
  const pageSuffix = cleanPage ? `, ${pWord} ${cleanPage}` : "";
  const parenthetical =
    style === "apa" && !authorLabel && shortTitle
      ? `(${parenName} ${yearLabel}${pageSuffix})`
      : `(${parenName}, ${yearLabel}${pageSuffix})`;
  const narrative = `${narName} (${yearLabel}${pageSuffix})`;
  return {
    parenthetical,
    narrative,
    variants: [
      { kind: "parenthetical", label: "Parenthetical", text: parenthetical },
      { kind: "narrative", label: "Narrative", text: narrative },
    ],
    meta,
  };
}

export function enrichCitationsWithInText(
  citations: CitationResult[],
  style: CitationStyle
): CitationResult[] {
  const isNumericStyle = style === "ieee" || style === "ama";
  const usable = citations.filter(
    (c) => !c.excluded && !c.duplicateOf && (c.status === "verified" || c.status === "mismatch")
  );

  const orderedUsable = isNumericStyle
    ? [...usable]
    : [...usable].sort((a, b) => {
        const ka = getSortKey(a);
        const kb = getSortKey(b);
        if (ka.authorKey !== kb.authorKey) return ka.authorKey.localeCompare(kb.authorKey);
        if (ka.year !== kb.year) return ka.year - kb.year;
        return ka.titleKey.localeCompare(kb.titleKey);
      });

  const indexById = new Map<string, number>();
  const suffixById = new Map<string, string>();
  const suffixes = isNumericStyle ? orderedUsable.map(() => "") : computeYearSuffixes(orderedUsable);

  orderedUsable.forEach((item, idx) => {
    indexById.set(item.id, idx);
    suffixById.set(item.id, suffixes[idx]);
  });

  return citations.map((c) => {
    if (c.status === "not_found" || c.status === "retracted") {
      return {
        ...c,
        inTextCitations: [],
        inTextMeta: null,
      };
    }

    let resolvedIndex = indexById.get(c.id);
    let resolvedSuffix = suffixById.get(c.id) ?? "";

    if (resolvedIndex === undefined && c.duplicateOf) {
      resolvedIndex = indexById.get(c.duplicateOf);
      resolvedSuffix = suffixById.get(c.duplicateOf) ?? "";
    }
    if (resolvedIndex === undefined) {
      resolvedIndex = c.position;
    }

    const snips = formatInTextSnippets(c, style, resolvedIndex, undefined, resolvedSuffix);
    return {
      ...c,
      inTextCitations: snips.variants,
      inTextMeta: snips.meta,
    };
  });
}

function getSortKey(item: CitationResult): { authorKey: string; year: number; titleKey: string } {
  const authors = splitAuthorNames(item.matchedAuthors || item.parsedAuthors);
  const authorKey = (authors[0]?.lastName || item.matchedTitle || item.parsedTitle || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const year = item.matchedYear ?? item.parsedYear ?? 9999;
  const titleKey = (item.matchedTitle || item.parsedTitle || "").toLowerCase();
  return { authorKey, year, titleKey };
}

function computeYearSuffixes(items: CitationResult[]): string[] {
  const groups = new Map<string, number[]>();
  items.forEach((item, idx) => {
    const authors = splitAuthorNames(item.matchedAuthors || item.parsedAuthors);
    const firstLast = (authors[0]?.lastName || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const year = item.matchedYear ?? item.parsedYear;
    if (!firstLast || !year) return;
    const key = `${firstLast}|${year}`;
    const arr = groups.get(key) ?? [];
    arr.push(idx);
    groups.set(key, arr);
  });

  const suffixes = items.map(() => "");
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    idxs.forEach((itemIdx, pos) => {
      suffixes[itemIdx] = String.fromCharCode(97 + (pos % 26));
    });
  }
  return suffixes;
}

export function buildCorrectedReferenceList(
  citations: CitationResult[],
  style: CitationStyle,
  format: ReferenceListFormat,
  options: {
    includeUnverified?: boolean;
    sort?: SortMode;
    excludeDuplicates?: boolean;
  } = {}
): { text: string; html: string; includedCount: number; skippedCount: number } {
  const excludeDuplicates = options.excludeDuplicates !== false;
  const sortMode: SortMode = options.sort ?? "auto";

  const filtered = citations.filter((c) => {
    if (c.excluded) return false;
    if (excludeDuplicates && c.duplicateOf) return false;
    if (c.status !== "verified" && c.status !== "mismatch") return false;
    return true;
  });

  const skippedCount = citations.length - filtered.length;
  if (filtered.length === 0) {
    return { text: "", html: "", includedCount: 0, skippedCount };
  }

  const shouldAlphaSort =
    sortMode === "alpha" ||
    (sortMode === "auto" && style !== "ieee" && style !== "ama");

  const ordered = shouldAlphaSort
    ? [...filtered].sort((a, b) => {
        const ka = getSortKey(a);
        const kb = getSortKey(b);
        if (ka.authorKey !== kb.authorKey) return ka.authorKey.localeCompare(kb.authorKey);
        if (ka.year !== kb.year) return ka.year - kb.year;
        return ka.titleKey.localeCompare(kb.titleKey);
      })
    : [...filtered];

  const yearSuffixes = shouldAlphaSort ? computeYearSuffixes(ordered) : ordered.map(() => "");

  const buildSegsForItem = (item: CitationResult, idx: number): FormattedSegment[] => {
    const { parsed, candidate } = getEffectiveParsedAndCandidate(item);
    const parts = buildCitationParts(parsed, candidate, style, yearSuffixes[idx]);
    if (!parts) return [{ text: item.formattedSuggestion || item.rawText.trim() }];
    return buildSegments(parts, style, idx);
  };

  if (format === "bibtex") {
    const usedKeys = new Set<string>();
    const text = ordered.map((item) => formatBibtexEntry(item, usedKeys)).join("\n\n");
    return { text, html: "", includedCount: ordered.length, skippedCount };
  }

  if (format === "ris") {
    const text = ordered.map((item) => formatRisEntry(item)).join("\n\n");
    return { text, html: "", includedCount: ordered.length, skippedCount };
  }

  const allSegs = ordered.map((item, idx) => buildSegsForItem(item, idx));

  if (format === "rtf") {
    const body = allSegs.map(segmentsToRtf).join("\n");
    const text = `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}\\f0\\fs24\n${body}\n}`;
    return { text, html: "", includedCount: ordered.length, skippedCount };
  }

  if (format === "markdown") {
    const text = allSegs
      .map((segs, idx) => {
        const md = segmentsToMarkdown(segs);
        if (style === "ieee") return md.replace(/^\[\d+\]\s*/, `${idx + 1}. `);
        if (style === "ama") return `${idx + 1}. ${md}`;
        return `- ${md}`;
      })
      .join("\n\n");
    return { text, html: "", includedCount: ordered.length, skippedCount };
  }

  const text = allSegs.map(segmentsToPlainText).join("\n\n");
  const html = allSegs.map(segmentsToHtml).join("\n");
  return { text, html, includedCount: ordered.length, skippedCount };
}

export function formatMarkdownEntry(
  item: CitationResult,
  style: CitationStyle,
  index: number
): string {
  const { parsed, candidate } = getEffectiveParsedAndCandidate(item);
  const parts = buildCitationParts(parsed, candidate, style);
  if (!parts) return `- ${item.rawText.trim()}`;
  const md = segmentsToMarkdown(buildSegments(parts, style, index));
  if (style === "ieee") return md.replace(/^\[\d+\]\s*/, `${index + 1}. `);
  if (style === "ama") return `${index + 1}. ${md}`;
  return `- ${md}`;
}

export function formatRichHtmlEntry(
  item: CitationResult,
  style: CitationStyle,
  index: number
): string {
  const { parsed, candidate } = getEffectiveParsedAndCandidate(item);
  const parts = buildCitationParts(parsed, candidate, style);
  if (!parts) return `<p>${escapeHtml(item.rawText.trim())}</p>`;
  return segmentsToHtml(buildSegments(parts, style, index));
}
