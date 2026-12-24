import type { DetectedFormat, InputFormat, ParsedCitation, SourceType } from "../types";

export const MAX_CITATIONS_PER_BATCH = 10;
export const MAX_TOTAL_CITATIONS_PER_AUDIT = 100;
export const MAX_REQUEST_BYTES = 131_072; // 128 KB

// Supports multi-dot suffixes, balanced parentheses, and angle-bracketed SICI DOIs
const DOI_REGEX =
  /\b(10\.\d{4,9}\/(?:[^\s"'<>\]()`?#]+|\([^\s"'<>\]()`?#]+\)|<[^\s"'<>\]()`?#]+>)+)/i;
const URL_REGEX = /(https?:\/\/(?:[^\s"'<>\]()`]+|\([^\s"'<>\]()`]+\))+)/i;
const ARXIV_PREFIX_REGEX = /\barxiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)\b/i;
const ARXIV_URL_REGEX = /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i;
const PMID_PREFIX_REGEX = /\bpmid:\s*(\d{4,10})\b/i;
const PUBMED_URL_REGEX = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d{4,10})/i;
const ISBN_REGEX = /\bISBN(?:-1[03])?:?\s*([0-9][0-9Xx -]{8,16}[0-9Xx])\b/i;
const YEAR_REGEX = /\b(1[4-9]\d{2}|20\d{2})\b/;
const ACCESS_DATE_REGEX =
  /\b(?:accessed|retrieved)(?:\s+on)?\s*:?\s*([A-Z][a-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Z][a-z]+\s+\d{4}|\d{4}-\d{2}-\d{2})/i;

const URL_GLOBAL_REGEX = new RegExp(URL_REGEX.source, "gi");
const DOI_LABELED_GLOBAL_REGEX =
  /\bdoi:\s*(?:10\.\d{4,9}\/(?:[^\s"'<>\]()`?#]+|\([^\s"'<>\]()`?#]+\)|<[^\s"'<>\]()`?#]+>)+)/gi;
const DOI_GLOBAL_REGEX = new RegExp(DOI_REGEX.source, "gi");
const ARXIV_PREFIX_GLOBAL_REGEX = new RegExp(ARXIV_PREFIX_REGEX.source, "gi");
const PMID_PREFIX_GLOBAL_REGEX = new RegExp(PMID_PREFIX_REGEX.source, "gi");
const ISBN_GLOBAL_REGEX = new RegExp(ISBN_REGEX.source, "gi");

const BIBTEX_ENTRY_TYPES =
  "article|book|inproceedings|conference|incollection|inbook|booklet|manual|mastersthesis|phdthesis|proceedings|techreport|unpublished|misc|online|electronic|webpage|string|comment|preamble";
const BIBTEX_DETECT_REGEX = new RegExp(`^\\s*@(?:${BIBTEX_ENTRY_TYPES})\\s*[{(]`, "im");
const KNOWN_BIBTEX_TYPES = new Set(BIBTEX_ENTRY_TYPES.split("|"));

const RIS_TY_REGEX = /^TY\s{1,3}-\s*[A-Za-z]+/im;
const RIS_TAG_HINT_REGEX =
  /^(?:ER|AU|A1|TI|T1|JO|JF|JA|T2|PY|Y1|DO|SN|UR|PB|VL|IS|SP|EP)\s{1,3}-/im;

const SECTION_HEADING_REGEX =
  /^(?:\*\*|__)?\s*(?:references?|reference list|bibliography|works cited|literature cited|sources|cited works)\s*:?\s*(?:\*\*|__)?\s*:?$/i;
const LIST_MARKER_REGEX = /^(?:[-*+]|\d+[.)]|\[\d+\])\s+/;
const HAS_ALNUM_REGEX = /\p{L}|\p{N}/u;

export function normalizeDoi(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[.,;:\]*`]+$/, "")
    .toLowerCase();
}

export function normalizeArxivId(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/^arxiv:\s*/i, "")
    .replace(/[.,;)\]]+$/, "")
    .replace(/\.pdf$/i, "")
    .replace(/v\d+$/i, "");
}

export function normalizeIsbn(raw: string): string | null {
  const cleaned = raw.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(cleaned)) {
    if (/^(\d)\1+$/.test(cleaned) || /^123456789[\dX]$/.test(cleaned)) {
      return null;
    }
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      const digit = cleaned[i] === "X" ? 10 : Number(cleaned[i]);
      sum += digit * (10 - i);
    }
    return sum % 11 === 0 ? cleaned : null;
  }
  if (/^97[89]\d{10}$/.test(cleaned)) {
    if (
      /^97[89]0{9}\d$/.test(cleaned) ||
      /^97[89](\d)\1{8}\d$/.test(cleaned) ||
      /^97[89]123456789\d$/.test(cleaned)
    ) {
      return null;
    }
    let sum = 0;
    for (let i = 0; i < 13; i++) {
      sum += Number(cleaned[i]) * (i % 2 === 0 ? 1 : 3);
    }
    return sum % 10 === 0 ? cleaned : null;
  }
  return null;
}

