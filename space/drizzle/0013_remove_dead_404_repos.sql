DELETE FROM catalog_entries WHERE lower(full_name) IN ('lwssfxhj/telegram-resource-search', 'jonnyhlkw/unslop');
--> statement-breakpoint
DELETE FROM user_marks WHERE mark_key IN ('lwssfxhj/telegram-resource-search', 'jonnyhlkw/unslop');
--> statement-breakpoint
UPDATE sources SET entry_count = (SELECT COUNT(*) FROM catalog_entries WHERE catalog_entries.source_id = sources.id) WHERE id IN (SELECT DISTINCT source_id FROM catalog_entries) OR entry_count > 0;
--> statement-breakpoint
INSERT INTO panel_meta (meta_key, value) VALUES ('data_version', '1') ON CONFLICT(meta_key) DO UPDATE SET value = CAST(value AS INTEGER) + 1;
