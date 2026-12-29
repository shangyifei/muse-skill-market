ALTER TABLE catalog_entries ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
DROP INDEX catalog_list_idx;
--> statement-breakpoint
CREATE INDEX catalog_list_idx ON catalog_entries (is_primary, installed_id, fit_level, category, source_id, stars_num, stars_text, repo_name, full_name, url, cat_label);
--> statement-breakpoint
CREATE INDEX catalog_full_name_lower_idx ON catalog_entries (lower(full_name), is_primary);
