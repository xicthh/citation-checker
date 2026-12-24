-- v2.0: per-session owner isolation, full bibliographic metadata, integrity warnings, duplicates, and exclude toggle

ALTER TABLE audit_runs ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'legacy';
CREATE INDEX IF NOT EXISTS idx_audit_runs_owner_created ON audit_runs(owner_id, created_at DESC);

ALTER TABLE citations ADD COLUMN source_type TEXT NOT NULL DEFAULT 'journal';
ALTER TABLE citations ADD COLUMN parsed_venue TEXT;
ALTER TABLE citations ADD COLUMN parsed_isbn TEXT;
ALTER TABLE citations ADD COLUMN parsed_url TEXT;
ALTER TABLE citations ADD COLUMN matched_doi TEXT;
ALTER TABLE citations ADD COLUMN matched_arxiv_id TEXT;
ALTER TABLE citations ADD COLUMN matched_pmid TEXT;
ALTER TABLE citations ADD COLUMN matched_volume TEXT;
ALTER TABLE citations ADD COLUMN matched_issue TEXT;
ALTER TABLE citations ADD COLUMN matched_pages TEXT;
ALTER TABLE citations ADD COLUMN matched_publisher TEXT;
ALTER TABLE citations ADD COLUMN matched_edition TEXT;
ALTER TABLE citations ADD COLUMN matched_isbn TEXT;
ALTER TABLE citations ADD COLUMN access_date TEXT;
ALTER TABLE citations ADD COLUMN warnings_json TEXT;
ALTER TABLE citations ADD COLUMN duplicate_of TEXT;
ALTER TABLE citations ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0;
