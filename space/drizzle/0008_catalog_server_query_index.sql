ALTER TABLE catalog_entries ADD COLUMN installed_id INTEGER;
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN fit_level TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN fit_reasons TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN cat_label TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN desc_needs_zh INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX catalog_installed_idx ON catalog_entries (installed_id);
--> statement-breakpoint
CREATE INDEX catalog_category_idx ON catalog_entries (category);
--> statement-breakpoint
CREATE INDEX catalog_fit_idx ON catalog_entries (fit_level);
--> statement-breakpoint
CREATE INDEX catalog_source_category_idx ON catalog_entries (source_id, category);
--> statement-breakpoint
CREATE INDEX catalog_repo_name_lower_idx ON catalog_entries (lower(repo_name));
--> statement-breakpoint
CREATE INDEX catalog_url_lower_idx ON catalog_entries (lower(rtrim(url, '/')));
--> statement-breakpoint
CREATE INDEX catalog_needs_zh_idx ON catalog_entries (desc_needs_zh, description_zh);
