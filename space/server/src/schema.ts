import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const sources = sqliteTable("sources", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  url: text("url").notNull().unique(),
  ownerRepo: text("owner_repo").notNull(),
  kind: text("kind", { enum: ["list", "single"] }).notNull().default("list"),
  entryCount: integer("entry_count").notNull().default(0),
  // The source repo's own GitHub star count. Skills that live in a
  // subdirectory of the source have no repo of their own, so this is
  // the only star count they can honestly show (labeled 源仓库).
  starsNum: integer("stars_num").notNull().default(0),
  starsCheckedAt: integer("stars_checked_at", { mode: "timestamp_ms" }),
  lastSyncedAt: integer("last_synced_at", { mode: "timestamp_ms" }),
  syncError: text("sync_error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const catalogEntries = sqliteTable("catalog_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceId: integer("source_id").notNull(),
  fullName: text("full_name").notNull(),
  repoName: text("repo_name").notNull(),
  url: text("url").notNull(),
  starsText: text("stars_text").notNull().default(""),
  starsNum: integer("stars_num").notNull().default(0),
  // Set when this entry's own repo was looked up on GitHub (or found
  // missing), so a genuine 0-star repo is not re-queried every view.
  starsCheckedAt: integer("stars_checked_at", { mode: "timestamp_ms" }),
  description: text("description").notNull().default(""),
  descriptionZh: text("description_zh").notNull().default(""),
  category: text("category").notNull().default(""),
  safety: text("safety").notNull().default(""),
  safetyUrl: text("safety_url").notNull().default(""),
  // Server-side query index columns (pagination refactor): the panel
  // no longer downloads the whole catalog, so everything search /
  // filter / sort needs is precomputed here at store time.
  // installedId = the installed skill this entry claims (matched by
  // source URL or repo name, first claim wins in stars order), so
  // installed-vs-not is a join, not a client merge.
  installedId: integer("installed_id"),
  // Muse 适配初筛 result for the uninstalled state (an installed
  // claim overrides it to 适合 at query time).
  fitLevel: text("fit_level").notNull().default(""),
  fitReasons: text("fit_reasons").notNull().default("[]"),
  // Chinese category label (sources publish English slugs).
  catLabel: text("cat_label").notNull().default(""),
  // Lowercased search blob: name / fullName / category / label /
  // description / translation / fit label. LIKE-matched server-side.
  searchText: text("search_text").notNull().default(""),
  // 1 when the description is mostly English and wants a Chinese
  // translation (page-scoped: only rows actually viewed translate).
  descNeedsZh: integer("desc_needs_zh").notNull().default(0),
  // Cross-source dedup: the same skill (same lower(full_name) —
  // owner/repo or owner/repo/path) listed by several sources shows
  // as one card in the unified list. Exactly one row per full_name
  // is primary (installed claim first, then official/curated source
  // priority); the rest stay stored for per-source browsing and are
  // named in the detail view （另被 X 收录）. Maintained incrementally
  // for affected keys on sync/add/remove/inventory (see
  // recomputePrimary in catalog-index.ts).
  isPrimary: integer("is_primary").notNull().default(1),
  // Live SKILL.md check for standalone-repo entries: the fit screen
  // marks an unchecked standalone repo 待确认， so opening its
  // detail checks the repo itself (root / common skill locations)
  // and stores the outcome here. skillMdPath non-empty = found at
  // that path; checkedAt set with empty path = looked, not found in
  // the common locations. Re-checked after 30 days; carried over
  // resyncs like looked-up stars.
  skillMdPath: text("skill_md_path").notNull().default(""),
  skillMdCheckedAt: integer("skill_md_checked_at", { mode: "timestamp_ms" }),
});

export const installedSkills = sqliteTable("installed_skills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  folder: text("folder").notNull(),
  sourceType: text("source_type", { enum: ["custom", "system"] }).notNull(),
  category: text("category").notNull().default(""),
  intro: text("intro").notNull().default(""),
  introZh: text("intro_zh").notNull().default(""),
  sourceUrl: text("source_url").notNull().default(""),
  // Where sourceUrl came from: "memory" = found in the user's memory /
  // install records during inventory (GitHub same-name search could
  // not determine it, e.g. a skill inside a collection repo),
  // "inventory" = a matching GitHub link in the skill's own SKILL.md,
  // "user" = pasted by the user in the detail view (wins over rescans),
  // "" = no recorded source. Shown in the detail view so a
  // memory-sourced link is labeled as such and stays editable.
  sourceOrigin: text("source_origin").notNull().default(""),
  health: text("health").notNull().default("green"),
  healthReasons: text("health_reasons").notNull().default("[]"),
  skillMdBytes: integer("skill_md_bytes").notNull().default(0),
  hasScripts: integer("has_scripts").notNull().default(0),
  hasReferences: integer("has_references").notNull().default(0),
  hasTemplates: integer("has_templates").notNull().default(0),
  mentionsKey: integer("mentions_key").notNull().default(0),
  callExample: text("call_example").notNull().default(""),
  // GitHub stars for locally inventoried skills. The inventory only
  // knows the folder, so the repo is resolved in order: recorded
  // source_url, a matching catalog entry, a strict same-name GitHub
  // search, or a source link the user pastes in the detail view.
  // starsKind "own" = the skill's own repo; "source" = it lives in a
  // collection repo's subdirectory, so the stars are that repo's and
  // are labeled 源仓库 (never counted as the skill's own in sorting).
  // starsCheckedAt set with empty starsText = looked, could not
  // determine the repo (detail view explains and offers the fix).
  starsNum: integer("stars_num").notNull().default(0),
  starsText: text("stars_text").notNull().default(""),
  starsRepo: text("stars_repo").notNull().default(""),
  starsKind: text("stars_kind").notNull().default(""),
  starsOrigin: text("stars_origin").notNull().default(""),
  starsCheckedAt: integer("stars_checked_at", { mode: "timestamp_ms" }),
});

export const userMarks = sqliteTable("user_marks", {
  markKey: text("mark_key").primaryKey(),
  starred: integer("starred").notNull().default(0),
  wantInstall: integer("want_install").notNull().default(0),
  note: text("note").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const panelMeta = sqliteTable("panel_meta", {
  metaKey: text("meta_key").primaryKey(),
  value: text("value").notNull(),
});

// Persistent cache for faceted filter counts and faceted tab counts,
// keyed by the exact filter combo (tab/q/category/source/fit). A row
// is only served while its version stamp matches the current
// data_version (plus search_version for search combos, which move
// when a page translation appends to search_text), so a source sync,
// inventory rescan, fit refit or mark change invalidates every entry
// without deleting anything. Common combos are warmed after sync /
// inventory / daily refresh; the rest fill in on first use (the
// client also prefetches the current combo while idle), so opening a
// filter sheet is a primary-key lookup instead of a grouped scan
// over the whole ~71k-row catalog.
export const countCache = sqliteTable("count_cache", {
  cacheKey: text("cache_key").primaryKey(),
  version: text("version").notNull(),
  payload: text("payload").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
