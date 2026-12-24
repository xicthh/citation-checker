-- Add citation style tracking and formatting check results

ALTER TABLE audit_runs ADD COLUMN citation_style TEXT NOT NULL DEFAULT 'apa';

ALTER TABLE citations ADD COLUMN format_status TEXT NOT NULL DEFAULT 'not_applicable';
ALTER TABLE citations ADD COLUMN format_issues_json TEXT;
ALTER TABLE citations ADD COLUMN formatted_suggestion TEXT;