function stripIdentifiers(text: string): string {
  return text
    .replace(URL_GLOBAL_REGEX, " ")
    .replace(DOI_LABELED_GLOBAL_REGEX, " ")
    .replace(DOI_GLOBAL_REGEX, " ")
    .replace(ARXIV_PREFIX_GLOBAL_REGEX, " ")
    .replace(PMID_PREFIX_GLOBAL_REGEX, " ")
    .replace(ISBN_GLOBAL_REGEX, " ")
    .replace(/\(\s*[.,;:\s]*\)/g, " ")
    .replace(/<\s*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mapBibtexType(entryType: string): SourceType {
  switch (entryType.toLowerCase()) {
    case "article":
      return "journal";
    case "book":
    case "booklet":
      return "book";
    case "inbook":
    case "incollection":
      return "chapter";
    case "inproceedings":
    case "conference":
    case "proceedings":
      return "conference";
    case "phdthesis":
    case "mastersthesis":
      return "thesis";
    case "online":
    case "electronic":
    case "webpage":
      return "web";
    case "misc":
    case "techreport":
    case "unpublished":
      return "other";
    default:
      return "other";
  }
}

function mapRisType(risType: string): SourceType {
  switch (risType.trim().toUpperCase()) {
    case "JOUR":
    case "MGZN":
    case "EJOU":
      return "journal";
    case "BOOK":
    case "EBOOK":
      return "book";
    case "CHAP":
    case "ECHAP":
      return "chapter";
    case "CONF":
    case "CPAPER":
      return "conference";
    case "THES":
      return "thesis";
    case "ELEC":
    case "ICOMM":
      return "web";
    case "UNPB":
    case "PREPRINT":
      return "preprint";
    default:
      return "other";
  }
}

function inferSourceTypeFromText(
  text: string,
  ids: {
    arxivId: string | null;
    isbn: string | null;
    url: string | null;
    doi: string | null;
    pmid: string | null;
  }
): SourceType {
  if (ids.arxivId) return "preprint";
  if (ids.isbn) return "book";
  if (/\b(?:doctoral dissertation|master'?s thesis|phd thesis|dissertation|thesis)\b/i.test(text)) {
    return "thesis";
  }
  if (/\b(?:proceedings of|in proceedings|conference|symposium|workshop)\b/i.test(text)) {
    return "conference";
  }
  if (/\b(?:press|publisher|edition|ed\.)\b/i.test(text) && !/\b\d+\(\d+\)/.test(text)) {
    return "book";
  }
  if (/\b(?:in\s+[A-Z].*?\(eds?\.\)|pp\.\s*\d+[-–]\d+\s*in\b)/i.test(text)) {
    return "chapter";
  }
  const hasAcademicUrl = Boolean(
    ids.url && /(?:arxiv\.org|doi\.org|pubmed\.ncbi\.nlm\.nih\.gov)/i.test(ids.url)
  );
  const hasJournalCue =
    /(?:\b\d+\(\d+\)|\bvol\.\s*\d+|\bpp?\.\s*\d+[-–]\d+|\bjournal\b)/i.test(text);
  if (
    ids.url &&
    !ids.doi &&
    !ids.arxivId &&
    !ids.pmid &&
    !ids.isbn &&
    !hasAcademicUrl &&
    (/\b(?:accessed|retrieved|available at)\b/i.test(text) || !hasJournalCue)
  ) {
    return "web";
  }
  return "journal";
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let k = index - 1; k >= 0 && text[k] === "\\"; k--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function stripLatex(value: string): string {
  let s = value;

  // Iteratively unwrap nested LaTeX formatting commands (e.g. \textit{Foo \textbf{bar}})
  let prev: string;
  let guard = 0;
  do {
    prev = s;
    s = s.replace(
      /\\(?:textit|textbf|emph|textrm|text|texttt|textsc|mbox|url|href)\{([^{}]*)\}/g,
      "$1"
    );
  } while (s !== prev && ++guard < 10);

  // Preserve paired escaped literal double quotes (e.g. \"quote\", \"inner\") before accent stripping
  const escQuoteToken = "\uE000";
  const escTildeToken = "\uE001";
  s = s.replace(
    /(^|[\s([{])\\"([^\\"\s][^\\"]{0,400}?)\\"(?=$|[\s.,;:!?)\]}])/g,
    `$1${escQuoteToken}$2${escQuoteToken}`
  );

  s = s
    .replace(/\\['"`^~=.uvHcdbkr]\{?([a-zA-Z])\}?/g, "$1")
    .replace(/\\~/g, escTildeToken)
    .replace(/~/g, " ")
    .replace(/\\([%&$#_])/g, "$1")
    .replaceAll(escQuoteToken, '"')
    .replaceAll(escTildeToken, "~")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return s;
}

function parseBibtexFields(
  body: string,
  stringMacros?: Map<string, string>,
  stripValues = true
): Record<string, string> {
  const fields: Record<string, string> = {};
  let i = 0;
  const len = body.length;

  while (i < len) {
    while (i < len && /[\s,]/.test(body[i])) i++;
    if (i >= len) break;

    const keyStart = i;
    while (i < len && /[a-zA-Z0-9_-]/.test(body[i])) i++;
    const key = body.slice(keyStart, i).toLowerCase();
    if (!key) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(body[i])) i++;
    if (body[i] !== "=") {
      while (i < len && body[i] !== "," && body[i] !== "\n") i++;
      continue;
    }
    i++;

    const parts: string[] = [];
    while (i < len) {
      while (i < len && /\s/.test(body[i])) i++;
      if (i >= len) break;

      if (body[i] === "{") {
        let depth = 0;
        const start = i + 1;
        let closed = false;
        while (i < len) {
          if (body[i] === "{" && !isEscaped(body, i)) depth++;
          else if (body[i] === "}" && !isEscaped(body, i)) {
            depth--;
            if (depth === 0) {
              parts.push(body.slice(start, i));
              i++;
              closed = true;
              break;
            }
          }
          i++;
        }
        if (!closed) {
          parts.push(body.slice(start));
        }
      } else if (body[i] === '"') {
        i++;
        const start = i;
        let closed = false;
        while (i < len) {
          if (body[i] === '"' && !isEscaped(body, i)) {
            parts.push(body.slice(start, i));
            i++;
            closed = true;
            break;
          }
          i++;
        }
        if (!closed) {
          parts.push(body.slice(start));
        }
      } else {
        const start = i;
        while (i < len && body[i] !== "," && body[i] !== "\n" && body[i] !== "#") i++;
        const bare = body.slice(start, i).trim();
        if (bare) {
          const macroVal = stringMacros?.get(bare.toLowerCase());
          parts.push(macroVal !== undefined ? macroVal : bare);
        }
      }

      while (i < len && /\s/.test(body[i])) i++;
      if (body[i] === "#") {
        i++;
        continue;
      }
      break;
    }

    const joined = parts.join("");
    fields[key] = stripValues ? stripLatex(joined) : joined;
  }

  return fields;
}

function scanBibtexEntryEnd(rawInput: string, openIdx: number, openChar: "{" | "("): {
  endIdx: number;
  closed: boolean;
} {
  const len = rawInput.length;
  let j = openIdx + 1;
  let braceDepth = openChar === "{" ? 1 : 0;
  let parenDepth = openChar === "(" ? 1 : 0;
  let inQuote = false;

  while (j < len) {
    const ch = rawInput[j];
    const escaped = isEscaped(rawInput, j);
    const atTopValueLevel = openChar === "{" ? braceDepth === 1 : braceDepth === 0;

    if (!escaped && ch === '"' && atTopValueLevel) {
      inQuote = !inQuote;
    } else if (!inQuote) {
      if (ch === "{" && !escaped) {
        braceDepth++;
      } else if (ch === "}" && !escaped && braceDepth > 0) {
        braceDepth--;
        if (openChar === "{" && braceDepth === 0) {
          return { endIdx: j + 1, closed: true };
        }
      } else if (openChar === "(" && braceDepth === 0) {
        if (ch === "(" && !escaped) parenDepth++;
        else if (ch === ")" && !escaped) {
          parenDepth--;
          if (parenDepth === 0) {
            return { endIdx: j + 1, closed: true };
          }
        }
      }
    }
    j++;
  }

  return { endIdx: len, closed: false };
}

function parseBibtexEntries(rawInput: string, includePlainText = false): ParsedCitation[] {
  const results: ParsedCitation[] = [];
  const stringMacros = new Map<string, string>();
  let i = 0;
  let cursor = 0;
  const len = rawInput.length;

  const appendPlainSlice = (slice: string) => {
    if (!includePlainText) return;
    if (!HAS_ALNUM_REGEX.test(slice)) return;
    const lines = splitReferenceLines(slice, false);
    for (const line of lines) {
      results.push(parseSingleTextCitation(line, results.length));
    }
  };

  while (i < len) {
    const atIdx = rawInput.indexOf("@", i);
    if (atIdx === -1) break;

    if (atIdx > 0 && !/[\s\r\n})]/.test(rawInput[atIdx - 1])) {
      i = atIdx + 1;
      continue;
    }

    const headerProbe = rawInput.slice(atIdx, atIdx + 64);
    const headerMatch = headerProbe.match(/^@([a-zA-Z]+)\s*([{(])/);
    if (!headerMatch) {
      i = atIdx + 1;
      continue;
    }

    const entryType = headerMatch[1].toLowerCase();
    const openChar = headerMatch[2] as "{" | "(";
    const openIdx = atIdx + headerMatch[0].length - 1;
    const { endIdx, closed } = scanBibtexEntryEnd(rawInput, openIdx, openChar);
    const inner = rawInput.slice(openIdx + 1, closed ? endIdx - 1 : endIdx);

    if (!KNOWN_BIBTEX_TYPES.has(entryType) && !/\b[a-zA-Z0-9_-]+\s*=/.test(inner)) {
      i = atIdx + 1;
      continue;
    }

    if (atIdx > cursor) {
      appendPlainSlice(rawInput.slice(cursor, atIdx));
    }

    const rawText = rawInput.slice(atIdx, endIdx).trim();
    i = endIdx;
    cursor = endIdx;

    if (entryType === "string") {
      const macroFields = parseBibtexFields(inner, stringMacros, false);
      for (const [k, v] of Object.entries(macroFields)) {
        stringMacros.set(k, v);
      }
      continue;
    }
    if (entryType === "comment" || entryType === "preamble") {
      continue;
    }

    const firstComma = inner.indexOf(",");
    const fieldsBody = firstComma === -1 ? "" : inner.slice(firstComma + 1);
    const fields = parseBibtexFields(fieldsBody, stringMacros, true);

    const doiRaw = fields.doi || fields.url?.match(DOI_REGEX)?.[1] || null;
    const arxivRaw =
      (fields.archiveprefix?.toLowerCase() === "arxiv" || fields.eprinttype?.toLowerCase() === "arxiv"
        ? fields.eprint
        : null) ||
      fields.arxiv ||
      fields.eprint?.match(/^\d{4}\.\d{4,5}(?:v\d+)?$/)?.[0] ||
      fields.url?.match(ARXIV_URL_REGEX)?.[1] ||
      rawText.match(ARXIV_PREFIX_REGEX)?.[1] ||
      null;
    const pmidRaw =
      fields.pmid ||
      fields.pubmed ||
      fields.url?.match(PUBMED_URL_REGEX)?.[1] ||
      rawText.match(PMID_PREFIX_REGEX)?.[1] ||
      null;
    const isbnNorm = fields.isbn ? normalizeIsbn(fields.isbn) : null;

    const yearMatch = fields.year?.match(YEAR_REGEX);
    const authors = fields.author
      ? fields.author
          .split(/\s+and\s+/i)
          .map((a) => a.trim())
          .filter(Boolean)
          .join("; ")
      : null;

    const mappedType =
      arxivRaw && entryType === "misc" ? "preprint" : mapBibtexType(entryType);

    results.push({
      position: results.length,
      rawText,
      sourceType: mappedType,
      title: fields.title || null,
      authors,
      year: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
      venue: fields.journal || fields.booktitle || null,
      volume: fields.volume || null,
      issue: fields.number || fields.issue || null,
      pages: fields.pages ? fields.pages.replace(/--/g, "-") : null,
      publisher: fields.publisher || fields.school || fields.institution || null,
      edition: fields.edition || null,
      isbn: isbnNorm,
      url: fields.url || null,
      accessDate: fields.urldate || null,
      doi: doiRaw ? normalizeDoi(doiRaw) : null,
      arxivId: arxivRaw ? normalizeArxivId(arxivRaw) : null,
      pmid: pmidRaw ? pmidRaw.trim() : null,
    });
  }

  if (cursor < len) {
    appendPlainSlice(rawInput.slice(cursor));
  }

  return results.map((entry, idx) => ({ ...entry, position: idx }));
}

function parseRisEntries(rawInput: string): ParsedCitation[] {
  const results: ParsedCitation[] = [];
  const blocks = rawInput.split(/(?=^TY\s{1,3}-\s*)/im).map((b) => b.trim()).filter(Boolean);

  for (const block of blocks) {
    if (!/^TY\s{1,3}-/im.test(block)) continue;
    const lines = block.split(/\r?\n/);
    let sourceType: SourceType = "other";
    const authors: string[] = [];
    let title: string | null = null;
    let venue: string | null = null;
    let year: number | null = null;
    let volume: string | null = null;
    let issue: string | null = null;
    let startPage: string | null = null;
    let endPage: string | null = null;
    let publisher: string | null = null;
    let isbn: string | null = null;
    let doi: string | null = null;
    let url: string | null = null;
    let arxivId: string | null = null;
    let pmid: string | null = null;
    let accessDate: string | null = null;

    for (const line of lines) {
      const m = line.match(/^([A-Za-z0-9]{2})\s{1,3}-\s*(.*)$/);
      if (!m) continue;
      const tag = m[1].toUpperCase();
      const val = m[2].trim();
      if (!val || tag === "ER") continue;

      switch (tag) {
        case "TY":
          sourceType = mapRisType(val);
          break;
        case "AU":
        case "A1":
          authors.push(val);
          break;
        case "TI":
        case "T1":
          if (!title) title = val;
          break;
        case "JO":
        case "JF":
        case "JA":
        case "T2":
          if (!venue) venue = val;
          break;
        case "PY":
        case "Y1": {
          const ym = val.match(YEAR_REGEX);
          if (ym) year = Number.parseInt(ym[1], 10);
          break;
        }
        case "VL":
          volume = val;
          break;
        case "IS":
          issue = val;
          break;
        case "SP":
          startPage = val;
          break;
        case "EP":
          endPage = val;
          break;
        case "PB":
          publisher = val;
          break;
        case "SN": {
          const maybeIsbn = normalizeIsbn(val);
          if (maybeIsbn) isbn = maybeIsbn;
          break;
        }
        case "DO":
          doi = normalizeDoi(val);
          break;
        case "UR":
          url = val;
          if (!arxivId) {
            const am = val.match(ARXIV_URL_REGEX);
            if (am) arxivId = normalizeArxivId(am[1]);
          }
          if (!pmid) {
            const pm = val.match(PUBMED_URL_REGEX);
            if (pm) pmid = pm[1];
          }
          if (!doi) {
            const dm = val.match(DOI_REGEX);
            if (dm) doi = normalizeDoi(dm[1]);
          }
          break;
        case "Y2":
          accessDate = val;
          break;
        default:
          break;
      }
    }

    const pages = startPage ? (endPage ? `${startPage}-${endPage}` : startPage) : null;
    results.push({
      position: results.length,
      rawText: block,
      sourceType: arxivId ? "preprint" : sourceType,
      title,
      authors: authors.length > 0 ? authors.join("; ") : null,
      year,
      venue,
      volume,
      issue,
      pages,
      publisher,
      edition: null,
      isbn,
      url,
      accessDate,
      doi,
      arxivId,
      pmid,
    });
  }

  return results;
}

function isSectionHeadingLine(line: string, isMarkdown: boolean): boolean {
  if (isMarkdown && /^#{1,6}\s+/.test(line)) return true;
  return SECTION_HEADING_REGEX.test(line);
}

function isBrokenUrlOrDoiTail(prev: string, next: string): boolean {
  if (/(?:https?:\/\/\S*|10\.\d{4,9}\/\S*)[/_-]$/.test(prev)) {
    if (/\s/.test(next)) return false;
    if (/^(?:https?:\/\/|doi:|arXiv:|PMID:|ISBN\b)/i.test(next)) return false;
    return true;
  }
  if (/(?:https?:\/\/\S*|10\.\d{4,9}\/\S*)\.$/.test(prev)) {
    return !/\s/.test(next) && !looksLikeNewCitationStart(next);
  }
  return false;
}

function looksLikeNewCitationStart(line: string): boolean {
  if (LIST_MARKER_REGEX.test(line)) return true;
  if (/^(?:https?:\/\/|doi:\s*|arXiv:\s*|PMID:\s*|ISBN\b|10\.\d{4,9}\/)/i.test(line)) return true;
  if (/^[\p{Lu}][^()]{1,120}\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?|n\.d\.|in press)\b/u.test(line)) {
    return true;
  }
  if (/^[\p{Lu}][^.;]{1,80}\.\s*(?:1[4-9]\d{2}|20\d{2})[a-z]?\./u.test(line)) return true;
  if (
    /^[\p{Lu}][\p{L}'-]+\s+[A-Z]{1,3}[,.]\s+/u.test(line) &&
    /\b(?:1[4-9]\d{2}|20\d{2});/.test(line)
  ) {
    return true;
  }
  if (
    /^(?:van|von|de|del|della|der|den|di|da|dos|das|du|la|le|al|el)\s+/i.test(line) &&
    /\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?|n\.d\.|in press)\b/i.test(line)
  ) {
    return true;
  }
  if (/^[\p{Lu}][\p{L}'-]+,\s+[\p{Lu}][^"]{1,80}["\u201C]/u.test(line)) return true;
  return false;
}

function lineEndsWithId(line: string): boolean {
  return /(?:https?:\/\/\S+|10\.\d{4,9}\/\S+|arXiv:\s*\S+|PMID:\s*\d+|ISBN(?:-1[03])?:?\s*[0-9Xx-]+)[.,;]?$/i.test(
    line
  );
}

function isBareIdOrUrlLine(line: string): boolean {
  return /^(?:https?:\/\/|doi:\s*|arXiv:\s*|PMID:\s*|ISBN\b|10\.\d{4,9}\/)\S*[.,;]?$/i.test(line);
}

function shouldJoinWrappedLine(prev: string, next: string): boolean {
  if (isBrokenUrlOrDoiTail(prev, next)) return true;
  if (looksLikeNewCitationStart(next)) return false;
  if (/^[\p{Ll}]/u.test(next)) return true;
  if (lineEndsWithId(prev)) return false;
  const prevEndsWithSentence = /[.?!]["'\u201D\u2019)]?$/.test(prev);
  return !prevEndsWithSentence;
}

function shouldJoinListContinuation(prev: string, next: string): boolean {
  if (isBrokenUrlOrDoiTail(prev, next)) return true;
  if (isBareIdOrUrlLine(next) && !lineEndsWithId(prev)) return true;
  if (looksLikeNewCitationStart(next)) return false;
  return true;
}

function splitReferenceLines(rawInput: string, isMarkdown: boolean): string[] {
  const normalized = rawInput.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const allLines = normalized.split("\n");
  const hasListMarkers = allLines.some((l) => LIST_MARKER_REGEX.test(l.trim()));

  if (hasListMarkers) {
    const grouped: string[] = [];
    let sawBlankLine = false;
    let currentIsListItem = false;

    for (const rawLine of allLines) {
      const line = rawLine.trim();
      if (!line) {
        sawBlankLine = true;
        currentIsListItem = false;
        continue;
      }
      if (isSectionHeadingLine(line, isMarkdown)) {
        sawBlankLine = true;
        currentIsListItem = false;
        continue;
      }
      if (LIST_MARKER_REGEX.test(line)) {
        grouped.push(line.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim());
        sawBlankLine = false;
        currentIsListItem = true;
      } else if (
        grouped.length > 0 &&
        !sawBlankLine &&
        (currentIsListItem
          ? shouldJoinListContinuation(grouped[grouped.length - 1], line)
          : shouldJoinWrappedLine(grouped[grouped.length - 1], line))
      ) {
        const prev = grouped[grouped.length - 1];
        grouped[grouped.length - 1] = isBrokenUrlOrDoiTail(prev, line)
          ? prev + line
          : `${prev} ${line}`;
      } else {
        grouped.push(line);
        sawBlankLine = false;
        currentIsListItem = false;
      }
    }
    return grouped.filter((s) => HAS_ALNUM_REGEX.test(s));
  }

  // Blank-line-separated multi-line paragraphs when blank lines exist between blocks
  if (/\n\s*\n/.test(normalized)) {
    const blocks = normalized
      .split(/\n\s*\n+/)
      .map((block) =>
        block
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !isSectionHeadingLine(l, isMarkdown))
          .reduce((acc, line) => {
            if (!acc) return line;
            if (isBrokenUrlOrDoiTail(acc, line)) return acc + line;
            return `${acc} ${line}`;
          }, "")
          .trim()
      )
      .filter((s) => HAS_ALNUM_REGEX.test(s));
    if (blocks.length > 1) return blocks;
  }

  const lines = allLines
    .map((l) => l.trim())
    .filter((l) => l && !isSectionHeadingLine(l, isMarkdown));

  const merged: string[] = [];
  for (const line of lines) {
    if (merged.length > 0 && shouldJoinWrappedLine(merged[merged.length - 1], line)) {
      const prev = merged[merged.length - 1];
      merged[merged.length - 1] = isBrokenUrlOrDoiTail(prev, line)
        ? prev + line
        : `${prev} ${line}`;
    } else {
      merged.push(line);
    }
  }
  return merged.filter((s) => HAS_ALNUM_REGEX.test(s));
}

function looksLikeAuthorList(segment: string): boolean {
  const initialPairs = segment.match(/[A-Z][A-Za-zÀ-ÿ''-]+,\s*[A-Z]\./g);
  if (initialPairs && initialPairs.length >= 2) return true;
  if (/&/.test(segment) && /[A-Z]\./.test(segment)) return true;
  if (/^[A-Z]\.,\s*[A-Z][A-Za-zÀ-ÿ''-]+/.test(segment)) return true;
  return false;
}

function isYearOrNumericParenSegment(seg: string): boolean {
  const s = seg.trim().replace(/[.,;]+$/, "");
  return (
    /^(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:\s*[-–]\s*\d{4})?|n\.d\.|in press)$/i.test(s) ||
    /^\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,80})?|\d{3,6}|n\.d\.|in press)\s*\)$/i.test(
      s
    )
  );
}

function isFourDigitYear(value: string): boolean {
  return /^(?:1[4-9]\d{2}|20\d{2})$/.test(value);
}

function normalizePages(raw: string): string {
  return raw.replace(/\s*[-–]\s*/g, "-").trim();
}

function extractPlainTextVenueAndBiblio(rawAfter: string | null): {
  venue: string | null;
  volume: string | null;
  issue: string | null;
  pages: string | null;
} {
  const empty = { venue: null, volume: null, issue: null, pages: null };
  if (!rawAfter) return empty;

  const cleaned = rawAfter
    .replace(/\[Online\]\.?/gi, "")
    .replace(/\b(?:available(?:\s+at)?|retrieved(?:\s+on)?|accessed(?:\s+on)?)\b.*$/i, "")
    .replace(/^[.,;:\s]+|[.,;:\s]+$/g, "")
    .trim();
  if (!cleaned || !HAS_ALNUM_REGEX.test(cleaned)) return empty;

  // AMA: "Nature. 2015;521(7553):436-444" or "Nature. 2020;395(10240)"
  const amaMatch = cleaned.match(
    /^([^.;]+?)\.\s*(?:1[4-9]\d{2}|20\d{2})[a-z]?\s*;\s*(\d+)\s*(?:\(\s*([\w-]+)\s*\))?(?:\s*:\s*([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?))?/
  );
  if (amaMatch) {
    return {
      venue: amaMatch[1].trim() || null,
      volume: amaMatch[2] || null,
      issue: amaMatch[3] || null,
      pages: amaMatch[4] ? normalizePages(amaMatch[4]) : null,
    };
  }

  // APA / Harvard with issue: "The Lancet, 351(9103), 637-641" or "Nature, 521(7553), pp. 436-444"
  const apaIssueMatch = cleaned.match(
    /^([^,]+?),\s*(\d+)\s*\(\s*([\w-]+)\s*\)(?:\s*,\s*(?:pp?\.\s*)?([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?))?(?=[.,;\s]|$)/i
  );
  if (apaIssueMatch) {
    return {
      venue: apaIssueMatch[1].trim() || null,
      volume: apaIssueMatch[2] || null,
      issue: apaIssueMatch[3] || null,
      pages: apaIssueMatch[4] ? normalizePages(apaIssueMatch[4]) : null,
    };
  }

  // MLA / IEEE: "Journal of Stuff, vol. 5, no. 2, 2020, pp. 1-10"
  if (/\b(?:vol|pp?)\.\s*\d+/i.test(cleaned)) {
    const venuePart = cleaned
      .split(/,?\s*\b(?:vol|no|pp?)\.\s*\d+/i)[0]
      ?.replace(/[.,;:\s]+$/, "")
      .trim();
    const volMatch = cleaned.match(/\bvol\.\s*(\d+)\b/i);
    const issueMatch = cleaned.match(/\bno\.\s*([\w-]+)\b/i);
    const pagesMatch = cleaned.match(/\bpp?\.\s*([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?)\b/i);
    return {
      venue: venuePart && HAS_ALNUM_REGEX.test(venuePart) ? venuePart : null,
      volume: volMatch ? volMatch[1] : null,
      issue: issueMatch ? issueMatch[1] : null,
      pages: pagesMatch ? normalizePages(pagesMatch[1]) : null,
    };
  }

  // Chicago: "Nature 521, no. 7553 (2015): 436-444"
  const chicagoNoMatch = cleaned.match(
    /^(.+?)\s+(\d+),\s*no\.\s*([\w-]+)(?:\s*\(\s*(?:1[4-9]\d{2}|20\d{2})[a-z]?\s*\))?\s*:\s*([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?)/i
  );
  if (chicagoNoMatch) {
    return {
      venue: chicagoNoMatch[1].trim() || null,
      volume: chicagoNoMatch[2] || null,
      issue: chicagoNoMatch[3] || null,
      pages: normalizePages(chicagoNoMatch[4]),
    };
  }

  // Chicago: "Nature 521 (2015): 436-444"
  const chicagoYearMatch = cleaned.match(
    /^(.+?)\s+(\d+)\s*\(\s*(?:1[4-9]\d{2}|20\d{2})[a-z]?\s*\)\s*:\s*([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?)/i
  );
  if (chicagoYearMatch) {
    return {
      venue: chicagoYearMatch[1].trim() || null,
      volume: chicagoYearMatch[2] || null,
      issue: null,
      pages: normalizePages(chicagoYearMatch[3]),
    };
  }

  // Chicago compact: "Journal of Stuff 5 (2): 1-10"
  const chicagoIssueMatch = cleaned.match(
    /^(.+?)\s+(\d+)\s*\(\s*([\w-]+)\s*\)\s*:\s*([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?)/i
  );
  if (chicagoIssueMatch) {
    return {
      venue: chicagoIssueMatch[1].trim() || null,
      volume: chicagoIssueMatch[2] || null,
      issue: chicagoIssueMatch[3] || null,
      pages: normalizePages(chicagoIssueMatch[4]),
    };
  }

  // Compact vol:pages: "J Stuff 5:2000-2010"
  const compactMatch = cleaned.match(
    /^(.+?)\s+(\d+)\s*:\s*([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?)/i
  );
  if (compactMatch && !isFourDigitYear(compactMatch[2])) {
    return {
      venue: compactMatch[1].trim() || null,
      volume: compactMatch[2] || null,
      issue: null,
      pages: normalizePages(compactMatch[3]),
    };
  }

  // APA / Harvard without issue: "The Lancet, 351, 637-641"
  const apaNoIssueMatch = cleaned.match(
    /^([^,]+?),\s*(\d+),\s*(?:pp?\.\s*)?([A-Za-z]?\d+(?:\s*[-–]\s*[A-Za-z]?\d+)?)(?=[.,;\s]|$)/i
  );
  if (apaNoIssueMatch && !isFourDigitYear(apaNoIssueMatch[2])) {
    return {
      venue: apaNoIssueMatch[1].trim() || null,
      volume: apaNoIssueMatch[2] || null,
      issue: null,
      pages: normalizePages(apaNoIssueMatch[3]),
    };
  }

  // "Venue, 770-778" (page range without volume)
  const venuePagesMatch = cleaned.match(
    /^([^,]+?),\s*(?:pp?\.\s*)?([A-Za-z]?\d+\s*[-–]\s*[A-Za-z]?\d+)(?=[.,;\s]|$)/i
  );
  if (venuePagesMatch) {
    return {
      venue: venuePagesMatch[1].trim() || null,
      volume: null,
      issue: null,
      pages: normalizePages(venuePagesMatch[2]),
    };
  }

  // "Venue, 30" (volume only; skip 4-digit year like "Plants, 2023")
  const venueSingleNumMatch = cleaned.match(/^([^,]+?),\s*(\d{1,4})(?=[.,;\s]|$)/);
  if (venueSingleNumMatch) {
    return {
      venue: venueSingleNumMatch[1].trim() || null,
      volume: isFourDigitYear(venueSingleNumMatch[2]) ? null : venueSingleNumMatch[2],
      issue: null,
      pages: null,
    };
  }

  // "Venue (2015)"
  const venueParenYear = cleaned.match(/^([^,.;()]+?)\s*\(\s*(?:1[4-9]\d{2}|20\d{2})[a-z]?\s*\)$/);
  if (venueParenYear) {
    return {
      venue: venueParenYear[1].trim() || null,
      volume: null,
      issue: null,
      pages: null,
    };
  }

  // Conservative bare trailing venue/publisher (e.g. "Science", "MIT", "Journal of Science")
  if (!/[;:{}=]/.test(cleaned)) {
    const firstPart = cleaned.split(/\.\s+/)[0].split(",")[0].trim().replace(/[.,;:\s]+$/, "");
    if (
      firstPart.length >= 2 &&
      firstPart.length <= 120 &&
      /^\p{L}/u.test(firstPart) &&
      !/^(?:in|from|see|note|doctoral dissertation|master'?s thesis|phd thesis|dissertation|thesis|preprint|unpublished|manuscript|working paper)\b/i.test(
        firstPart
      )
    ) {
      return { venue: firstPart, volume: null, issue: null, pages: null };
    }
  }

  return empty;
}

function splitTitleFromRest(rest: string): { title: string | null; after: string | null } {
  const trimmed = rest.trim();
  if (!trimmed) return { title: null, after: null };

  const singleQuoted =
    trimmed.match(/^'([^']{4,400})'(?:[.,;](?:\s|$)|$)/) ||
    trimmed.match(/^'([^']{4,400}[.,;])'(?:\s|$)/);
  if (singleQuoted) {
    const title = singleQuoted[1].trim().replace(/[.,;]+$/, "") || null;
    const after = trimmed.slice(singleQuoted[0].length).replace(/^[.,;\s]+/, "").trim() || null;
    return { title: title && HAS_ALNUM_REGEX.test(title) ? title : null, after };
  }

  const doubleQuoted =
    trimmed.match(/^"([^"]{4,400})"(?:[.,;](?:\s|$)|$)/) ||
    trimmed.match(/^"([^"]{4,400}[.,;])"(?:\s|$)/);
  if (doubleQuoted) {
    const title = doubleQuoted[1].trim().replace(/[.,;]+$/, "") || null;
    const after = trimmed.slice(doubleQuoted[0].length).replace(/^[.,;\s]+/, "").trim() || null;
    return { title: title && HAS_ALNUM_REGEX.test(title) ? title : null, after };
  }

  const parts = trimmed.split(
    /(?<!\b[A-Z])(?<!\b(?:et al|e\.g|i\.e|vs|Dr|Mr|Ms|St|Fig|Vol|No|pp|ed|Prof|Jr|Sr|Inc))[.?!]\s+(?=[A-Z]|http|doi:|arXiv:|PMID:|ISBN)/i
  );
  const titlePart = parts[0]?.trim();
  if (!titlePart) return { title: null, after: null };
  const idx = trimmed.indexOf(titlePart);
  const rawAfter = idx >= 0 ? trimmed.slice(idx + titlePart.length) : "";
  const title = titlePart.replace(/[.,;]+$/, "") || null;
  return {
    title: title && HAS_ALNUM_REGEX.test(title) ? title : null,
    after: rawAfter.replace(/^[.?!,;\s]+/, "").trim() || null,
  };
}

function parseSingleTextCitation(rawText: string, position: number): ParsedCitation {
  // Expand Markdown links first while keeping underscores intact for DOI/URL extraction!
  const withLinksExpanded = rawText
    .replace(/^\[\d+\]\s+/, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/(?:[^\s()]+|\([^\s()]+\))+)\)/g, "$1 $2")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .trim();

  // Extract identifiers BEFORE stripping markdown emphasis characters (*, _, `)
  const doiMatch = withLinksExpanded.match(DOI_REGEX);
  const urlMatch = withLinksExpanded.match(URL_REGEX);
  const arxivMatch =
    withLinksExpanded.match(ARXIV_PREFIX_REGEX) || withLinksExpanded.match(ARXIV_URL_REGEX);
  const pmidMatch =
    withLinksExpanded.match(PMID_PREFIX_REGEX) || withLinksExpanded.match(PUBMED_URL_REGEX);
  const isbnMatch = withLinksExpanded.match(ISBN_REGEX);
  const accessDateMatch = withLinksExpanded.match(ACCESS_DATE_REGEX);

  const cleaned = withLinksExpanded
    .replace(/\*\*/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,;]|$)/g, "$1$2")
    .replace(/(^|\s)_([^_]+)_(?=\s|[.,;]|$)/g, "$1$2")
    .trim();

  // Strip IDs BEFORE year matching so arXiv YYMM prefixes and DOI digits never become years (#14/#15)
  const withoutIds = stripIdentifiers(cleaned);

  const yearMatch =
    withoutIds.match(/\((1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,80})?\)/) ||
    withoutIds.match(YEAR_REGEX);

  let title: string | null = null;
  let authors: string | null = null;
  let afterTitle: string | null = null;

  // Check parenthetical-year split BEFORE unanchored quotes (P99, P100),
  // but skip Chicago entries like: Last, First. "Title." Journal 521 (2015): 436-444.
  const parenYearSplit = withoutIds.match(
    /^(.{2,2000}?)\s*\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,80})?|n\.d\.|in press)\s*\)[.,:\s]+(.+)$/i
  );
  const parenPrefixHasQuotedTitle = Boolean(
    parenYearSplit && /(?:^|[.,:]\s+)"[^"]{5,400}"/.test(parenYearSplit[1])
  );
  const parenRestIsPagesOnly = Boolean(
    parenYearSplit && /^\d+(?:\s*[-–]\s*\d+)?\.?$/.test(parenYearSplit[2].trim())
  );
  if (parenYearSplit && !parenPrefixHasQuotedTitle && !parenRestIsPagesOnly) {
    authors = parenYearSplit[1].trim().replace(/[.,;]+$/, "") || null;
    const split = splitTitleFromRest(parenYearSplit[2]);
    title = split.title;
    afterTitle = split.after;
  } else {
    // Segment-boundary-anchored quote match for MLA / Chicago / IEEE (P100)
    const quotedMatch = withoutIds.match(
      /(?:^|[.,:]\s+)"([^"]{5,400})"(?=\s|$|[.,;?])/
    );
    const quoteBefore =
      quotedMatch && quotedMatch.index !== undefined
        ? withoutIds.slice(0, quotedMatch.index).trim()
        : "";
    const beforeSegments = quoteBefore
      ? quoteBefore.split(/(?<!\b(?:et al|Fig|Vol|No|pp|ed|Prof|Jr|Sr|Inc))\.\s+(?![A-Z]\.)/)
      : [];
    if (quotedMatch && quotedMatch.index !== undefined && beforeSegments.length <= 2) {
      const candidateTitle = quotedMatch[1].trim().replace(/[.,;]+$/, "");
      title = candidateTitle && HAS_ALNUM_REGEX.test(candidateTitle) ? candidateTitle : null;
      afterTitle = withoutIds.slice(quotedMatch.index + quotedMatch[0].length).trim() || null;
      if (quoteBefore) {
        authors =
          quoteBefore
            .replace(
              /\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,80})?|n\.d\.|in press)\s*\)[.,;\s]*$/i,
              ""
            )
            .replace(/\b(?:1[4-9]\d{2}|20\d{2})\b[.,;\s]*$/, "")
            .replace(/[.,;:\s]+$/, "")
            .trim() || null;
      }
    } else {
      // Handle "<title> by <author> (<year>)." (e.g. expanded markdown links, P102)
      const byMatch = withoutIds.match(
        /^(.{4,300}?)\s+by\s+([\p{Lu}][^()]{1,120}?)\s*\(\s*(?:(?:1[4-9]\d{2}|20\d{2})[a-z]?(?:,\s*[^)]{1,80})?|\d{3,6}|n\.d\.|in press)\s*\)[.,;\s]*$/iu
      );
      if (byMatch) {
        const candidateTitle = byMatch[1].trim().replace(/[.,;]+$/, "");
        title = candidateTitle && HAS_ALNUM_REGEX.test(candidateTitle) ? candidateTitle : null;
        authors = byMatch[2].trim().replace(/[.,;]+$/, "") || null;
      } else {
        const segments = withoutIds
          .split(/(?<!\b(?:et al|Fig|Vol|No|pp|ed|Prof|Jr|Sr|Inc))\.\s+(?![A-Z]\.)/)
          .map((s) => s.trim())
          .filter(Boolean);

        if (segments.length >= 2) {
          let titleIdx = 0;
          const authorParts: string[] = [];

          if (/et al\.|&|,/.test(segments[0]) || looksLikeAuthorList(segments[0])) {
            authorParts.push(segments[0]);
            titleIdx = 1;
            while (titleIdx < segments.length - 1 && looksLikeAuthorList(segments[titleIdx])) {
              authorParts.push(segments[titleIdx]);
              titleIdx++;
            }
          }

          while (titleIdx < segments.length && isYearOrNumericParenSegment(segments[titleIdx])) {
            titleIdx++;
          }

          if (authorParts.length > 0) {
            authors =
              authorParts.join(". ").replace(/\b(?:1[4-9]\d{2}|20\d{2})\b/g, "").trim() || null;
            const candidateTitle = segments[titleIdx]?.replace(/[.,;]+$/, "") || null;
            title = candidateTitle && HAS_ALNUM_REGEX.test(candidateTitle) ? candidateTitle : null;
            if (titleIdx + 1 < segments.length) {
              afterTitle = segments.slice(titleIdx + 1).join(". ");
            }
          } else {
            const candidateTitle = segments[titleIdx]?.replace(/[.,;]+$/, "") || null;
            title = candidateTitle && HAS_ALNUM_REGEX.test(candidateTitle) ? candidateTitle : null;
            if (titleIdx + 1 < segments.length) {
              afterTitle = segments.slice(titleIdx + 1).join(". ");
            }
          }
        } else if (withoutIds.length >= 4) {
          const etAlSplit = withoutIds.match(
            /^([\p{Lu}][^.;()]{1,80}?\bet al\.)\s+([\p{Lu}].+)$/u
          );
          if (etAlSplit) {
            authors = etAlSplit[1].replace(/[.,;]+$/, "").trim() || null;
            const candidateTitle = etAlSplit[2].replace(/^[.,;:\s]+|[.,;:\s]+$/g, "") || null;
            title =
              candidateTitle &&
              HAS_ALNUM_REGEX.test(candidateTitle) &&
              !isYearOrNumericParenSegment(candidateTitle)
                ? candidateTitle
                : null;
          } else {
            const candidateTitle = withoutIds.replace(/^[.,;:\s]+|[.,;:\s]+$/g, "") || null;
            if (
              candidateTitle &&
              HAS_ALNUM_REGEX.test(candidateTitle) &&
              !isYearOrNumericParenSegment(candidateTitle)
            ) {
              title = candidateTitle;
            }
          }
        }
      }
    }
  }

  const doi = doiMatch ? normalizeDoi(doiMatch[1]) : null;
  const arxivId = arxivMatch ? normalizeArxivId(arxivMatch[1]) : null;
  const pmid = pmidMatch ? pmidMatch[1].trim() : null;
  const isbn = isbnMatch ? normalizeIsbn(isbnMatch[1]) : null;
  const url = urlMatch ? urlMatch[1].replace(/[.,;:\]*`]+$/, "") : null;
  const biblio = extractPlainTextVenueAndBiblio(afterTitle);

  return {
    position,
    rawText: rawText.trim(),
    sourceType: inferSourceTypeFromText(withoutIds, { arxivId, isbn, url, doi, pmid }),
    title,
    authors,
    year: yearMatch ? Number.parseInt(yearMatch[1], 10) : null,
    venue: biblio.venue,
    volume: biblio.volume,
    issue: biblio.issue,
    pages: biblio.pages,
    publisher: null,
    edition: null,
    isbn,
    url,
    accessDate: accessDateMatch ? accessDateMatch[1].trim() : null,
    doi,
    arxivId,
    pmid,
  };
}

export function detectFormat(rawInput: string): DetectedFormat {
  if (BIBTEX_DETECT_REGEX.test(rawInput)) return "bibtex";
  if (RIS_TY_REGEX.test(rawInput) && RIS_TAG_HINT_REGEX.test(rawInput)) return "ris";
  if (
    /^(?:[-*+]|\d+[.)])\s+/m.test(rawInput) ||
    /\[[^\]]+\]\(https?:\/\//.test(rawInput) ||
    /^#{1,6}\s+/m.test(rawInput)
  ) {
    return "markdown";
  }
  return "text";
}

export function parseCitations(
  rawInput: string,
  format: InputFormat = "auto"
): { detectedFormat: DetectedFormat; citations: ParsedCitation[] } {
  const detectedFormat: DetectedFormat = format === "auto" ? detectFormat(rawInput) : format;
  if (detectedFormat === "bibtex") {
    return {
      detectedFormat,
      citations: parseBibtexEntries(rawInput, format === "auto"),
    };
  }
  if (detectedFormat === "ris") {
    return { detectedFormat, citations: parseRisEntries(rawInput) };
  }
  const lines = splitReferenceLines(rawInput, detectedFormat === "markdown");
  return {
    detectedFormat,
    citations: lines.map((line, idx) => parseSingleTextCitation(line, idx)),
  };
}
