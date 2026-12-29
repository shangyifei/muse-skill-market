ALTER TABLE installed_skills ADD COLUMN stars_num INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE installed_skills ADD COLUMN stars_text TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE installed_skills ADD COLUMN stars_repo TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE installed_skills ADD COLUMN stars_kind TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE installed_skills ADD COLUMN stars_origin TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE installed_skills ADD COLUMN stars_checked_at INTEGER;
