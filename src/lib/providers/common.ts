export const DEFAULT_USER_AGENT =
  "citation-checker/2.0 (https://github.com/xicthh/citation-checker)";

export const PROVIDER_TIMEOUT_MS = 8000;
export const DEFAULT_SUBREQUEST_BUDGET = 42;

export type ProviderErrorCode = "budget_exhausted" | "rate_limited" | "server_error";

export class ProviderFetchError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    message?: string,
    public readonly code?: ProviderErrorCode
  ) {
    super(message || `Provider request failed with HTTP ${status}`);
    this.name = "ProviderFetchError";
  }
}

export class SubrequestBudget {
  private used = 0;
  constructor(public readonly max: number = DEFAULT_SUBREQUEST_BUDGET) {}

  canSpend(count = 1, reserve = 0): boolean {
    return this.used + count + reserve <= this.max;
  }

  tryConsume(count = 1): boolean {
    if (this.used + count > this.max) return false;
    this.used += count;
    return true;
  }

  get consumed(): number {
    return this.used;
  }

  get remaining(): number {
    return Math.max(0, this.max - this.used);
  }
}

export function buildUserAgent(contactEmail?: string): string {
  const email = contactEmail?.trim();
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return `citation-checker/2.0 (https://github.com/xicthh/citation-checker; mailto:${email})`;
  }
  return DEFAULT_USER_AGENT;
}

function parseRetryAfterMs(header: string | null): number {
  if (!header) return 400;
  const seconds = Number.parseFloat(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), 2000);
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 2000);
  }
  return 400;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithRetry(
  url: string,
  fetchFn: typeof fetch = fetch,
  options: {
    headers?: Record<string, string>;
    contactEmail?: string;
    budget?: SubrequestBudget;
    retries?: number;
    skipRetryOn429?: boolean;
    minBudgetForRetry?: number;
  } = {}
): Promise<Response> {
  const maxRetries = options.retries ?? 1;
  const minBudgetForRetry = options.minBudgetForRetry ?? 10;
  const headers: Record<string, string> = {
    "User-Agent": buildUserAgent(options.contactEmail),
    Accept: "application/json",
    ...(options.headers ?? {}),
  };

  let attempt = 0;
  while (true) {
    if (options.budget && !options.budget.tryConsume(1)) {
      throw new ProviderFetchError(
        429,
        url,
        "Subrequest budget exhausted for this batch.",
        "budget_exhausted"
      );
    }

    const res = await fetchFn(url, {
      headers,
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });

    if (res.status === 429 || res.status >= 500) {
      const budgetTooTight =
        options.budget !== undefined && options.budget.remaining < minBudgetForRetry;
      const shouldSkipRetry =
        attempt >= maxRetries ||
        budgetTooTight ||
        (res.status === 429 && Boolean(options.skipRetryOn429));

      if (!shouldSkipRetry) {
        attempt++;
        const waitMs = parseRetryAfterMs(res.headers.get("Retry-After"));
        await delay(waitMs);
        continue;
      }

      throw new ProviderFetchError(
        res.status,
        url,
        undefined,
        res.status === 429 ? "rate_limited" : "server_error"
      );
    }

    return res;
  }
}

export async function fetchWithTimeout(
  url: string,
  fetchFn: typeof fetch = fetch,
  headers: Record<string, string> = {}
): Promise<Response> {
  return fetchWithRetry(url, fetchFn, { headers, retries: 0 });
}

export function extractYearFromString(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(/\b(1[4-9]\d{2}|20\d{2})\b/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)));
}
