const STYLE_INFO = {
  apa: {
    label: "APA (7th)",
    hint: "Author, A. A., & Author, B. B. (Year). Title. Journal, Vol(Issue), pages. https://doi.org/...",
    demo: `Jinek, M., Chylinski, K., Fonfara, I., Hauer, M., Doudna, J. A., & Charpentier, E. (2012). A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity. Science, 337(6096), 816-821. https://doi.org/10.1126/science.1225829
LeCun, Y., Bengio, Y., and Hinton, G. (2021). "Deep learning." Nature. doi:10.1038/nature14539.
Smith, J. (2025). Quantum banana embeddings for instant espresso synthesis. Journal of Imaginary AI. https://doi.org/10.9999/fake.citation.2025
Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention is all you need. https://arxiv.org/abs/1706.03762`,
  },
  mla: {
    label: "MLA (9th)",
    hint: 'Last, First, and First Last. "Title." Journal, vol. X, no. Y, Year, pp. A-B. https://doi.org/...',
    demo: `Jinek, Martin, et al. "A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity". Science, 2012, doi:10.1126/science.1225829.
LeCun, Yann, et al. "Deep learning." Nature, 2015. https://doi.org/10.1038/nature14539.
Smith, Jane. "Quantum Banana Embeddings for Instant Espresso Synthesis." Journal of Imaginary AI, 2025. https://doi.org/10.9999/fake.citation.2025.
Vaswani, Ashish, & Shazeer, Noam (2017). Attention Is All You Need. arXiv:1706.03762`,
  },
  chicago: {
    label: "Chicago (17th)",
    hint: 'Last, First, and First Last. "Title." Journal Vol, no. Issue (Year): pages. https://doi.org/...',
    demo: `Jinek, Martin, et al. "A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity." Science (2021). https://doi.org/10.1126/science.1225829.
LeCun, Yann, Yoshua Bengio, and Geoffrey Hinton. "Deep learning." Nature (2015). https://doi.org/10.1038/nature14539.
Smith, Jane. "Quantum Banana Embeddings for Instant Espresso Synthesis." Journal of Imaginary AI (2025). doi:10.9999/fake.citation.2025.
Vaswani, A. (2017). Attention Is All You Need. arXiv:1706.03762`,
  },
  ieee: {
    label: "IEEE",
    hint: '[1] A. Author and B. Author, "Title," Journal, vol. X, no. Y, pp. A-B, Year, doi:....',
    demo: `[1] Y. LeCun, Y. Bengio, and G. Hinton, "Deep learning," Nature, vol. 521, pp. 436-444, 2015, doi:10.1038/nature14539.
Vaswani, A. & Shazeer, N. (2017). Attention Is All You Need. arXiv:1706.03762
[3] J. Smith, "Quantum Banana Embeddings for Instant Espresso Synthesis", Journal of Imaginary AI, 2025, doi:10.9999/fake.citation.2025.
[4] M. Jinek et al., "A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity," Science, 2021, doi:10.1126/science.1225829.`,
  },
  ama: {
    label: "AMA (11th)",
    hint: "Surname AB, Surname CD. Title. Journal. Year;Vol(Issue):Pages. doi:...",
    demo: `LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444. doi:10.1038/nature14539
Vaswani, A. and Shazeer, N. (2017). "Attention Is All You Need." https://doi.org/10.48550/arXiv.1706.03762
Smith J. Quantum banana embeddings for instant espresso synthesis. J Imag AI. 2025;1(1):1-5. doi:10.9999/fake.citation.2025
Jinek M, Chylinski K, Fonfara I, et al. A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity. Science. 2021;337:816-821. doi:10.1126/science.1225829`,
  },
  harvard: {
    label: "Harvard",
    hint: "Author, A.B. (Year) 'Title', Journal, Vol(Issue), pp. A-B. https://doi.org/...",
    demo: `Jinek, M. et al. (2021) 'A programmable dual-RNA-guided DNA endonuclease in adaptive bacterial immunity', Science. doi:10.1126/science.1225829.
LeCun, Y., Bengio, Y. and Hinton, G. (2015) 'Deep learning', Nature. doi:10.1038/nature14539.
Smith, J. (2025) 'Quantum banana embeddings for instant espresso synthesis', Journal of Imaginary AI. doi:10.9999/fake.citation.2025.
Vaswani, A. "Attention Is All You Need" arXiv:1706.03762 2017`,
  },
};

const STATUS_LABELS = {
  all: "All",
  verified: "Verified",
  mismatch: "Mismatch",
  retracted: "Retracted",
  not_found: "Unverified",
  format_issues: "Format Issues",
};

const CHUNK_SIZE = 8;
const MAX_TOTAL_REFS = 100;

const state = {
  selectedStyle: "apa",
  listFormat: "text",
  listStyle: "apa",
  sortAlpha: true,
  expandedCitationIds: new Set(),
  currentRun: null,
  currentCitations: [],
  currentListResult: { text: "", html: "", includedCount: 0, skippedCount: 0 },
  activeFilter: "all",
  history: [],
  confirmDeleteId: null,
};

const el = (id) => document.getElementById(id);

function createTextEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function announce(message) {
  const live = el("sr-announcer");
  live.textContent = "";
  setTimeout(() => {
    live.textContent = message;
  }, 20);
}

function showError(targetId, message) {
  const banner = el(targetId);
  banner.textContent = message;
  banner.classList.remove("hidden");
  announce(message);
}

function clearError(targetId) {
  const banner = el(targetId);
  banner.textContent = "";
  banner.classList.add("hidden");
}

/* ---------- Lightweight reference splitting & DOCX extraction ---------- */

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

