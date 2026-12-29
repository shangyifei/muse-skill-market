ALTER TABLE catalog_entries ADD COLUMN skill_md_path TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN skill_md_checked_at INTEGER;
