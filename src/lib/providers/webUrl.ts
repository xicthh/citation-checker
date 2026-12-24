import type { ParsedCitation, ProviderCandidate } from "../../types";
import {
  buildUserAgent,
  decodeXmlEntities,
  extractYearFromString,
  ProviderFetchError,
  type SubrequestBudget,
} from "./common";

const WEB_TIMEOUT_MS = 5000;
const MAX_HTML_BYTES = 32_768;

const BINARY_URL_RE = /\.(?:pdf|docx?|pptx?|xlsx?|zip|csv)(?:[?#]|$)/i;
const SOFT_404_TITLE_RE =
  /^\s*(?:404|page not found|not found|error 404|404\s*[-|:–—]|file not found)/i;

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  if (!parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const nums = parts.map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => n < 0 || n > 255)) return true;

  const [a, b, c] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 ULA
  if (/^fe[89ab]/.test(lower)) return true; // fe80::/10 link-local
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice("::ffff:".length);
    if (isPrivateOrReservedIpv4(mapped)) return true;
    return true; // block IPv4-mapped IPv6 literals defensively
  }
  return false;
}

export function isSafePublicHttpUrl(rawUrl: string): {
  safe: boolean;
  normalizedUrl?: string;
  reason?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: "Invalid URL syntax." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { safe: false, reason: "Only http:// and https:// URLs are supported." };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: "URLs containing credentials are not allowed." };
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const host = rawHost.startsWith("[") && rawHost.endsWith("]")
    ? rawHost.slice(1, -1)
    : rawHost;

  if (!host) {
    return { safe: false, reason: "URL is missing a hostname." };
  }
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return { safe: false, reason: "Local or internal hostnames are not allowed." };
  }

  // Reject integer/hex/octal obfuscated IPv4 literals
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return { safe: false, reason: "Numeric IP hostnames are not allowed." };
  }

  // IPv6 literal
  if (host.includes(":")) {
    if (isBlockedIpv6(host)) {
      return { safe: false, reason: "Private or loopback IPv6 addresses are not allowed." };
    }
    return { safe: true, normalizedUrl: parsed.toString() };
  }

  // IPv4 literal check
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    if (isPrivateOrReservedIpv4(host)) {
      return { safe: false, reason: "Private or reserved IPv4 addresses are not allowed." };
    }
    return { safe: true, normalizedUrl: parsed.toString() };
  }

  // Require at least one dot for domain names
  if (!host.includes(".")) {
    return { safe: false, reason: "Single-label hostnames are not allowed." };
  }

  return { safe: true, normalizedUrl: parsed.toString() };
}

function cleanHtmlText(value: string | null | undefined): string | null {
  if (!value) return null;
  const decoded = decodeXmlEntities(value.replace(/&nbsp;/gi, " "))
    .replace(/\s+/g, " ")
    .trim();
  return decoded || null;
}

function extractMetaContent(html: string, attrName: string, attrValue: string): string | null {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["'][^>]*>`,
      "i"
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["'][^>]*>`,
      "i"
    ),
  ];
  for (const re of patterns) {
    const match = html.match(re);
    if (match?.[1]) return cleanHtmlText(match[1]);
  }
  return null;
}

function extractMetaAll(html: string, name: string): string[] {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `<meta[^>]+(?:name=["']${escaped}["'][^>]+content=["']([^"']+)["']|content=["']([^"']+)["'][^>]+name=["']${escaped}["'])[^>]*>`,
    "gi"
  );
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const val = cleanHtmlText(m[1] || m[2]);
    if (val) out.push(val);
  }
  return out;
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let bytesRead = 0;
    let out = "";
    try {
      while (bytesRead < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const remaining = maxBytes - bytesRead;
        const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        bytesRead += chunk.byteLength;
        out += decoder.decode(chunk, { stream: true });
        if (bytesRead >= maxBytes) break;
      }
      out += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
    }
    return out;
  }

  const text = await res.text();
  return text.slice(0, maxBytes);
}

