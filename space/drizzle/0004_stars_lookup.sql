ALTER TABLE sources ADD COLUMN stars_num INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE sources ADD COLUMN stars_checked_at INTEGER;
--> statement-breakpoint
ALTER TABLE catalog_entries ADD COLUMN stars_checked_at INTEGER;
