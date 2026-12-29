DROP TABLE IF EXISTS entries;
--> statement-breakpoint
DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
CREATE TABLE sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  owner_repo TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'list',
  entry_count INTEGER NOT NULL DEFAULT 0,
  last_synced_at INTEGER,
  sync_error TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE catalog_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  url TEXT NOT NULL,
  stars_text TEXT NOT NULL DEFAULT '',
  stars_num INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  safety TEXT NOT NULL DEFAULT '',
  safety_url TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX catalog_source_idx ON catalog_entries (source_id);
--> statement-breakpoint
CREATE TABLE installed_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  folder TEXT NOT NULL,
  source_type TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  intro TEXT NOT NULL DEFAULT '',
  intro_zh TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  health TEXT NOT NULL DEFAULT 'green',
  health_reasons TEXT NOT NULL DEFAULT '[]',
  skill_md_bytes INTEGER NOT NULL DEFAULT 0,
  has_scripts INTEGER NOT NULL DEFAULT 0,
  has_references INTEGER NOT NULL DEFAULT 0,
  has_templates INTEGER NOT NULL DEFAULT 0,
  mentions_key INTEGER NOT NULL DEFAULT 0,
  call_example TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE user_marks (
  mark_key TEXT PRIMARY KEY,
  starred INTEGER NOT NULL DEFAULT 0,
  want_install INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE panel_meta (
  meta_key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