function splitParsedAuthors(raw: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface WebUrlVerificationResult {
  accessible: boolean;
  status?: number;
  candidate: ProviderCandidate | null;
  discoveredDoi?: string | null;
  errorReason?: string;
}

export async function verifyWebUrl(
  rawUrl: string,
  parsed: ParsedCitation,
  fetchFn: typeof fetch = fetch,
  opts: { contactEmail?: string; budget?: SubrequestBudget } = {}
): Promise<WebUrlVerificationResult> {
  const safety = isSafePublicHttpUrl(rawUrl);
  if (!safety.safe || !safety.normalizedUrl) {
    return {
      accessible: false,
      candidate: null,
      errorReason: safety.reason || "Blocked unsafe URL.",
    };
  }

  const normalizedUrl = safety.normalizedUrl;
  const isBinary = BINARY_URL_RE.test(normalizedUrl);
  const userAgent = buildUserAgent(opts.contactEmail);

  const consumeBudget = () => {
    if (opts.budget && !opts.budget.tryConsume(1)) {
      throw new ProviderFetchError(
        429,
        normalizedUrl,
        "Subrequest budget exhausted for web URL check.",
        "budget_exhausted"
      );
    }
  };

  let res: Response;
  try {
    consumeBudget();
    if (isBinary) {
      res = await fetchFn(normalizedUrl, {
        method: "HEAD",
        redirect: "follow",
        headers: {
          "User-Agent": userAgent,
          Accept: "*/*",
        },
        signal: AbortSignal.timeout(WEB_TIMEOUT_MS),
      });
      if (
        (res.status === 405 || res.status === 403 || res.status === 501) &&
        (!opts.budget || opts.budget.canSpend(1))
      ) {
        await res.body?.cancel?.().catch(() => {});
        consumeBudget();
        res = await fetchFn(normalizedUrl, {
          method: "GET",
          redirect: "follow",
          headers: {
            "User-Agent": userAgent,
            Accept: "application/pdf,*/*;q=0.5",
            Range: "bytes=0-1023",
          },
          signal: AbortSignal.timeout(WEB_TIMEOUT_MS),
        });
      }
    } else {
      res = await fetchFn(normalizedUrl, {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5",
        },
        signal: AbortSignal.timeout(WEB_TIMEOUT_MS),
      });
    }
  } catch (err) {
    if (err instanceof ProviderFetchError) throw err;
    return {
      accessible: false,
      candidate: null,
      errorReason: err instanceof Error ? err.message : String(err),
    };
  }

  // Re-validate final redirect destination for SSRF safety
  const finalUrl = res.url && /^https?:\/\//i.test(res.url) ? res.url : normalizedUrl;
  if (finalUrl !== normalizedUrl) {
    const finalSafety = isSafePublicHttpUrl(finalUrl);
    if (!finalSafety.safe) {
      await res.body?.cancel?.().catch(() => {});
      return {
        accessible: false,
        candidate: null,
        errorReason: "Redirected to unsafe URL.",
      };
    }
  }

  if (res.status < 200 || res.status >= 400) {
    await res.body?.cancel?.().catch(() => {});
    return {
      accessible: false,
      status: res.status,
      candidate: null,
      errorReason: `Link returned HTTP ${res.status}.`,
    };
  }

  const finalParsedUrl = new URL(finalUrl);
  const hostname = finalParsedUrl.hostname.replace(/^www\./i, "");
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const looksLikeBinaryResponse =
    isBinary ||
    contentType.includes("application/pdf") ||
    contentType.includes("application/octet-stream");

  if (looksLikeBinaryResponse) {
    await res.body?.cancel?.().catch(() => {});
    const pathSeg = finalParsedUrl.pathname.split("/").filter(Boolean).pop() || "";
    const fileTitle = pathSeg ? decodeURIComponent(pathSeg).replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ") : "";
    return {
      accessible: true,
      status: res.status,
      candidate: {
        provider: "web",
        sourceType: parsed.sourceType === "web" ? "web" : parsed.sourceType,
        title: parsed.title || fileTitle || hostname,
        authors: splitParsedAuthors(parsed.authors),
        year: parsed.year,
        venue: parsed.venue || hostname,
        volume: parsed.volume,
        issue: parsed.issue,
        pages: parsed.pages,
        publisher: parsed.publisher,
        edition: parsed.edition,
        isbn: parsed.isbn,
        url: finalUrl,
        doi: null,
        arxivId: null,
        pmid: null,
        retracted: false,
      },
    };
  }

  let html = "";
  try {
    html = await readBoundedText(res, MAX_HTML_BYTES);
  } catch {
    html = "";
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = cleanHtmlText(titleMatch?.[1]);
  const ogTitle = extractMetaContent(html, "property", "og:title");
  const citationTitle = extractMetaContent(html, "name", "citation_title");
  const citationDoiRaw = extractMetaContent(html, "name", "citation_doi");
  const discoveredDoi = citationDoiRaw
    ? citationDoiRaw
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
        .replace(/^doi:\s*/i, "")
        .replace(/[.,;]+$/, "")
        .trim()
        .toLowerCase()
    : null;
  const citationAuthors = extractMetaAll(html, "citation_author");
  const citationPubDate = extractMetaContent(html, "name", "citation_publication_date");
  const ogSiteName = extractMetaContent(html, "property", "og:site_name");

  if (pageTitle && SOFT_404_TITLE_RE.test(pageTitle) && !citationTitle && !discoveredDoi) {
    return {
      accessible: false,
      status: 404,
      candidate: null,
      errorReason: "Page returned a not-found title (soft 404).",
    };
  }

  const resolvedAuthors =
    citationAuthors.length > 0 ? citationAuthors : splitParsedAuthors(parsed.authors);
  const resolvedYear = extractYearFromString(citationPubDate) ?? parsed.year;

  return {
    accessible: true,
    status: res.status,
    discoveredDoi: discoveredDoi && /^10\.\d{4,9}\//.test(discoveredDoi) ? discoveredDoi : null,
    candidate: {
      provider: "web",
      sourceType:
        parsed.sourceType === "web" ? "web" : discoveredDoi ? "journal" : "web",
      title: citationTitle || ogTitle || pageTitle || parsed.title || parsed.venue || hostname,
      authors: resolvedAuthors,
      year: resolvedYear,
      venue: ogSiteName || parsed.venue || hostname,
      volume: parsed.volume,
      issue: parsed.issue,
      pages: parsed.pages,
      publisher: parsed.publisher,
      edition: parsed.edition,
      isbn: parsed.isbn,
      url: finalUrl,
      doi: discoveredDoi && /^10\.\d{4,9}\//.test(discoveredDoi) ? discoveredDoi : null,
      arxivId: null,
      pmid: null,
      retracted: false,
    },
  };
}
