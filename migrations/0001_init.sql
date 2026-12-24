-- Initial SQLite schema for citation-checker

CREATE TABLE IF NOT EXISTS audit_runs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  input_format TEXT NOT NULL,
  total_count INTEGER NOT NULL DEFAULT 0,
  verified_count INTEGER NOT NULL DEFAULT 0,
  mismatch_count INTEGER NOT NULL DEFAULT 0,
  retracted_count INTEGER NOT NULL DEFAULT 0,
  not_found_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS citations (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  raw_text TEXT NOT NULL,
  parsed_title TEXT,
  parsed_authors TEXT,
  parsed_year INTEGER,
  parsed_doi TEXT,
  parsed_arxiv_id TEXT,
  parsed_pmid TEXT,
  status TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0,
  matched_title TEXT,
  matched_authors TEXT,
  matched_year INTEGER,
  matched_venue TEXT,
  matched_url TEXT,
  mismatch_notes TEXT,
  provider TEXT,
  cached INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (run_id) REFERENCES audit_runs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_citations_run_id ON citations(run_id, position);

CREATE TABLE IF NOT EXISTS lookup_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lookup_cache_expires ON lookup_cache(expires_at);
