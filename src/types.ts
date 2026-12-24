export type SourceType =
  | "journal"
  | "book"
  | "chapter"
  | "conference"
  | "preprint"
  | "thesis"
  | "web"
  | "other";

export type InputFormat = "auto" | "bibtex" | "ris" | "markdown" | "text";
export type DetectedFormat = Exclude<InputFormat, "auto">;
export type ProviderName =
  | "crossref"
  | "openalex"
  | "arxiv"
  | "pubmed"
  | "openlibrary"
  | "doaj"
  | "openaire"
  | "web"
  | "journal_registry"
  | "manual";
export type CitationStatus = "verified" | "mismatch" | "retracted" | "not_found";
export type CitationStyle = "apa" | "mla" | "chicago" | "ieee" | "ama" | "harvard";
export type FormatStatus = "valid" | "issues" | "not_applicable";
export type ReferenceListFormat = "text" | "html" | "markdown" | "bibtex" | "ris" | "rtf";
export type SortMode = "auto" | "alpha" | "original";

export type WarningCode =
  | "expression_of_concern"
  | "withdrawn"
  | "outdated"
  | "suspicious_venue"
  | "provider_error"
  | "duplicate"
  | "metadata_filled";

export interface CitationWarning {
  code: WarningCode;
  message: string;
  severity: "warn" | "info";
}

export interface RunResult {
  success: boolean;
  meta: { changes: number };
}

export interface AllResult<T> {
  results: T[];
}

export interface PreparedStatement {
  bind(...params: unknown[]): PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<AllResult<T>>;
  run(): Promise<RunResult>;
}

export interface DatabaseClient {
  prepare(sql: string): PreparedStatement;
  batch(statements: PreparedStatement[]): Promise<RunResult[]>;
  close(): void;
}

export interface RateLimitResult {
  success: boolean;
  retryAfterSeconds?: number;
}

export interface RateLimiter {
  limit(key: string): RateLimitResult | Promise<RateLimitResult>;
}

export interface AppEnv {
  readonly DB: DatabaseClient;
  readonly MCP_AUTH_TOKEN?: string;
  readonly CONTACT_EMAIL?: string;
  readonly OPENALEX_API_KEY?: string;
  readonly RATE_LIMITER?: RateLimiter;
  readonly scheduleBackground?: (promise: Promise<unknown>) => void;
}

export const ALL_PROVIDERS: readonly ProviderName[] = [
  "crossref",
  "openalex",
  "arxiv",
  "pubmed",
  "openlibrary",
  "doaj",
  "openaire",
  "web",
] as const;

export const ALL_CITATION_STYLES: readonly CitationStyle[] = [
  "apa",
  "mla",
  "chicago",
  "ieee",
  "ama",
  "harvard",
] as const;

export interface ParsedCitation {
  position: number;
  rawText: string;
  sourceType: SourceType;
  title: string | null;
  authors: string | null;
  year: number | null;
  venue: string | null;
  volume: string | null;
  issue: string | null;
  pages: string | null;
  publisher: string | null;
  edition: string | null;
  isbn: string | null;
  url: string | null;
  accessDate: string | null;
  doi: string | null;
  arxivId: string | null;
  pmid: string | null;
}

export interface ProviderCandidate {
  provider: ProviderName;
  sourceType: SourceType;
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  volume: string | null;
  issue: string | null;
  pages: string | null;
  publisher: string | null;
  edition: string | null;
  isbn: string | null;
  url: string | null;
  doi: string | null;
  arxivId: string | null;
  pmid: string | null;
  retracted: boolean;
  warnings?: CitationWarning[];
  // Optional internal ranking metadata (not persisted in SQLite citation rows)
  isPostedContent?: boolean;
  isVersionOf?: boolean;
  citationCount?: number;
  journalRegistryIssn?: string | null;
}

export interface MissingReferenceItem {
  raw: string;
  author: string | null;
  year: number | null;
  possibleMatchTitle: string | null;
  reason?: "retracted" | "unverified" | "excluded";
  note?: string;
}

export interface InTextVariant {
  kind: "parenthetical" | "narrative" | "numeric" | "superscript";
  label: string;
  text: string;
}

export interface InTextMeta {
  style: CitationStyle;
  authorLabel: string | null;
  narrativeAuthorLabel: string | null;
  shortTitle: string | null;
  yearLabel: string;
  referenceNumber: number;
}

export interface CitationResult {
  id: string;
  runId: string;
  position: number;
  rawText: string;
  sourceType: SourceType;
  parsedTitle: string | null;
  parsedAuthors: string | null;
  parsedYear: number | null;
  parsedVenue: string | null;
  parsedIsbn: string | null;
  parsedUrl: string | null;
  parsedDoi: string | null;
  parsedArxivId: string | null;
  parsedPmid: string | null;
  status: CitationStatus;
  confidence: number;
  matchedTitle: string | null;
  matchedAuthors: string | null;
  matchedYear: number | null;
  matchedVenue: string | null;
  matchedVolume: string | null;
  matchedIssue: string | null;
  matchedPages: string | null;
  matchedPublisher: string | null;
  matchedEdition: string | null;
  matchedIsbn: string | null;
  matchedDoi: string | null;
  matchedArxivId: string | null;
  matchedPmid: string | null;
  matchedUrl: string | null;
  accessDate: string | null;
  mismatchNotes: string | null;
  provider: ProviderName | null;
  manuallyVerified?: boolean;
  cached: boolean;
  formatStatus: FormatStatus;
  formatIssues: string[];
  formattedSuggestion: string | null;
  warnings: CitationWarning[];
  duplicateOf: string | null;
  excluded: boolean;
  inTextCitations?: InTextVariant[];
  inTextMeta?: InTextMeta | null;
}

export interface AuditRunSummary {
  id: string;
  ownerId: string;
  title: string;
  inputFormat: DetectedFormat;
  citationStyle: CitationStyle;
  totalCount: number;
  verifiedCount: number;
  mismatchCount: number;
  retractedCount: number;
  notFoundCount: number;
  createdAt: string;
}

export interface AuditRunDetail {
  run: AuditRunSummary;
  citations: CitationResult[];
}

export interface LookupCacheEntry {
  provider: ProviderName | null;
  candidate: ProviderCandidate | null;
  exactIdMatch: boolean;
}

export interface LookupCacheStore {
  get(cacheKey: string): Promise<LookupCacheEntry | null>;
  set(
    cacheKey: string,
    entry: LookupCacheEntry,
    ttlSeconds: number
  ): Promise<void>;
}

export interface VerifyOptions {
  providers?: ProviderName[];
  citationStyle?: CitationStyle;
  detectedFormat?: DetectedFormat;
  cache?: LookupCacheStore;
  fetchFn?: typeof fetch;
  concurrency?: number;
  contactEmail?: string;
  openAlexApiKey?: string;
  forceRefresh?: boolean;
  maxExternalSubrequests?: number;
  scheduleBackground?: (promise: Promise<unknown>) => void;
}