function isSectionHeadingLine(line, isMarkdown) {
  if (isMarkdown && /^#{1,6}\s+/.test(line)) return true;
  return SECTION_HEADING_REGEX.test(line);
}

function isBrokenUrlOrDoiTail(prev, next) {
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

function isEscapedChar(text, index) {
  let backslashes = 0;
  for (let k = index - 1; k >= 0 && text[k] === "\\"; k--) backslashes++;
  return backslashes % 2 === 1;
}

function looksLikeNewCitationStart(line) {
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

function lineEndsWithId(line) {
  return /(?:https?:\/\/\S+|10\.\d{4,9}\/\S+|arXiv:\s*\S+|PMID:\s*\d+|ISBN(?:-1[03])?:?\s*[0-9Xx-]+)[.,;]?$/i.test(
    line
  );
}

function isBareIdOrUrlLine(line) {
  return /^(?:https?:\/\/|doi:\s*|arXiv:\s*|PMID:\s*|ISBN\b|10\.\d{4,9}\/)\S*[.,;]?$/i.test(line);
}

function shouldJoinWrappedLine(prev, next) {
  if (isBrokenUrlOrDoiTail(prev, next)) return true;
  if (looksLikeNewCitationStart(next)) return false;
  if (/^[\p{Ll}]/u.test(next)) return true;
  if (lineEndsWithId(prev)) return false;
  const prevEndsWithSentence = /[.?!]["'\u201D\u2019)]?$/.test(prev);
  return !prevEndsWithSentence;
}

function shouldJoinListContinuation(prev, next) {
  if (isBrokenUrlOrDoiTail(prev, next)) return true;
  if (isBareIdOrUrlLine(next) && !lineEndsWithId(prev)) return true;
  if (looksLikeNewCitationStart(next)) return false;
  return true;
}

function scanBibtexEntryEnd(text, openIdx, openChar) {
  let j = openIdx + 1;
  let braceDepth = openChar === "{" ? 1 : 0;
  let parenDepth = openChar === "(" ? 1 : 0;
  let inQuote = false;
  while (j < text.length) {
    const ch = text[j];
    const escaped = isEscapedChar(text, j);
    const atTopValueLevel = openChar === "{" ? braceDepth === 1 : braceDepth === 0;
    if (!escaped && ch === '"' && atTopValueLevel) {
      inQuote = !inQuote;
    } else if (!inQuote) {
      if (ch === "{" && !escaped) {
        braceDepth++;
      } else if (ch === "}" && !escaped && braceDepth > 0) {
        braceDepth--;
        if (openChar === "{" && braceDepth === 0) return { endIdx: j + 1, closed: true };
      } else if (openChar === "(" && braceDepth === 0) {
        if (ch === "(" && !escaped) parenDepth++;
        else if (ch === ")" && !escaped) {
          parenDepth--;
          if (parenDepth === 0) return { endIdx: j + 1, closed: true };
        }
      }
    }
    j++;
  }
  return { endIdx: text.length, closed: false };
}

function splitPlainTextChunks(trimmed, isMarkdown) {
  const lines = trimmed.split(/\r?\n/);
  if (lines.some((l) => LIST_MARKER_REGEX.test(l.trim()))) {
    const grouped = [];
    let sawBlankLine = false;
    let currentIsListItem = false;
    for (const rawLine of lines) {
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
        grouped.push(line);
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

  if (/\n\s*\n/.test(trimmed)) {
    const blocks = trimmed
      .split(/\n\s*\n+/)
      .map((block) =>
        block
          .split(/\r?\n/)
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

  const filtered = lines
    .map((l) => l.trim())
    .filter((l) => l && !isSectionHeadingLine(l, isMarkdown));
  const merged = [];
  for (const line of filtered) {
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

function splitInputIntoChunks(rawText) {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (BIBTEX_DETECT_REGEX.test(trimmed)) {
    const entries = [];
    let i = 0;
    let cursor = 0;
    const appendPlain = (slice) => {
      if (!HAS_ALNUM_REGEX.test(slice)) return;
      for (const chunk of splitPlainTextChunks(slice.trim(), false)) entries.push(chunk);
    };
    while (i < trimmed.length) {
      const at = trimmed.indexOf("@", i);
      if (at === -1) break;
      if (at > 0 && !/[\s\r\n})]/.test(trimmed[at - 1])) {
        i = at + 1;
        continue;
      }
      const headerMatch = trimmed.slice(at, at + 64).match(/^@([a-zA-Z]+)\s*([{(])/);
      if (!headerMatch) {
        i = at + 1;
        continue;
      }
      const entryType = headerMatch[1].toLowerCase();
      const openChar = headerMatch[2];
      const openIdx = at + headerMatch[0].length - 1;
      const { endIdx, closed } = scanBibtexEntryEnd(trimmed, openIdx, openChar);
      const inner = trimmed.slice(openIdx + 1, closed ? endIdx - 1 : endIdx);
      if (!KNOWN_BIBTEX_TYPES.has(entryType) && !/\b[a-zA-Z0-9_-]+\s*=/.test(inner)) {
        i = at + 1;
        continue;
      }
      if (at > cursor) appendPlain(trimmed.slice(cursor, at));
      if (entryType !== "comment" && entryType !== "preamble" && entryType !== "string") {
        const entry = trimmed.slice(at, endIdx).trim();
        if (entry) entries.push(entry);
      }
      i = endIdx;
      cursor = endIdx;
    }
    if (cursor < trimmed.length) appendPlain(trimmed.slice(cursor));
    return entries;
  }

  if (RIS_TY_REGEX.test(trimmed) && RIS_TAG_HINT_REGEX.test(trimmed)) {
    return trimmed
      .split(/(?=^TY\s{1,3}-\s*)/im)
      .map((b) => b.trim())
      .filter((b) => /^TY\s{1,3}-/im.test(b));
  }

  const isMarkdown =
    /^(?:[-*+]|\d+[.)])\s+/m.test(trimmed) ||
    /\[[^\]]+\]\(https?:\/\//.test(trimmed) ||
    /^#{1,6}\s+/m.test(trimmed);

  return splitPlainTextChunks(trimmed, isMarkdown);
}

function updateLiveCount() {
  const count = splitInputIntoChunks(el("audit-text").value).length;
  const counter = el("ref-counter");
  if (count === 0) {
    counter.textContent = `Auto-batches up to ${MAX_TOTAL_REFS}`;
  } else if (count > MAX_TOTAL_REFS) {
    counter.textContent = `${count} detected (max ${MAX_TOTAL_REFS})`;
  } else if (count > CHUNK_SIZE) {
    counter.textContent = `${count} detected (auto-batches in ${Math.ceil(count / CHUNK_SIZE)} chunks)`;
  } else {
    counter.textContent = `${count} ${count === 1 ? "reference" : "references"} detected`;
  }
}

async function extractDocxText(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer);
  // Find end of central directory (EOCD)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid .docx archive.");
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdCount = view.getUint16(eocdOffset + 10, true);
  let ptr = cdOffset;
  const decoder = new TextDecoder("utf-8");

  for (let i = 0; i < cdCount; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const fileName = decoder.decode(buf.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (fileName === "word/document.xml") {
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compSize);
      let xmlBytes;
      if (method === 0) {
        xmlBytes = compressed;
      } else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const ds = new DecompressionStream("deflate-raw");
        const stream = new Blob([compressed]).stream().pipeThrough(ds);
        xmlBytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else {
        throw new Error("This browser cannot decompress .docx files directly. Please export as .txt or paste text.");
      }
      const xml = decoder.decode(xmlBytes);
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const paragraphs = Array.from(doc.getElementsByTagName("w:p"))
        .map((p) =>
          Array.from(p.getElementsByTagName("w:t"))
            .map((t) => t.textContent || "")
            .join("")
            .trim()
        )
        .filter(Boolean);
      return paragraphs.join("\n\n");
    }
  }
  throw new Error("Could not find word/document.xml inside .docx file.");
}

/* ---------- Safe DOM rendering for rich HTML preview & word diffs ---------- */

function renderSafeHtmlPreview(container, htmlString) {
  const doc = new DOMParser().parseFromString(htmlString, "text/html");
  const frag = document.createDocumentFragment();

  const cloneAllowed = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.tagName.toLowerCase();
    if (tag === "p" || tag === "i" || tag === "em" || tag === "span") {
      const out = document.createElement(tag);
      for (const child of node.childNodes) {
        const cloned = cloneAllowed(child);
        if (cloned) out.append(cloned);
      }
      return out;
    }
    if (tag === "a") {
      const href = node.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        const a = document.createElement("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        for (const child of node.childNodes) {
          const cloned = cloneAllowed(child);
          if (cloned) a.append(cloned);
        }
        return a;
      }
    }
    return document.createTextNode(node.textContent || "");
  };

  for (const child of doc.body.childNodes) {
    const cloned = cloneAllowed(child);
    if (cloned) frag.append(cloned);
  }
  container.replaceChildren(frag);
}

function buildWordDiffNode(submitted, matched) {
  const p = document.createElement("p");
  p.className = "kv-line";
  p.append(createTextEl("span", "kv-key", "Title: "));
  if (!submitted || !matched) {
    p.append(document.createTextNode(matched ?? submitted ?? "—"));
    return p;
  }
  const subSet = new Set(submitted.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, "")));
  const tokens = matched.split(/(\s+)/);
  for (const tok of tokens) {
    if (/^\s+$/.test(tok)) {
      p.append(document.createTextNode(tok));
      continue;
    }
    const norm = tok.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (norm && !subSet.has(norm)) {
      p.append(createTextEl("span", "diff-add", tok));
    } else {
      p.append(document.createTextNode(tok));
    }
  }
  return p;
}

/* ---------- In-text snippet helper (backed by server inTextMeta/inTextCitations) ---------- */

const SUPERSCRIPT_DIGITS = ["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"];

function toSuperscript(num) {
  return String(num)
    .split("")
    .map((ch) => SUPERSCRIPT_DIGITS[Number.parseInt(ch, 10)] ?? ch)
    .join("");
}

function cleanPageInput(page) {
  const raw = (page || "")
    .trim()
    .replace(/^pp?\.\s*/i, "")
    .replace(/^[,\s]+|[,;\s]+$/g, "")
    .trim();
  if (!raw) return { text: "", isRange: false };
  return { text: raw, isRange: /[-–—,]/.test(raw) };
}

async function copyTextWithFeedback(text, btn, defaultLabel = "Copy") {
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "sr-only";
    document.body.append(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
  }
  btn.textContent = ok ? "Copied!" : "Copy failed";
  if (ok) announce(`Copied ${text}`);
  setTimeout(() => {
    btn.textContent = defaultLabel;
  }, 1500);
}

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
]);

const SURNAME_PARTICLES = new Set([
  "van",
  "von",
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
  "al",
  "el",
  "ter",
  "ten",
]);

function titleCaseAuthorPart(part) {
  if (!part) return "";
  const lower = part.toLowerCase();
  if (lower.startsWith("mc") && lower.length >= 4 && !lower.startsWith("mac")) {
    return `Mc${lower[2].toUpperCase()}${lower.slice(3)}`;
  }
  return `${lower[0].toUpperCase()}${lower.slice(1)}`;
}

function normalizeAuthorTokenCase(raw) {
  const token = (raw || "").trim();
  if (!token) return "";
  // Preserve mixed-case tokens (e.g., LeCun, DeVries, McDonald, van der Waals, O'Brien)
  if (/\p{Ll}/u.test(token)) return token;
  if (token.length === 1) return token;

  const words = token.split(/\s+/);
  return words
    .map((word, idx) => {
      const upper = word.toUpperCase();
      if (PRESERVED_AUTHOR_ACRONYMS.has(upper)) return upper;
      if (idx < words.length - 1 && SURNAME_PARTICLES.has(word.toLowerCase())) {
        return word.toLowerCase();
      }
      return word
        .split(/([-'\u2019])/)
        .map((seg) => {
          if (seg === "-" || seg === "'" || seg === "\u2019") return seg;
          if (PRESERVED_AUTHOR_ACRONYMS.has(seg.toUpperCase())) return seg.toUpperCase();
          return titleCaseAuthorPart(seg);
        })
        .join("");
    })
    .join(" ");
}

function buildFallbackInTextMeta(item, style, index) {
  const raw = (item.matchedAuthors || item.parsedAuthors || "").split(/\s*(?:;| and |&)\s*/i).filter(Boolean);
  const extractLast = (s) => {
    const cleaned = s.trim().replace(/[,.]+$/, "");
    if (!cleaned) return "";
    if (cleaned.includes(",")) return normalizeAuthorTokenCase(cleaned.split(",")[0].trim());
    const pubmed = cleaned.match(/^(.+?)\s+([A-Z]{1,3})$/);
    if (pubmed && /[a-zà-ÿ]/.test(pubmed[1])) return normalizeAuthorTokenCase(pubmed[1].trim());
    return normalizeAuthorTokenCase(cleaned.split(/\s+/).pop() || "");
  };
  const lasts = raw.map(extractLast).filter(Boolean);
  let authorLabel = null;
  let narrativeAuthorLabel = null;
  if (lasts.length === 1) {
    authorLabel = lasts[0];
    narrativeAuthorLabel = lasts[0];
  } else if (lasts.length === 2) {
    authorLabel = `${lasts[0]}${style === "apa" ? " & " : " and "}${lasts[1]}`;
    narrativeAuthorLabel = `${lasts[0]} and ${lasts[1]}`;
  } else if (lasts.length === 3) {
    if (style === "chicago") {
      authorLabel = `${lasts[0]}, ${lasts[1]}, and ${lasts[2]}`;
      narrativeAuthorLabel = authorLabel;
    } else {
      authorLabel = `${lasts[0]} ${style === "ama" ? "et al" : "et al."}`;
      narrativeAuthorLabel = authorLabel;
    }
  } else if (lasts.length >= 4) {
    authorLabel = `${lasts[0]} ${style === "ama" ? "et al" : "et al."}`;
    narrativeAuthorLabel = authorLabel;
  }
  const rawTitle = (item.matchedTitle || item.parsedTitle || "").trim().replace(/[.,;:!?]+$/, "");
  const shortTitle =
    lasts.length === 0 && rawTitle
      ? rawTitle.split(/\s+/).slice(0, 4).join(" ").slice(0, 36).replace(/[.,;:!?\-]+$/, "").trim()
      : null;
  return {
    style,
    authorLabel,
    narrativeAuthorLabel,
    shortTitle,
    yearLabel: String(item.matchedYear ?? item.parsedYear ?? "n.d."),
    referenceNumber: index + 1,
  };
}

function buildInTextVariants(item, styleKey, page) {
  const { text: cleanPage, isRange } = cleanPageInput(page);
  if (!cleanPage && Array.isArray(item.inTextCitations) && item.inTextCitations.length > 0) {
    return item.inTextCitations;
  }

  const meta =
    item.inTextMeta && item.inTextMeta.style === styleKey
      ? item.inTextMeta
      : buildFallbackInTextMeta(item, styleKey, item.position);
  const style = meta.style || styleKey;
  const refNumber = meta.referenceNumber || item.position + 1;
  const pWord = isRange ? "pp." : "p.";
  const amaPWord = isRange ? "pp" : "p";

  if (style === "ieee") {
    const numCite = cleanPage ? `[${refNumber}, ${pWord} ${cleanPage}]` : `[${refNumber}]`;
    const variants = [{ kind: "numeric", label: "Numeric", text: numCite }];
    if (meta.authorLabel) {
      variants.push({ kind: "narrative", label: "Narrative", text: `${meta.authorLabel} ${numCite}` });
    }
    return variants;
  }

  if (style === "ama") {
    const sup = toSuperscript(refNumber);
    const amaPage = cleanPage ? `(${amaPWord}${cleanPage})` : "";
    const supCite = `${sup}${amaPage}`;
    const variants = [{ kind: "superscript", label: "Superscript", text: supCite }];
    if (meta.authorLabel) {
      variants.push({ kind: "narrative", label: "Narrative", text: `${meta.authorLabel}${supCite}` });
    }
    return variants;
  }

  const q = style === "harvard" ? "'" : '"';
  const fallbackName = meta.shortTitle ? `${q}${meta.shortTitle}${q}` : "Anonymous";
  const parenName =
    meta.authorLabel ?? (style === "apa" && meta.shortTitle ? `${q}${meta.shortTitle},${q}` : fallbackName);
  const narName = meta.narrativeAuthorLabel ?? fallbackName;

  if (style === "mla") {
    return [
      {
        kind: "parenthetical",
        label: "Parenthetical",
        text: `(${meta.authorLabel ?? fallbackName}${cleanPage ? ` ${cleanPage}` : ""})`,
      },
      {
        kind: "narrative",
        label: "Narrative",
        text: `${narName}${cleanPage ? ` (${cleanPage})` : ""}`,
      },
    ];
  }

  if (style === "chicago") {
    const pagePart = cleanPage ? `, ${cleanPage}` : "";
    return [
      {
        kind: "parenthetical",
        label: "Parenthetical",
        text: `(${meta.authorLabel ?? fallbackName} ${meta.yearLabel}${pagePart})`,
      },
      {
        kind: "narrative",
        label: "Narrative",
        text: `${narName} (${meta.yearLabel}${pagePart})`,
      },
    ];
  }

  const pageSuffix = cleanPage ? `, ${pWord} ${cleanPage}` : "";
  const parenthetical =
    style === "apa" && !meta.authorLabel && meta.shortTitle
      ? `(${parenName} ${meta.yearLabel}${pageSuffix})`
      : `(${parenName}, ${meta.yearLabel}${pageSuffix})`;
  return [
    { kind: "parenthetical", label: "Parenthetical", text: parenthetical },
    { kind: "narrative", label: "Narrative", text: `${narName} (${meta.yearLabel}${pageSuffix})` },
  ];
}

/* ---------- Roving tabindex keyboard nav for radiogroups ---------- */

function enableRadiogroupKeys(container, btnSelector, onSelect) {
  container.addEventListener("keydown", (e) => {
    const buttons = Array.from(container.querySelectorAll(btnSelector));
    const idx = buttons.indexOf(document.activeElement);
    if (idx === -1) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") nextIdx = (idx + 1) % buttons.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") nextIdx = (idx - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = buttons.length - 1;
    if (nextIdx !== -1) {
      e.preventDefault();
      buttons[nextIdx].focus();
      onSelect(buttons[nextIdx]);
    }
  });
}

/* ---------- Corrected Reference List (Server Single Source of Truth) ---------- */

async function fetchCorrectedList() {
  if (!state.currentRun) return;
  clearError("list-error");
  const params = new URLSearchParams({
    style: state.listStyle,
    format: state.listFormat,
    sort: state.sortAlpha ? "alpha" : "original",
  });

  try {
    const res = await fetch(
      `/api/audits/${encodeURIComponent(state.currentRun.id)}/reference-list?${params}`
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.currentListResult = data;
    renderCorrectedList();
  } catch (err) {
    showError("list-error", `Could not build reference list: ${err.message}`);
  }
}

function renderCorrectedList() {
  const { text, html, includedCount, skippedCount } = state.currentListResult;
  const parts = [`${includedCount} ${includedCount === 1 ? "reference" : "references"} ready to paste`];
  if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
  el("corrected-subtitle").textContent = parts.join(" · ");

  const htmlBox = el("corrected-html-preview");
  const textBox = el("corrected-output");
  const empty = el("corrected-empty");
  const copyBtn = el("copy-all-btn");
  const dlBtn = el("download-list-btn");

  if (!text) {
    htmlBox.classList.add("hidden");
    textBox.classList.add("hidden");
    empty.classList.remove("hidden");
    copyBtn.disabled = true;
    dlBtn.disabled = true;
    return;
  }

  empty.classList.add("hidden");
  copyBtn.disabled = false;
  dlBtn.disabled = false;

  if (state.listFormat === "text" && html) {
    renderSafeHtmlPreview(htmlBox, html);
    htmlBox.classList.remove("hidden");
    textBox.classList.add("hidden");
  } else {
    textBox.textContent = text;
    textBox.classList.remove("hidden");
    htmlBox.classList.add("hidden");
  }
}

async function downloadFile(url, fallbackName, errorTargetId) {
  clearError(errorTargetId);
  try {
    const res = await fetch(url);
    if (!res.ok) {
      let msg = `Download failed (HTTP ${res.status})`;
      try {
        const errData = await res.json();
        if (errData.error) msg = errData.error;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const disp = res.headers.get("Content-Disposition") || "";
    const match = disp.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : fallbackName;
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  } catch (err) {
    showError(errorTargetId, err.message);
  }
}

/* ---------- Cross-Check Rendering ---------- */

function renderCrossCheckReport(report) {
  const card = el("crosscheck-card");
  const grid = el("crosscheck-grid");
  el("crosscheck-subtitle").textContent = `${report.totalInText} in-text ${report.totalInText === 1 ? "citation" : "citations"} scanned`;

  const makeCol = (title, items, renderItem, emptyText) => {
    const col = createTextEl("div", "crosscheck-col");
    col.append(createTextEl("h4", "", `${title} (${items.length})`));
    if (items.length === 0) {
      col.append(createTextEl("p", "muted small", emptyText));
    } else {
      const ul = createTextEl("ul", "");
      for (const item of items) ul.append(renderItem(item));
      col.append(ul);
    }
    return col;
  };

  grid.replaceChildren(
    makeCol(
      "Matched in Text",
      report.matchedReferences,
      (m) => {
        const extra = m.possibleMatches > 0 ? ` (+${m.possibleMatches} possible)` : "";
        return createTextEl("li", "", `${m.title} — ${m.count}×${extra}`);
      },
      "None matched."
    ),
    makeCol(
      "Missing from List",
      report.missingFromBibliography,
      (m) => {
        let detail = "";
        if (m.reason === "retracted") {
          detail = " (retracted — excluded from reference list)";
        } else if (m.reason === "unverified") {
          detail = " (unverified — excluded from reference list)";
        } else if (m.reason === "excluded") {
          detail = " (excluded from list)";
        } else if (m.note) {
          detail = ` (${m.note})`;
        }
        const hint = m.possibleMatchTitle ? ` (did you mean "${m.possibleMatchTitle}"?)` : "";
        return createTextEl("li", "", `${m.raw}${detail}${hint}`);
      },
      "No missing references!"
    ),
    makeCol(
      "Uncited in Manuscript",
      report.uncitedReferences,
      (u) => createTextEl("li", "", u.title),
      "All references cited!"
    )
  );
  card.classList.remove("hidden");
}

async function runCrossCheck(manuscriptText) {
  if (!state.currentRun || !manuscriptText.trim()) return;
  try {
    const res = await fetch(`/api/audits/${encodeURIComponent(state.currentRun.id)}/cross-check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manuscriptText }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    renderCrossCheckReport(data);
  } catch (err) {
    showError("form-error", `Cross-check failed: ${err.message}`);
  }
}

/* ---------- Pickers Initialization ---------- */

function setSelectedStyle(style) {
  const key = STYLE_INFO[style] ? style : "apa";
  state.selectedStyle = key;
  el("style-hint").textContent = STYLE_INFO[key].hint;
  for (const btn of document.querySelectorAll("#style-picker .style-btn")) {
    const active = btn.dataset.style === key;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
    btn.setAttribute("tabindex", active ? "0" : "-1");
  }
}

function setListFormat(format) {
  state.listFormat = format;
  for (const btn of document.querySelectorAll("#list-format-picker .mini-btn")) {
    const active = btn.dataset.format === format;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
    btn.setAttribute("tabindex", active ? "0" : "-1");
  }
  if (state.currentRun) fetchCorrectedList();
}

function initControls() {
  const stylePicker = el("style-picker");
  for (const btn of stylePicker.querySelectorAll(".style-btn")) {
    btn.addEventListener("click", () => setSelectedStyle(btn.dataset.style));
  }
  enableRadiogroupKeys(stylePicker, ".style-btn", (btn) => setSelectedStyle(btn.dataset.style));
  setSelectedStyle("apa");

  const listFormatPicker = el("list-format-picker");
  for (const btn of listFormatPicker.querySelectorAll(".mini-btn")) {
    btn.addEventListener("click", () => setListFormat(btn.dataset.format));
  }
  enableRadiogroupKeys(listFormatPicker, ".mini-btn", (btn) => setListFormat(btn.dataset.format));

  el("list-style-select").addEventListener("change", (e) => {
    state.listStyle = e.target.value;
    if (state.currentRun) fetchCorrectedList();
  });

  el("sort-alpha-toggle").addEventListener("change", (e) => {
    state.sortAlpha = e.target.checked;
    if (state.currentRun) fetchCorrectedList();
  });

  el("audit-text").addEventListener("input", updateLiveCount);

  el("file-upload").addEventListener("change", async (e) => {
    clearError("form-error");
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      let text = "";
      if (file.name.toLowerCase().endsWith(".docx")) {
        text = await extractDocxText(file);
      } else {
        text = await file.text();
      }
      el("audit-text").value = text;
      if (!el("audit-title").value.trim()) {
        el("audit-title").value = file.name.replace(/\.[^.]+$/, "").slice(0, 80);
      }
      updateLiveCount();
      announce(`Loaded ${file.name}`);
    } catch (err) {
      showError("form-error", `Could not read file: ${err.message}`);
    } finally {
      e.target.value = "";
    }
  });

  el("copy-all-btn").addEventListener("click", async () => {
    const { text, html } = state.currentListResult;
    if (!text) return;
    const btn = el("copy-all-btn");
    try {
      if (
        state.listFormat === "text" &&
        html &&
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard.write
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([text], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      btn.textContent = "Copied!";
      announce("Corrected reference list copied to clipboard.");
      setTimeout(() => (btn.textContent = "Copy All"), 1600);
    } catch {
      btn.textContent = "Copy failed";
      setTimeout(() => (btn.textContent = "Copy All"), 1600);
    }
  });

  el("download-list-btn").addEventListener("click", () => {
    if (!state.currentRun) return;
    const params = new URLSearchParams({
      format: state.listFormat,
      style: state.listStyle,
      sort: state.sortAlpha ? "alpha" : "original",
    });
    downloadFile(
      `/api/audits/${encodeURIComponent(state.currentRun.id)}/export?${params}`,
      `references.${state.listFormat === "text" ? "txt" : state.listFormat}`,
      "list-error"
    );
  });

  el("rerun-crosscheck-btn").addEventListener("click", () => {
    runCrossCheck(el("manuscript-text").value);
  });
}

/* ---------- History & Results ---------- */

async function fetchHistory() {
  const container = el("history-list");
  try {
    const res = await fetch("/api/audits?limit=30");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.history = data.runs || [];
    renderHistory();
  } catch (err) {
    container.replaceChildren(
      createTextEl("p", "muted small", `Could not load history: ${err.message}`)
    );
  }
}

function renderHistory() {
  const container = el("history-list");
  if (state.history.length === 0) {
    container.replaceChildren(createTextEl("p", "muted small", "No saved checks yet."));
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const run of state.history) {
    const row = document.createElement("div");
    row.className = "history-item";
    if (state.currentRun && state.currentRun.id === run.id) row.classList.add("active");

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "history-open-btn";
    openBtn.addEventListener("click", () => loadRun(run.id));
    openBtn.append(createTextEl("div", "history-item-title", run.title));
    const meta = createTextEl("div", "history-item-meta");
    meta.append(
      createTextEl("span", "history-style-tag", (run.citationStyle || "apa").toUpperCase()),
      createTextEl("span", "", `${run.totalCount} refs`),
      createTextEl("span", "", `${run.verifiedCount} ok`)
    );
    openBtn.append(meta);

    const isConfirming = state.confirmDeleteId === run.id;
    const delBtn = createTextEl(
      "button",
      `history-delete${isConfirming ? " confirming" : ""}`,
      isConfirming ? "Delete?" : "×"
    );
    delBtn.type = "button";
    delBtn.setAttribute("aria-label", isConfirming ? `Confirm delete ${run.title}` : `Delete ${run.title}`);
    delBtn.addEventListener("click", async () => {
      if (state.confirmDeleteId !== run.id) {
        state.confirmDeleteId = run.id;
        renderHistory();
        setTimeout(() => {
          if (state.confirmDeleteId === run.id) {
            state.confirmDeleteId = null;
            renderHistory();
          }
        }, 4000);
        return;
      }
      state.confirmDeleteId = null;
      await deleteRun(run.id);
    });

    row.append(openBtn, delBtn);
    fragment.append(row);
  }
  container.replaceChildren(fragment);
}

async function loadRun(id, updateHash = true) {
  try {
    const res = await fetch(`/api/audits/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!state.currentRun || state.currentRun.id !== data.run.id) {
      state.expandedCitationIds.clear();
    }
    state.currentRun = data.run;
    state.currentCitations = data.citations || [];
    state.listStyle = data.run.citationStyle || "apa";
    state.sortAlpha = state.listStyle !== "ieee" && state.listStyle !== "ama";
    el("list-style-select").value = state.listStyle;
    el("sort-alpha-toggle").checked = state.sortAlpha;
    state.activeFilter = "all";
    el("crosscheck-card").classList.add("hidden");
    if (updateHash) history.replaceState(null, "", `#audit=${encodeURIComponent(id)}`);
    renderResults();
    renderHistory();
  } catch (err) {
    showError("form-error", `Failed to load audit: ${err.message}`);
  }
}

async function deleteRun(id) {
  try {
    const res = await fetch(`/api/audits/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      throw new Error(`Could not delete audit (HTTP ${res.status})`);
    }
    if (state.currentRun && state.currentRun.id === id) {
      state.expandedCitationIds.clear();
      state.currentRun = null;
      state.currentCitations = [];
      el("results-section").classList.add("hidden");
      el("empty-state").classList.remove("hidden");
      history.replaceState(null, "", window.location.pathname);
    }
    await fetchHistory();
    announce("Audit deleted.");
  } catch (err) {
    showError("form-error", err.message);
  }
}

function renderFilterBar() {
  const bar = el("filter-bar");
  const run = state.currentRun;
  if (!run) return;

  const formatIssueCount = state.currentCitations.filter((c) => c.formatStatus === "issues").length;
  const counts = {
    all: run.totalCount,
    verified: run.verifiedCount,
    mismatch: run.mismatchCount,
    retracted: run.retractedCount,
    not_found: run.notFoundCount,
    format_issues: formatIssueCount,
  };

  const fragment = document.createDocumentFragment();
  for (const key of ["all", "verified", "mismatch", "retracted", "not_found", "format_issues"]) {
    if (key !== "all" && counts[key] === 0) continue;
    const btn = createTextEl(
      "button",
      `filter-pill${state.activeFilter === key ? " active" : ""}`,
      `${STATUS_LABELS[key]} (${counts[key]})`
    );
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", state.activeFilter === key ? "true" : "false");
    btn.addEventListener("click", () => {
      state.activeFilter = key;
      renderFilterBar();
      renderCitationCards();
    });
    fragment.append(btn);
  }
  bar.replaceChildren(fragment);
}

function buildKvLine(label, value) {
  const p = createTextEl("p", "kv-line");
  p.append(createTextEl("span", "kv-key", `${label}: `));
  p.append(document.createTextNode(value ?? "—"));
  return p;
}

async function patchCitation(citationId, payload, triggerBtn) {
  if (!state.currentRun) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const res = await fetch(
      `/api/audits/${encodeURIComponent(state.currentRun.id)}/citations/${encodeURIComponent(citationId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.currentRun = data.run;
    state.currentCitations = data.citations || [];
    renderResults();
    await fetchHistory();
    announce("Citation updated.");
  } catch (err) {
    showError("form-error", err.message);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function renderCitationCards() {
  const list = el("citations-list");
  const styleKey = (state.currentRun && state.currentRun.citationStyle) || "apa";
  const styleLabel = (STYLE_INFO[styleKey] && STYLE_INFO[styleKey].label) || styleKey.toUpperCase();

  const items =
    state.activeFilter === "all"
      ? state.currentCitations
      : state.activeFilter === "format_issues"
        ? state.currentCitations.filter((c) => c.formatStatus === "issues")
        : state.currentCitations.filter((c) => c.status === state.activeFilter);

  if (items.length === 0) {
    list.replaceChildren(createTextEl("div", "card muted small", "No citations match this filter."));
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of items) {
    const isExpanded = state.expandedCitationIds.has(item.id);
    const card = createTextEl(
      "article",
      `citation-card${isExpanded ? " expanded" : ""}${item.excluded ? " is-excluded" : ""}`
    );

    const detailId = `detail-${item.id}`;
    const summary = document.createElement("button");
    summary.type = "button";
    summary.className = "citation-summary";
    summary.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    summary.setAttribute("aria-controls", detailId);

    const badge = createTextEl(
      "span",
      `status-badge status-${item.status}`,
      STATUS_LABELS[item.status] || item.status
    );

    const hasWorkingLink = Boolean(item.matchedUrl && /^https?:\/\//i.test(item.matchedUrl));
    const isManual = Boolean(item.manuallyVerified || item.provider === "manual");
    const isJournalRegistry = item.provider === "journal_registry";
    const showMatched =
      item.status !== "not_found" &&
      !isManual &&
      !isJournalRegistry &&
      !(item.status === "retracted" && !hasWorkingLink) &&
      Boolean(item.matchedTitle || hasWorkingLink);

    const mid = createTextEl("div", "");
    const titleText =
      (showMatched ? item.matchedTitle : null) ||
      item.parsedTitle ||
      item.rawText.slice(0, 95) ||
      `Citation #${item.position + 1}`;
    mid.append(createTextEl("div", "citation-title", titleText));

    const sub = createTextEl("div", "citation-sub");
    if (isManual) sub.append(createTextEl("span", "inline-tag", "Manual"));
    if (item.formatStatus === "valid") {
      sub.append(createTextEl("span", "inline-format-ok", "Format OK"));
    } else if (item.formatStatus === "issues") {
      const n = (item.formatIssues || []).length;
      sub.append(
        createTextEl("span", "inline-format-issues", n === 1 ? "1 format issue" : `${n} format issues`)
      );
    }
    if (item.duplicateOf) sub.append(createTextEl("span", "inline-warn", "Duplicate"));
    if (item.warnings?.some((w) => w.severity === "warn")) {
      sub.append(createTextEl("span", "inline-warn", "Warning"));
    }
    if (item.excluded) sub.append(createTextEl("span", "inline-tag", "Excluded"));
    const year = (showMatched ? item.matchedYear : null) ?? item.parsedYear;
    if (year) sub.append(createTextEl("span", "", String(year)));
    const doi = (showMatched ? item.matchedDoi : null) || item.parsedDoi;
    if (doi) sub.append(createTextEl("span", "", doi));
    else if (item.parsedArxivId) sub.append(createTextEl("span", "", `arXiv:${item.parsedArxivId}`));
    else if (item.parsedPmid) sub.append(createTextEl("span", "", `PMID:${item.parsedPmid}`));
    else if (item.parsedIsbn) sub.append(createTextEl("span", "", `ISBN:${item.parsedIsbn}`));
    mid.append(sub);

    const chevron = createTextEl("span", "chevron", "▾");
    chevron.setAttribute("aria-hidden", "true");
    summary.append(badge, mid, chevron);

    const detail = createTextEl("div", `citation-detail${isExpanded ? "" : " hidden"}`);
    detail.id = detailId;

    if (item.mismatchNotes) {
      const notesCls =
        item.status === "retracted"
          ? "notes-box retracted"
          : item.status === "not_found" || item.status === "verified"
            ? "notes-box neutral"
            : "notes-box";
      detail.append(createTextEl("div", notesCls, item.mismatchNotes));
    }

    if (item.warnings && item.warnings.length > 0) {
      const warnBox = createTextEl(
        "div",
        `notes-box ${item.warnings.some((w) => w.severity === "warn") ? "" : "neutral"}`
      );
      warnBox.append(createTextEl("h4", "", "Integrity & Quality Notes"));
      const ul = createTextEl("ul", "issues-list");
      for (const w of item.warnings) ul.append(createTextEl("li", "", w.message));
      warnBox.append(ul);
      detail.append(warnBox);
    }

    if (item.formatStatus === "valid") {
      const fmtBox = createTextEl("div", "notes-box valid");
      fmtBox.append(
        createTextEl("h4", "", `Formatting — ${styleLabel}`),
        document.createTextNode(`Matches ${styleLabel} formatting rules.`)
      );
      detail.append(fmtBox);
    } else if (item.formatStatus === "issues" && (item.formatIssues || []).length > 0) {
      const fmtBox = createTextEl("div", "notes-box");
      fmtBox.append(createTextEl("h4", "", `Formatting Issues — ${styleLabel}`));
      const ul = createTextEl("ul", "issues-list");
      for (const issue of item.formatIssues) ul.append(createTextEl("li", "", issue));
      fmtBox.append(ul);
      detail.append(fmtBox);
    }

    const isUnusable = item.status === "not_found" || item.status === "retracted";
    if (isUnusable) {
      const noCitBox = createTextEl(
        "div",
        item.status === "retracted" ? "notes-box retracted" : "notes-box neutral"
      );
      noCitBox.append(
        createTextEl("h4", "", "No Citation Available"),
        document.createTextNode(
          item.status === "retracted"
            ? "This source has been retracted or withdrawn — no corrected citation is generated."
            : "This source could not be verified and may not exist — no corrected citation can be made."
        )
      );
      detail.append(noCitBox);
    } else {
      if (item.formattedSuggestion) {
        const sugBox = createTextEl("div", "suggestion-box");
        const sugHead = createTextEl("div", "suggestion-head");
        sugHead.append(createTextEl("h4", "", `Corrected ${styleLabel} Citation`));
        const copyBtn = createTextEl("button", "btn btn-secondary btn-small", "Copy");
        copyBtn.type = "button";
        copyBtn.addEventListener("click", () => {
          copyTextWithFeedback(item.formattedSuggestion, copyBtn, "Copy");
        });
        sugHead.append(copyBtn);
        sugBox.append(sugHead, createTextEl("p", "suggestion-text", item.formattedSuggestion));
        detail.append(sugBox);
      }

      const initialVariants = buildInTextVariants(item, styleKey, "");
      if (initialVariants.length > 0) {
        const inTextBox = createTextEl("div", "intext-box");
        const inTextHead = createTextEl("div", "intext-head");
        inTextHead.append(createTextEl("h4", "", `In-Text Citations — ${styleLabel}`));

        const pageInput = document.createElement("input");
        pageInput.type = "text";
        pageInput.className = "intext-page-input";
        pageInput.placeholder = "Page(s), e.g. 42";
        pageInput.setAttribute(
          "aria-label",
          "Optional page number or range for in-text citation"
        );
        inTextHead.append(pageInput);

        const inTextList = createTextEl("div", "intext-list");
        const rowRefs = initialVariants.map((variant) => {
          const row = createTextEl("div", "intext-item");
          const label = createTextEl("span", "intext-label", variant.label);
          const code = createTextEl("code", "intext-code", variant.text);
          const btn = createTextEl("button", "btn btn-secondary btn-small", "Copy");
          btn.type = "button";
          btn.setAttribute("aria-label", `Copy ${variant.label} in-text citation`);
          const entry = { kind: variant.kind, text: variant.text, code };
          btn.addEventListener("click", () => {
            copyTextWithFeedback(entry.text, btn, "Copy");
          });
          row.append(label, code, btn);
          inTextList.append(row);
          return entry;
        });

        pageInput.addEventListener("input", () => {
          const nextVariants = buildInTextVariants(item, styleKey, pageInput.value);
          for (const ref of rowRefs) {
            const match = nextVariants.find((v) => v.kind === ref.kind);
            if (match) {
              ref.text = match.text;
              ref.code.textContent = match.text;
            }
          }
        });

        inTextBox.append(inTextHead, inTextList);
        detail.append(inTextBox);
      }
    }

    // Actions: Include toggle (verified/mismatch only) + Manual Verification + Inline Edit & Re-check
    const actionsRow = createTextEl("div", "card-actions-row");
    if (!isUnusable) {
      const includeLabel = createTextEl("label", "toggle-check");
      const includeChk = document.createElement("input");
      includeChk.type = "checkbox";
      includeChk.checked = !item.excluded;
      includeChk.addEventListener("change", () => {
        patchCitation(item.id, { excluded: !includeChk.checked });
      });
      includeLabel.append(includeChk, document.createTextNode("Include in reference list"));
      actionsRow.append(includeLabel);
    }

    if (item.status === "not_found") {
      const manualBtn = createTextEl("button", "btn btn-secondary btn-small", "Mark as Manually Verified");
      manualBtn.type = "button";
      manualBtn.addEventListener("click", () => {
        state.expandedCitationIds.add(item.id);
        patchCitation(item.id, { manuallyVerified: true }, manualBtn);
      });
      actionsRow.append(manualBtn);
    } else if (isManual) {
      const undoManualBtn = createTextEl("button", "btn btn-ghost btn-small", "Undo Manual Verification");
      undoManualBtn.type = "button";
      undoManualBtn.addEventListener("click", () => {
        state.expandedCitationIds.add(item.id);
        patchCitation(item.id, { manuallyVerified: false }, undoManualBtn);
      });
      actionsRow.append(undoManualBtn);
    }

    const editToggleBtn = createTextEl("button", "btn btn-secondary btn-small", "Edit & Re-check");
    editToggleBtn.type = "button";
    actionsRow.append(editToggleBtn);

    const editor = createTextEl("div", "inline-editor hidden");
    const editArea = document.createElement("textarea");
    editArea.value = item.rawText;
    editArea.setAttribute("aria-label", "Edit citation text");
    const editBtns = createTextEl("div", "right-actions");
    const cancelEdit = createTextEl("button", "btn btn-ghost btn-small", "Cancel");
    cancelEdit.type = "button";
    const saveEdit = createTextEl("button", "btn btn-primary btn-small", "Save & Re-check");
    saveEdit.type = "button";
    editBtns.append(cancelEdit, saveEdit);
    editor.append(editArea, editBtns);

    editToggleBtn.addEventListener("click", () => editor.classList.toggle("hidden"));
    cancelEdit.addEventListener("click", () => {
      editArea.value = item.rawText;
      editor.classList.add("hidden");
    });
    saveEdit.addEventListener("click", () => {
      const updated = editArea.value.trim();
      if (!updated) return;
      saveEdit.textContent = "Checking…";
      patchCitation(item.id, { rawText: updated, forceRefresh: true }, saveEdit);
    });

    detail.append(actionsRow, editor);

    const compare = createTextEl("div", `compare-grid${showMatched ? "" : " single-col"}`);
    const left = createTextEl("div", "compare-col");
    left.append(
      createTextEl("h4", "", "Submitted"),
      buildKvLine("Type", item.sourceType),
      buildKvLine("Title", item.parsedTitle),
      buildKvLine("Authors", item.parsedAuthors),
      buildKvLine("Year", item.parsedYear),
      buildKvLine("Venue", item.parsedVenue),
      buildKvLine("DOI", item.parsedDoi)
    );
    if (
      item.parsedUrl &&
      /^https?:\/\//i.test(item.parsedUrl) &&
      (!item.parsedDoi || !item.parsedUrl.toLowerCase().includes(item.parsedDoi.toLowerCase()))
    ) {
      const urlP = createTextEl("p", "kv-line");
      urlP.append(createTextEl("span", "kv-key", "URL: "));
      const urlLink = createTextEl("a", "source-link", item.parsedUrl);
      urlLink.href = item.parsedUrl;
      urlLink.target = "_blank";
      urlLink.rel = "noopener noreferrer";
      urlP.append(urlLink);
      left.append(urlP);
    }
    compare.append(left);

    if (showMatched) {
      const right = createTextEl("div", "compare-col");
      right.append(
        createTextEl("h4", "", "Matched"),
        buildWordDiffNode(item.parsedTitle, item.matchedTitle),
        buildKvLine("Authors", item.matchedAuthors),
        buildKvLine("Year", item.matchedYear),
        buildKvLine("Venue", item.matchedVenue),
        buildKvLine(
          "Vol / Issue / Pages",
          [
            item.matchedVolume && `Vol. ${item.matchedVolume}`,
            item.matchedIssue && `No. ${item.matchedIssue}`,
            item.matchedPages && `pp. ${item.matchedPages}`,
          ]
            .filter(Boolean)
            .join(", ") || null
        ),
        buildKvLine("Publisher", item.matchedPublisher),
        buildKvLine("DOI", item.matchedDoi),
        buildKvLine(
          "Confidence",
          item.confidence > 0 ? `${Math.round(item.confidence * 100)}%` : null
        )
      );

      if (hasWorkingLink) {
        const linkLabel =
          item.status === "retracted" ? "Open source / notice ↗" : "Open verified source ↗";
        const link = createTextEl("a", "source-link", linkLabel);
        link.href = item.matchedUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        right.append(link);
      }

      compare.append(right);
    }

    const rawDetails = document.createElement("details");
    rawDetails.className = "raw-details";
    rawDetails.append(
      createTextEl("summary", "", "Original pasted text"),
      createTextEl("pre", "raw-text", item.rawText)
    );

    detail.append(compare, rawDetails);

    summary.addEventListener("click", () => {
      const hidden = detail.classList.toggle("hidden");
      if (hidden) state.expandedCitationIds.delete(item.id);
      else state.expandedCitationIds.add(item.id);
      card.classList.toggle("expanded", !hidden);
      summary.setAttribute("aria-expanded", hidden ? "false" : "true");
    });

    card.append(summary, detail);
    fragment.append(card);
  }

  list.replaceChildren(fragment);
}

function renderResults() {
  const run = state.currentRun;
  if (!run) return;

  const styleKey = run.citationStyle || "apa";
  const styleLabel = (STYLE_INFO[styleKey] && STYLE_INFO[styleKey].label) || styleKey.toUpperCase();

  el("empty-state").classList.add("hidden");
  el("results-section").classList.remove("hidden");
  el("result-title").textContent = run.title;
  el("result-style-pill").textContent = styleLabel;

  const summaryBits = [`${run.verifiedCount} verified`];
  if (run.mismatchCount > 0) summaryBits.push(`${run.mismatchCount} mismatch`);
  if (run.retractedCount > 0) summaryBits.push(`${run.retractedCount} retracted`);
  if (run.notFoundCount > 0) summaryBits.push(`${run.notFoundCount} unverified`);
  el("result-meta").textContent = summaryBits.join(" · ");

  fetchCorrectedList();
  renderFilterBar();
  renderCitationCards();
}

el("demo-btn").addEventListener("click", () => {
  clearError("form-error");
  const info = STYLE_INFO[state.selectedStyle] || STYLE_INFO.apa;
  el("audit-title").value = `${info.label} Demo`;
  el("audit-text").value = info.demo;
  updateLiveCount();
});

el("clear-btn").addEventListener("click", () => {
  clearError("form-error");
  el("audit-title").value = "";
  el("audit-text").value = "";
  el("manuscript-text").value = "";
  updateLiveCount();
});

el("refresh-history-btn").addEventListener("click", fetchHistory);

el("audit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError("form-error");

  const text = el("audit-text").value.trim();
  const title = el("audit-title").value.trim();
  const manuscriptText = el("manuscript-text").value.trim();
  const forceRefresh = el("force-refresh-toggle").checked;

  const entries = splitInputIntoChunks(text);
  if (entries.length === 0) {
    showError("form-error", "Please paste at least one citation.");
    return;
  }
  if (entries.length > MAX_TOTAL_REFS) {
    showError("form-error", `Please submit up to ${MAX_TOTAL_REFS} references at a time.`);
    return;
  }

  const chunks = [];
  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    chunks.push(entries.slice(i, i + CHUNK_SIZE));
  }

  const runBtn = el("run-btn");
  const progressWrap = el("progress-wrap");
  const progressBar = el("progress-bar");
  runBtn.disabled = true;
  runBtn.textContent = chunks.length > 1 ? `Checking batch 1/${chunks.length}…` : "Checking…";
  progressWrap.classList.remove("hidden");
  progressBar.style.width = `${Math.round(100 / (chunks.length + 1))}%`;

  try {
    const firstChunkText = chunks[0].join("\n\n");
    const firstRes = await fetch("/api/audits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        text: firstChunkText,
        format: "auto",
        citationStyle: state.selectedStyle,
        forceRefresh,
      }),
    });
    let latestData = await firstRes.json();
    if (!firstRes.ok) throw new Error(latestData.error || `Request failed (${firstRes.status})`);

    for (let cIdx = 1; cIdx < chunks.length; cIdx++) {
      runBtn.textContent = `Checking batch ${cIdx + 1}/${chunks.length}…`;
      progressBar.style.width = `${Math.round(((cIdx + 1) / chunks.length) * 100)}%`;
      const appendRes = await fetch(`/api/audits/${encodeURIComponent(latestData.run.id)}/append`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: chunks[cIdx].join("\n\n"),
          format: "auto",
          forceRefresh,
        }),
      });
      const appendData = await appendRes.json();
      if (!appendRes.ok) throw new Error(appendData.error || `Batch ${cIdx + 1} failed.`);
      latestData = appendData;
    }

    progressBar.style.width = "100%";
    state.expandedCitationIds.clear();
    state.currentRun = latestData.run;
    state.currentCitations = latestData.citations || [];
    state.listStyle = latestData.run.citationStyle || "apa";
    state.sortAlpha = state.listStyle !== "ieee" && state.listStyle !== "ama";
    el("list-style-select").value = state.listStyle;
    el("sort-alpha-toggle").checked = state.sortAlpha;
    state.activeFilter = "all";
    history.replaceState(null, "", `#audit=${encodeURIComponent(latestData.run.id)}`);
    renderResults();
    if (manuscriptText) {
      await runCrossCheck(manuscriptText);
    } else {
      el("crosscheck-card").classList.add("hidden");
    }
    await fetchHistory();
    announce(`Checked ${latestData.run.totalCount} citations.`);
  } catch (err) {
    showError("form-error", err.message);
  } finally {
    runBtn.disabled = false;
    runBtn.textContent = "Check Citations";
    setTimeout(() => {
      progressWrap.classList.add("hidden");
      progressBar.style.width = "0%";
    }, 300);
  }
});

async function initQuitButton() {
  const btn = el("quit-app-btn");
  if (!btn) return;
  try {
    const res = await fetch("/api/health");
    if (!res.ok) return;
    const data = await res.json();
    if (!data || data.canShutdown !== true) return;
    btn.classList.remove("hidden");
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Stopping…";
      try {
        await fetch("/api/shutdown", { method: "POST" });
      } catch {
        // server may exit immediately after replying
      }
      const main = document.querySelector("main.layout");
      if (main) {
        main.innerHTML =
          '<section class="card empty-state" style="grid-column: 1 / -1; max-width: 560px; margin: 48px auto;">' +
          "<h2>Citation Checker stopped</h2>" +
          '<p class="muted">You can safely close this browser tab.</p>' +
          "</section>";
      }
      try {
        window.close();
      } catch {
        // browser may block closing tabs not opened by script
      }
    });
  } catch {
    // ignore health probe errors
  }
}

initControls();
initQuitButton();
fetchHistory().then(() => {
  const hashMatch = window.location.hash.match(/^#audit=([a-f0-9-]+)$/i);
  if (hashMatch) loadRun(hashMatch[1], false);
});
