import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { SEED_INVENTORY } from "./seed";
import {
  bumpDataVersion,
  catalogIndexFields,
  ensureCatalogIndex,
  filterCounts,
  formatStars,
  getAggregates,
  getMeta,
  needsZh,
  queryItems,
  recomputeClaims,
  recomputePrimary,
  setMeta,
  skillFormOf,
  skillMdRefitFields,
  suggestItems,
} from "./catalog-index";
import { X_HOT_ITEMS, X_HOT_SOURCE } from "./x-hot-skills";

const DEFAULT_SOURCE_URL = "https://github.com/zhuyansen/awesome-claude-video-skills";
const DEFAULT_SOURCE_NAME = "awesome-claude-video-skills（视频 skill 目录）";

// Sources the user asked to add on 2026-12-29, on top of the original
// default. ensureSources adds whichever are missing, exactly once.
// auto: imported automatically on first panel entry. Since
// 2026-12-30 only three default sources auto-import — the local
// X热门Skill list, awesome-muse-skills and
// awesome-claude-video-skills; every other default source is only
// listed in 源管理 and imports when the user taps 同步 there.
const EXTRA_SOURCES = [
  {
    url: "https://github.com/aicodedecode/awesome-muse-skills",
    ownerRepo: "aicodedecode/awesome-muse-skills",
    name: "awesome-muse-skills（Muse skill 目录）",
    auto: true,
  },
  {
    url: "https://github.com/sickn33/agentic-awesome-skills",
    ownerRepo: "sickn33/agentic-awesome-skills",
    name: "agentic-awesome-skills（通用 skill 目录）",
  },
];

// The two big sources the user asked to add on 2026-12-29 after the
// server-pagination refactor: agent-skills-hub (the 267k directory;
// its public search index carries the >=5-star entries, see
// fetchHubCatalog) and ComposioHQ/awesome-claude-skills (82k stars,
// README list). ensureBigSources adds whichever are missing, once.
const BIG_SOURCES = [
  {
    url: "https://github.com/ComposioHQ/awesome-claude-skills",
    ownerRepo: "ComposioHQ/awesome-claude-skills",
    name: "awesome-claude-skills（Composio 精选）",
  },
  {
    url: "https://github.com/zhuyansen/agent-skills-hub",
    ownerRepo: "zhuyansen/agent-skills-hub",
    name: "agent-skills-hub（公开索引 · ≥5星）",
  },
];

// Quality sources the user asked to add on 2026-12-30 after asking
// for better / hottest sources: the three official ones recommended
// first (anthropics/skills, github/awesome-copilot,
// anthropics/knowledge-work-plugins) plus the two curated lists the
// panel was missing (hesreallyhim/awesome-claude-code — only its
// Skills section is catalogued, the rest is tools/plugins — and
// VoltAgent/awesome-agent-skills, grouped by publishing team).
// ensureQualitySources adds whichever are missing, exactly once.
// These overlap the existing sources heavily; cross-source dedup
// (is_primary) folds same-skill listings into one card.
const QUALITY_SOURCES = [
  {
    url: "https://github.com/anthropics/skills",
    ownerRepo: "anthropics/skills",
    name: "skills（Anthropic 官方技能）",
  },
  {
    url: "https://github.com/hesreallyhim/awesome-claude-code",
    ownerRepo: "hesreallyhim/awesome-claude-code",
    name: "awesome-claude-code（精选 · Skills 节）",
  },
  {
    url: "https://github.com/github/awesome-copilot",
    ownerRepo: "github/awesome-copilot",
    name: "awesome-copilot（GitHub 官方技能目录）",
  },
  {
    url: "https://github.com/anthropics/knowledge-work-plugins",
    ownerRepo: "anthropics/knowledge-work-plugins",
    name: "knowledge-work-plugins（Anthropic 办公技能）",
  },
  {
    url: "https://github.com/VoltAgent/awesome-agent-skills",
    ownerRepo: "VoltAgent/awesome-agent-skills",
    name: "awesome-agent-skills（官方团队分组精选）",
  },
];

// The eleven default sources, grouped by the one-time flag that records
// "this group was already offered to the panel" — a group whose flag
// is set is never re-added, so a source the user removed stays
// removed. ensureDefaultSources auto-imports only the three `auto`
// sources (local X热门Skill, awesome-muse-skills,
// awesome-claude-video-skills) in the background; the other eight
// are inserted as listed-but-not-imported rows for manual 同步 in
// 源管理 (user decision 2026-12-30: first entry should be fast).
// Sources already imported on an established panel keep their data —
// this only changes what a fresh panel pulls in unprompted.
const DEFAULT_SOURCE_GROUPS: {
  flag: string;
  onlyWhenEmpty?: boolean;
  // local: the catalog is embedded in the panel (x-hot-skills.ts),
  // not fetched from GitHub; sync re-stores the embedded list.
  // auto: import on first entry; without it the source is only
  // listed and waits for a manual 同步.
  sources: {
    url: string;
    ownerRepo: string;
    name: string;
    local?: boolean;
    auto?: boolean;
  }[];
}[] = [
  {
    flag: "default_source_added",
    // The original default only ever seeds an empty panel; if other
    // sources exist and this one is gone, the user removed it.
    onlyWhenEmpty: true,
    sources: [
      {
        url: DEFAULT_SOURCE_URL,
        ownerRepo: "zhuyansen/awesome-claude-video-skills",
        name: DEFAULT_SOURCE_NAME,
        auto: true,
      },
    ],
  },
  { flag: "extra_sources_added", sources: EXTRA_SOURCES },
  { flag: "big_sources_added", sources: BIG_SOURCES },
  { flag: "quality_sources_added", sources: QUALITY_SOURCES },
  // Local default source the user asked for on 2026-12-30 （接）:
  // X-hot skills the GitHub list sources miss, curated into
  // references/x-hot-skills.json and embedded as x-hot-skills.ts.
  // Same one-time-flag semantics: removed stays removed, 恢复默认源
  // (force) re-adds it.
  {
    flag: "x_hot_source_added",
    sources: [{ ...X_HOT_SOURCE, local: true, auto: true }],
  },
];

const ALL_DEFAULT_SOURCES = DEFAULT_SOURCE_GROUPS.flatMap((g) => g.sources);
const AUTO_DEFAULT_URLS = new Set(
  ALL_DEFAULT_SOURCES.filter((s) => s.auto).map((s) => s.url),
);
// Default sources that never import unprompted: bootstrap only lists
// them, and the daily refresh skips them until a manual 同步 has
// imported them once (after that they refresh like any other source).
const OPTIONAL_DEFAULT_URLS = new Set(
  ALL_DEFAULT_SOURCES.filter((s) => !s.auto).map((s) => s.url),
);

// Installed custom skills whose source repo GitHub same-name search
// cannot determine, but whose provenance the installing user's own
// memory / install records / the skill's own files do record.
// ensureMemorySources fills these into source_url only where it is
// still empty, labeled source_origin "memory"; a link the user
// already filled is never overwritten, and skills with no evidence
// stay blank rather than guessed. Published package ships EMPTY:
// filled only from the installing user's own records, never with
// another user's provenance map.
const MEMORY_SOURCES: Record<string, string> = {};

const installedSkillInput = z.object({
  name: z.string().min(1).max(200),
  folder: z.string().min(1).max(200),
  source_type: z.enum(["custom", "system"]),
  category: z.string().max(100).default(""),
  intro: z.string().max(2000).default(""),
  intro_zh: z.string().max(2000).default(""),
  source_url: z.string().max(500).default(""),
  // Provenance of source_url: "memory" (memory / install records),
  // "inventory" (the skill's own SKILL.md), "user" (pasted in panel).
  source_origin: z.enum(["", "memory", "inventory", "user"]).default(""),
  health: z.string().max(20).default("green"),
  health_reasons: z.array(z.string().max(500)).max(10).default([]),
  skill_md_bytes: z.number().int().min(0).default(0),
  has_scripts: z.boolean().default(false),
  has_references: z.boolean().default(false),
  has_templates: z.boolean().default(false),
  mentions_key_or_payment: z.boolean().default(false),
  call_example: z.string().max(500).default(""),
});

type InstalledInput = z.infer<typeof installedSkillInput>;

function guardOwner(ctx: Ctx) {
  // Fail closed: only a verified owner viewer may mutate. The owner's
  // page, Muse (delegate "agent"), schedule (delegate "schedule") and
  // the post-submit seed all arrive as local viewers with isOwner true;
  // share-link guests and signed-out callers do not.
  if (ctx.viewer?.isOwner !== true) {
    throw new Error("只有面板主人可以修改这里的数据。");
  }
}

function installedRow(s: InstalledInput) {
  return {
    name: s.name,
    folder: s.folder,
    sourceType: s.source_type,
    category: s.category,
    intro: s.intro.slice(0, 400),
    introZh: s.intro_zh.slice(0, 400),
    sourceUrl: s.source_url,
    sourceOrigin: s.source_url ? s.source_origin : "",
    health: s.health,
    healthReasons: JSON.stringify(s.health_reasons),
    skillMdBytes: s.skill_md_bytes,
    hasScripts: s.has_scripts ? 1 : 0,
    hasReferences: s.has_references ? 1 : 0,
    hasTemplates: s.has_templates ? 1 : 0,
    mentionsKey: s.mentions_key_or_payment ? 1 : 0,
    callExample: s.call_example || `用 $${s.folder} 帮我处理一下`,
  };
}

async function replaceInstalled(ctx: Ctx, skills: InstalledInput[]) {
  const db = ctx.db<typeof schema>();
  // Preserve what the panel already worked out and a rescan would
  // otherwise wipe: Chinese intros, a source link the user pasted in
  // (or an earlier scan found), and the resolved GitHub stars. Stars
  // only carry over when the source repo did not change under them.
  const prior = await db
    .select({
      folder: schema.installedSkills.folder,
      introZh: schema.installedSkills.introZh,
      sourceUrl: schema.installedSkills.sourceUrl,
      sourceOrigin: schema.installedSkills.sourceOrigin,
      starsNum: schema.installedSkills.starsNum,
      starsText: schema.installedSkills.starsText,
      starsRepo: schema.installedSkills.starsRepo,
      starsKind: schema.installedSkills.starsKind,
      starsOrigin: schema.installedSkills.starsOrigin,
      starsCheckedAt: schema.installedSkills.starsCheckedAt,
    })
    .from(schema.installedSkills);
  const priorByFolder = new Map(prior.map((p) => [p.folder.toLowerCase(), p]));
  const preservedStars = new Map<
    string,
    Pick<
      (typeof prior)[number],
      "starsNum" | "starsText" | "starsRepo" | "starsKind" | "starsOrigin" | "starsCheckedAt"
    >
  >();
  for (const s of skills) {
    const p = priorByFolder.get(s.folder.toLowerCase());
    if (!p) continue;
    if (!s.intro_zh && p.introZh) s.intro_zh = p.introZh;
    // Source link precedence across a rescan: a link the user pasted
    // in the panel always wins; otherwise whatever the panel already
    // recorded (memory / install records, an earlier scan) survives
    // when this scan found nothing, and keeps its provenance label
    // when this scan re-found the same repo. A different repo from
    // this scan (SKILL.md link or memory evidence) replaces the old
    // one and carries its own provenance.
    if (p.sourceOrigin === "user" && p.sourceUrl) {
      s.source_url = p.sourceUrl;
      s.source_origin = "user";
    } else if (!s.source_url && p.sourceUrl) {
      s.source_url = p.sourceUrl;
      s.source_origin =
        p.sourceOrigin === "memory" || p.sourceOrigin === "inventory"
          ? p.sourceOrigin
          : s.source_origin;
    } else if (s.source_url && p.sourceUrl) {
      const rescannedRepo = parseGithubUrl(s.source_url);
      const priorRepo = parseGithubUrl(p.sourceUrl);
      const sameRepo =
        rescannedRepo &&
        priorRepo &&
        `${rescannedRepo.owner}/${rescannedRepo.repo}`.toLowerCase() ===
          `${priorRepo.owner}/${priorRepo.repo}`.toLowerCase();
      if (sameRepo && (p.sourceOrigin === "memory" || p.sourceOrigin === "inventory")) {
        s.source_origin = p.sourceOrigin;
      }
    }
    const finalRepo = s.source_url ? parseGithubUrl(s.source_url) : null;
    const priorRepo = p.sourceUrl ? parseGithubUrl(p.sourceUrl) : null;
    const sameRepo =
      !finalRepo ||
      (priorRepo &&
        `${finalRepo.owner}/${finalRepo.repo}`.toLowerCase() ===
          `${priorRepo.owner}/${priorRepo.repo}`.toLowerCase());
    if (p.starsCheckedAt && sameRepo) {
      preservedStars.set(s.folder.toLowerCase(), {
        starsNum: p.starsNum,
        starsText: p.starsText,
        starsRepo: p.starsRepo,
        starsKind: p.starsKind,
        starsOrigin: p.starsOrigin,
        starsCheckedAt: p.starsCheckedAt,
      });
    }
  }
  await db.delete(schema.installedSkills);
  for (let i = 0; i < skills.length; i += 100) {
    const chunk = skills.slice(i, i + 100).map((s) => ({
      ...installedRow(s),
      ...(preservedStars.get(s.folder.toLowerCase()) ?? {}),
    }));
    if (chunk.length) await db.insert(schema.installedSkills).values(chunk);
  }
  // Installed set changed: catalog entries claim installed skills by
  // URL / repo name, and that assignment is precomputed server-side.
  await recomputeClaims(ctx);
}

// ---------- GitHub source fetching / parsing ----------

function parseGithubUrl(raw: string): { owner: string; repo: string } | null {
  const text = raw.trim().replace(/\.git$/, "");
  const m =
    text.match(/github\.com[/:]([\w.-]+)\/([\w.-]+)/i) ??
    text.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!m || !m[1] || !m[2]) return null;
  return { owner: m[1], repo: m[2] };
}

const GH_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "muse-skills-panel",
};

type CatalogDraft = {
  fullName: string;
  repoName: string;
  url: string;
  starsText: string;
  starsNum: number;
  description: string;
  category: string;
  safety: string;
  safetyUrl: string;
  searchExtra?: string;
  skipBacklogTranslate?: boolean;
};

// Sync progress for large sources: written to panel_meta as the
// import advances (download → parse → chunked insert) so the panel
// can show a live progress bar by polling the shell, instead of one
// long silent mutation. One sync at a time (global lock below).
type SyncProgress = {
  ownerRepo: string;
  phase: string;
  done: number;
  total: number;
  startedAt: string;
};

type ProgressFn = (phase: string, done: number, total: number) => Promise<void>;

async function readSyncProgress(
  ctx: Ctx,
  knownMeta?: Record<string, string>,
): Promise<SyncProgress | null> {
  const meta = knownMeta ?? (await getMeta(ctx));
  const raw = meta["sync_progress"];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SyncProgress;
    // A crashed/killed sync leaves stale progress behind; after
    // 15 minutes it no longer blocks or displays.
    if (Date.now() - new Date(parsed.startedAt).getTime() > 15 * 60_000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function syncProgressWriter(ctx: Ctx, ownerRepo: string): ProgressFn {
  const startedAt = new Date().toISOString();
  let lastWrite = 0;
  return async (phase, done, total) => {
    const now = Date.now();
    // Throttle meta writes during chunked inserts (hundreds of
    // chunks); phase changes and completion always write.
    if (phase === "入库" && done < total && now - lastWrite < 1500) return;
    lastWrite = now;
    await setMeta(
      ctx,
      "sync_progress",
      JSON.stringify({ ownerRepo, phase, done, total, startedAt }),
    );
  };
}

async function clearSyncProgress(ctx: Ctx) {
  await setMeta(ctx, "sync_progress", "");
}

// Background bootstrap of the default sources: the three auto
// sources fetch in parallel and store one at a time as each fetch
// lands （先入完的先上架）, the other eight are only listed for
// manual 同步， while the panel is already usable. Progress lives in
// panel_meta like sync_progress, but per auto source, so the panel
// can show 已上架 X/3 plus what is still 拉取中/入库中.
type BootstrapSourceState = {
  ownerRepo: string;
  state: "waiting" | "fetching" | "storing" | "done" | "failed";
  phase: string;
  done: number;
  total: number;
  count: number;
  error: string;
};

type BootstrapProgress = {
  token: string;
  startedAt: string;
  updatedAt: string;
  sources: BootstrapSourceState[];
};

async function readBootstrapProgress(
  ctx: Ctx,
  knownMeta?: Record<string, string>,
): Promise<BootstrapProgress | null> {
  const meta = knownMeta ?? (await getMeta(ctx));
  const raw = meta["bootstrap_progress"];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as BootstrapProgress;
    // updatedAt is a heartbeat (rewritten as progress advances); a
    // bootstrap silent for 5 minutes is dead, not slow — the longest
    // quiet stretch is the hub index download, well under that.
    if (Date.now() - new Date(parsed.updatedAt).getTime() > 5 * 60_000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseStars(text: string): number {
  const t = text.trim().replace(/,/g, "").replace(/⭐|★/g, "").trim();
  const m = t.match(/^([\d.]+)\s*([kKmM])?$/);
  if (!m || !m[1]) return 0;
  const n = parseFloat(m[1]);
  if (Number.isNaN(n)) return 0;
  const mult = m[2]?.toLowerCase() === "k" ? 1_000 : m[2]?.toLowerCase() === "m" ? 1_000_000 : 1;
  return Math.round(n * mult);
}

function cleanCategory(raw: string): string {
  return raw.replace(/^[^\p{L}\p{N}]+/u, "").trim().slice(0, 60);
}

function cleanListDescription(raw: string): string {
  return raw
    .replace(/\s*\*By \[[^\]]*\]\([^)]*\)\*\s*$/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

// README section titles as catalog categories, folded where a list
// groups by publisher instead of topic: VoltAgent's per-team
// sections ("Official Claude Skills", "Skills by Stripe Team", …)
// are one 官方技能 category, not sixty English ones. A bare Skills
// section (hesreallyhim) is 精选技能； Community Skills keeps its
// own bucket until a subcategory heading overrides it.
function normalizeCategory(raw: string): string {
  const title = cleanCategory(raw);
  const lower = title.toLowerCase();
  if (/^official\b.*\bskills\b/.test(lower) || /\bskills by\b/.test(lower)) {
    return "official-skills";
  }
  if (lower === "skills") return "curated-skills";
  if (lower === "community skills") return "community-skills";
  return title;
}

// README catalogs come in a few shapes: table rows under ##
// headings (awesome-claude-video-skills) and list items under ##
// Skills / ### category headings (ComposioHQ/awesome-claude-skills),
// where links may point at a standalone repo, a subdirectory of
// another repo (…/tree/<branch>/<path> or …/blob/<branch>/<path>/
// SKILL.md), a relative directory of the source repo itself
// (./docx/), or an officialskills.sh skill page (VoltAgent's
// official sections; resolved to the real GitHub path after
// parsing). List items may be bold (VoltAgent) or carry a
// "by [author](…)" segment (hesreallyhim). Categories come from
// ##/### headings and <details><summary> group titles. When the
// README has a ## Skills section, only that section is catalogued
// — the rest is docs/resources (hesreallyhim's tools/plugins).
function parseCatalogMarkdown(
  md: string,
  owner: string,
  repo: string,
  branch: string,
): CatalogDraft[] {
  const selfFullName = `${owner}/${repo}`;
  const out: CatalogDraft[] = [];
  const seen = new Set<string>();
  const hasSkillsSection = /^##\s+Skills\s*$/m.test(md);
  let inCatalog = !hasSkillsSection;
  let category = "";
  const push = (d: CatalogDraft) => {
    const key = d.fullName.toLowerCase();
    if (key === selfFullName.toLowerCase() || seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };
  for (const line of md.split("\n")) {
    const heading2 = line.match(/^##\s+(.+)/);
    if (heading2?.[1]) {
      const title = cleanCategory(heading2[1]);
      if (hasSkillsSection) {
        inCatalog = title.toLowerCase() === "skills";
        category = inCatalog ? "curated-skills" : "";
      } else {
        category = normalizeCategory(heading2[1]);
      }
      continue;
    }
    const heading3 = line.match(/^###\s+(.+)/);
    if (heading3?.[1]) {
      if (inCatalog) category = normalizeCategory(heading3[1]);
      continue;
    }
    const summary = line.match(
      /<summary>\s*<h3[^>]*>([^<]+)<\/h3>\s*<\/summary>/i,
    );
    if (summary?.[1]) {
      if (inCatalog) category = normalizeCategory(summary[1]);
      continue;
    }
    if (!inCatalog) continue;
    // Table row: | [owner/repo](url) | stars | description | [SAFE](url) |
    const row = line.match(
      /^\|\s*\[([^\]]+)\]\((https:\/\/github\.com\/[\w.-]+\/[\w.-]+)\/?\)\s*\|([^|]*)\|([^|]*)\|(?:\s*\[([^\]]*)\]\(([^)]*)\)\s*\|)?/,
    );
    if (row?.[1] && row[2]) {
      const fullName = row[1].trim();
      push({
        fullName,
        repoName: fullName.split("/").pop() ?? fullName,
        url: row[2],
        starsText: (row[3] ?? "").trim(),
        starsNum: parseStars(row[3] ?? ""),
        description: (row[4] ?? "").trim().slice(0, 500),
        category,
        safety: (row[5] ?? "").trim(),
        safetyUrl: (row[6] ?? "").trim(),
      });
      continue;
    }
    // List item: - [name](link) - description, optionally bold
    // (VoltAgent) or with a "by [author](…)" segment (hesreallyhim).
    const item = line.match(
      /^\s*[-*]\s+(?:\*\*)?\[([^\]]+)\]\(([^)\s]+)\)(?:\*\*)?\s*(?:by\s+\[[^\]]*\]\([^)]*\)\s*)?(?:[-–—:：]\s*(.*))?$/,
    );
    if (!item?.[1] || !item[2]) continue;
    const description = cleanListDescription(item[3] ?? "");
    const link = item[2];
    const displayTail = item[1].trim().split("/").pop() ?? item[1].trim();
    // VoltAgent official sections link officialskills.sh pages
    // (/<owner>/skills/<skill>); the real repo/path is resolved
    // from the page after parsing (resolveOfficialSkills). Until
    // then the slug itself is the identity.
    const official = link.match(
      /^https:\/\/officialskills\.sh\/([\w.-]+)\/([\w.-]+)\/([\w.-]+)\/?$/,
    );
    if (official?.[1] && official[2] && official[3]) {
      push({
        fullName: `${official[1]}/${official[2]}/${official[3]}`,
        repoName: official[3],
        url: link.replace(/\/$/, ""),
        starsText: "",
        starsNum: 0,
        description,
        category,
        safety: "",
        safetyUrl: "",
      });
      continue;
    }
    const tree = link.match(
      /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/tree\/([\w.-]+)\/(.+?)\/?$/,
    );
    if (tree?.[1] && tree[2] && tree[4]) {
      const path = tree[4].replace(/^\/+|\/+$/g, "");
      push({
        fullName: `${tree[1]}/${tree[2]}/${path}`,
        repoName: path.split("/").pop() ?? path,
        url: link.replace(/\/$/, ""),
        starsText: "",
        starsNum: 0,
        description,
        category,
        safety: "",
        safetyUrl: "",
      });
      continue;
    }
    // Blob link to a skill file: …/blob/<branch>/<path>/SKILL.md is
    // the skill at <path>; a root SKILL.md is the repo itself.
    const blob = link.match(
      /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/blob\/([\w.-]+)\/(.+?)\/?$/,
    );
    if (blob?.[1] && blob[2] && blob[3] && blob[4]) {
      const filePath = blob[4].replace(/^\/+|\/+$/g, "");
      const dir = filePath.replace(/\/?[^/]+\.md$/i, "");
      if (!dir) {
        push({
          fullName: `${blob[1]}/${blob[2]}`,
          repoName: blob[2],
          url: `https://github.com/${blob[1]}/${blob[2]}`,
          starsText: "",
          starsNum: 0,
          description,
          category,
          safety: "",
          safetyUrl: "",
        });
      } else {
        push({
          fullName: `${blob[1]}/${blob[2]}/${dir}`,
          repoName: displayTail || (dir.split("/").pop() ?? dir),
          url: `https://github.com/${blob[1]}/${blob[2]}/tree/${blob[3]}/${dir}`,
          starsText: "",
          starsNum: 0,
          description,
          category,
          safety: "",
          safetyUrl: "",
        });
      }
      continue;
    }
    const standalone = link.match(
      /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/?$/,
    );
    if (standalone?.[1] && standalone[2]) {
      push({
        fullName: `${standalone[1]}/${standalone[2]}`,
        repoName: standalone[2],
        url: `https://github.com/${standalone[1]}/${standalone[2]}`,
        starsText: "",
        starsNum: 0,
        description,
        category,
        safety: "",
        safetyUrl: "",
      });
      continue;
    }
    const relative =
      link.match(/^\.\/([\w.-]+(?:\/[\w.-]+)*)\/?$/) ??
      link.match(/^\.\.\/(skills\/[\w.-]+)\/SKILL\.md$/i);
    if (relative?.[1]) {
      const path = relative[1];
      push({
        fullName: `${owner}/${repo}/${path}`,
        repoName: path.split("/").pop() ?? path,
        url: `https://github.com/${owner}/${repo}/tree/${branch}/${path}`,
        starsText: "",
        starsNum: 0,
        description,
        category,
        safety: "",
        safetyUrl: "",
      });
    }
    // External non-GitHub links are not installable skill repos; skip.
  }
  return out;
}

// Structured catalog files some list repos publish next to their README:
// catalog.csv (name,description,category,source,path) and
// skills_index.json ([{name,path,category,description,risk,...}]).
// Entries point at the skill's directory inside the source repo.
function subdirEntry(
  owner: string,
  repo: string,
  branch: string,
  name: string,
  path: string,
  description: string,
  category: string,
  safety: string,
): CatalogDraft {
  const cleanPath = path.replace(/^\/+|\/+$/g, "");
  const encoded = cleanPath.split("/").map(encodeURIComponent).join("/");
  return {
    fullName: `${owner}/${repo}/${cleanPath}`,
    repoName: name,
    url: `https://github.com/${owner}/${repo}/tree/${branch}/${encoded}`,
    starsText: "",
    starsNum: 0,
    description: description.trim().slice(0, 300),
    category: category.trim().slice(0, 60),
    safety,
    safetyUrl: "",
  };
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

function parseCatalogCsv(
  text: string,
  owner: string,
  repo: string,
  branch: string,
): CatalogDraft[] {
  const rows = parseCsvRows(text);
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const nameCol = col("name");
  const pathCol = col("path");
  if (nameCol < 0 || pathCol < 0) return [];
  const descCol = col("description");
  const catCol = col("category");
  const out: CatalogDraft[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    const name = (r[nameCol] ?? "").trim();
    const path = (r[pathCol] ?? "").trim();
    if (!name || !path || seen.has(path.toLowerCase())) continue;
    seen.add(path.toLowerCase());
    out.push(
      subdirEntry(
        owner,
        repo,
        branch,
        name,
        path,
        descCol >= 0 ? (r[descCol] ?? "") : "",
        catCol >= 0 ? (r[catCol] ?? "") : "",
        "",
      ),
    );
  }
  return out;
}

function parseSkillsIndexJson(
  text: string,
  owner: string,
  repo: string,
  branch: string,
): CatalogDraft[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: CatalogDraft[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = typeof o["name"] === "string" ? o["name"].trim() : "";
    const path = typeof o["path"] === "string" ? o["path"].trim() : "";
    if (!name || !path || seen.has(path.toLowerCase())) continue;
    seen.add(path.toLowerCase());
    const risk = typeof o["risk"] === "string" ? o["risk"].trim().toLowerCase() : "";
    const safety =
      risk === "safe"
        ? "SAFE"
        : risk && risk !== "none" && risk !== "unknown"
          ? `风险 ${risk.toUpperCase()}`
          : "";
    out.push(
      subdirEntry(
        owner,
        repo,
        branch,
        name,
        path,
        typeof o["description"] === "string" ? o["description"] : "",
        typeof o["category"] === "string" ? o["category"] : "",
        safety,
      ),
    );
  }
  return out;
}

// ---------- In-repo skill catalogs (official sources) ----------
// Official skill repos don't publish an awesome-list README; their
// catalog is the repo itself. Three shapes, tried in fetch order:
// docs/README.skills.md table (github/awesome-copilot: one row per
// skill under skills/<name>/), marketplace.json plugin bundles
// (anthropics/skills lists skills[] paths; anthropics/
// knowledge-work-plugins local plugins each hold skills/<name>/),
// and the README list parser above for curated lists.

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "muse-skills-panel" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function rawUrl(owner: string, repo: string, branch: string, path: string): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encoded}`;
}

async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
  onProgress?: (done: number, total: number) => Promise<void>,
): Promise<R[]> {
  const out: R[] = new Array(items.length) as R[];
  let next = 0;
  let done = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const i = next++;
        const item = items[i];
        if (item === undefined) break;
        out[i] = await fn(item);
        done += 1;
        if (done % 25 === 0 || done === items.length) {
          await onProgress?.(done, items.length);
        }
      }
    },
  );
  await Promise.all(workers);
  return out;
}

function dedupeDrafts(entries: CatalogDraft[]): CatalogDraft[] {
  const seen = new Set<string>();
  const out: CatalogDraft[] = [];
  for (const e of entries) {
    const key = e.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

// docs/README.skills.md: | [name](../skills/<name>/SKILL.md)… | desc | assets |
function parseSkillsTableMarkdown(
  md: string,
  owner: string,
  repo: string,
  branch: string,
): CatalogDraft[] {
  const out: CatalogDraft[] = [];
  for (const line of md.split("\n")) {
    const row = line.match(
      /^\|\s*\[([^\]]+)\]\(\.\.\/(skills\/[\w.-]+)\/SKILL\.md\)[^|]*\|([^|]*)\|/i,
    );
    if (!row?.[1] || !row[2]) continue;
    out.push(
      subdirEntry(
        owner,
        repo,
        branch,
        row[1].trim(),
        row[2],
        cleanListDescription(row[3] ?? ""),
        "agent-skills",
        "",
      ),
    );
  }
  return dedupeDrafts(out);
}

// SKILL.md frontmatter description (name is the directory's; the
// frontmatter name occasionally differs and folder matching for
// installed claims wants the directory).
function skillMdDescription(md: string): string {
  const fm = md.match(/^---\n([\s\S]*?)\n---/);
  if (!fm?.[1]) return "";
  const lines = fm[1].split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = (lines[i] ?? "").match(/^description:\s*(.*)$/);
    if (!m) continue;
    let value = (m[1] ?? "").trim();
    if (value === ">" || value === ">-" || value === "|" || value === "|-") {
      const parts: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? "";
        if (!/^\s+\S/.test(next)) break;
        parts.push(next.trim());
      }
      value = parts.join(" ");
    }
    return value.replace(/^["']|["']$/g, "").trim().slice(0, 300);
  }
  return "";
}

// Directory listing of one repo path without the GitHub API (which
// rate-limits at 60/hr unauthenticated on a shared IP): the repo
// web page embeds its tree as JSON. Used to discover
// <plugin>/skills/<name>/ in marketplace repos.
async function listRepoDir(
  owner: string,
  repo: string,
  branch: string,
  path: string,
): Promise<string[]> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const html = await fetchText(
    `https://github.com/${owner}/${repo}/tree/${branch}/${encoded}`,
  );
  if (!html) return [];
  const m = html.match(
    /<script type="application\/json" data-target="react-app\.embeddedData">([\s\S]*?)<\/script>/,
  );
  if (!m?.[1]) return [];
  try {
    const data = JSON.parse(m[1]) as {
      payload?: {
        codeViewTreeRoute?: {
          tree?: { items?: { name?: string; contentType?: string }[] };
        };
      };
    };
    const items = data.payload?.codeViewTreeRoute?.tree?.items ?? [];
    return items
      .filter((i) => i.contentType === "directory" && i.name)
      .map((i) => i.name as string);
  } catch {
    return [];
  }
}

type MarketplacePlugin = {
  name?: unknown;
  description?: unknown;
  category?: unknown;
  source?: unknown;
  skills?: unknown;
};

// marketplace.json (.claude-plugin/ or .github/plugin/): plugins
// with an explicit skills[] list, plus local plugins whose skills
// live under <source>/skills/<name>/. External plugins (source is
// an object pointing at another repo) are skipped — they are
// plugin bundles, not skills in this repo, and cataloguing them as
// skills would mislabel them. Descriptions come from each
// SKILL.md frontmatter, fetched in parallel; the plugin
// description is the fallback.
async function fetchMarketplaceCatalog(
  owner: string,
  repo: string,
  branch: string,
  onProgress?: ProgressFn,
): Promise<CatalogDraft[]> {
  let plugins: MarketplacePlugin[] = [];
  for (const file of [
    ".claude-plugin/marketplace.json",
    ".github/plugin/marketplace.json",
  ]) {
    const text = await fetchText(rawUrl(owner, repo, branch, file));
    if (!text) continue;
    try {
      const parsed = JSON.parse(text) as { plugins?: unknown };
      if (Array.isArray(parsed.plugins)) {
        plugins = parsed.plugins as MarketplacePlugin[];
        break;
      }
    } catch {
      // try the next location
    }
  }
  if (!plugins.length) return [];

  type Pending = { path: string; category: string; fallbackDesc: string };
  const pending: Pending[] = [];
  const localPlugins: { base: string; category: string; fallbackDesc: string }[] =
    [];
  for (const plugin of plugins) {
    const name = typeof plugin.name === "string" ? plugin.name.trim() : "";
    if (!name) continue;
    const description =
      typeof plugin.description === "string" ? plugin.description : "";
    const category =
      typeof plugin.category === "string" && plugin.category.trim()
        ? plugin.category.trim()
        : name;
    const source = typeof plugin.source === "string" ? plugin.source : null;
    const base = (source ?? "./").replace(/^\.\//, "").replace(/\/$/, "");
    if (Array.isArray(plugin.skills)) {
      for (const skillPath of plugin.skills) {
        if (typeof skillPath !== "string") continue;
        const rel = skillPath.replace(/^\.\//, "").replace(/\/$/, "");
        if (!rel) continue;
        pending.push({
          path: base ? `${base}/${rel}` : rel,
          category,
          fallbackDesc: description,
        });
      }
    } else if (source !== null && base) {
      localPlugins.push({ base, category, fallbackDesc: description });
    }
  }
  if (localPlugins.length) {
    await onProgress?.("拉取插件目录", 0, localPlugins.length);
    const listings = await mapConcurrent(localPlugins, 8, async (plugin) => ({
      plugin,
      dirs: await listRepoDir(owner, repo, branch, `${plugin.base}/skills`),
    }));
    for (const { plugin, dirs } of listings) {
      for (const dir of dirs) {
        pending.push({
          path: `${plugin.base}/skills/${dir}`,
          category: plugin.category,
          fallbackDesc: plugin.fallbackDesc,
        });
      }
    }
  }
  if (pending.length < 3) return [];
  await onProgress?.("拉取技能说明", 0, pending.length);
  const entries = await mapConcurrent(
    pending,
    12,
    async (p) => {
      const md = await fetchText(
        rawUrl(owner, repo, branch, `${p.path}/SKILL.md`),
      );
      const description = (md ? skillMdDescription(md) : "") || p.fallbackDesc;
      return subdirEntry(
        owner,
        repo,
        branch,
        p.path.split("/").pop() ?? p.path,
        p.path,
        description,
        p.category,
        "",
      );
    },
    async (done, total) => {
      await onProgress?.("拉取技能说明", done, total);
    },
  );
  return dedupeDrafts(entries);
}

// VoltAgent's official sections link officialskills.sh skill pages
// instead of GitHub; each page carries the real GitHub tree link
// (the repo/path pattern varies per publisher, so it cannot be
// derived from the slug). Resolve in parallel with progress;
// unresolved pages keep their officialskills.sh URL and slug
// identity rather than being dropped.
async function resolveOfficialSkills(
  entries: CatalogDraft[],
  onProgress?: ProgressFn,
): Promise<CatalogDraft[]> {
  const targets = entries.filter((e) => e.url.includes("officialskills.sh/"));
  if (!targets.length) return entries;
  await onProgress?.("解析官方链接", 0, targets.length);
  await mapConcurrent(
    targets,
    16,
    async (entry) => {
      const html = await fetchText(entry.url);
      if (!html) return;
      const m = html.match(
        /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/tree\/([\w.-]+)\/([^"\\ <]+)/,
      );
      if (!m?.[1] || !m[2] || !m[3] || !m[4]) return;
      const path = decodeURIComponent(m[4]).replace(/\/$/, "");
      entry.url = `https://github.com/${m[1]}/${m[2]}/tree/${m[3]}/${path}`;
      entry.fullName = `${m[1]}/${m[2]}/${path}`;
      // repoName keeps the listed skill name: the directory tail
      // occasionally differs (hashicorp/azure-verified-modules
      // lives at terraform/code-generation).
    },
    async (done, total) => {
      await onProgress?.("解析官方链接", done, total);
    },
  );
  return dedupeDrafts(entries);
}

// agent-skills-hub's catalog does not live in its repo (the repo is
// the site's code; the 267k+ directory sits in its hosted database,
// which its NOTICE reserves to the site itself). The sanctioned
// public channel is the read-only search index the project publishes
// for agents/CLI offline use (agentskillshub.top/search-index.json,
// CC BY 4.0 catalog metadata): every entry with >= 5 stars — 61,802
// at check time — with stars, category, security grade and Chinese
// search keywords. That whole index is what gets stored; entries
// under 5 stars are not in the public index and stay out rather
// than scraping the site's private backend.
async function fetchHubCatalog(
  onProgress?: ProgressFn,
): Promise<CatalogDraft[]> {
  await onProgress?.("拉取公开索引", 0, 0);
  const res = await fetch("https://agentskillshub.top/search-index.json", {
    headers: { "User-Agent": "muse-skills-panel" },
  });
  if (!res.ok) {
    throw new Error(`agent-skills-hub 公开索引返回 ${res.status}，稍后再试。`);
  }
  const data = (await res.json()) as {
    count?: number;
    skills?: {
      f?: string;
      n?: string;
      s?: number;
      d?: string;
      c?: string;
      g?: string;
      t?: string[];
      p?: string[];
      w?: string;
    }[];
  };
  const skills = data.skills ?? [];
  if (skills.length < 3) {
    throw new Error("agent-skills-hub 公开索引为空，稍后再试。");
  }
  await onProgress?.("解析索引", 0, skills.length);
  const gradeSafety: Record<string, string> = {
    safe: "SAFE",
    caution: "CAUTION",
    unsafe: "风险 UNSAFE",
    reject: "风险 REJECT",
  };
  const out: CatalogDraft[] = [];
  const seen = new Set<string>();
  let parsedCount = 0;
  for (const item of skills) {
    // Yield periodically: mapping 61k entries in one synchronous run
    // starves concurrent panel queries sharing the worker, which is
    // what left the panel hanging during this import.
    if (++parsedCount % 4000 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const fullName = (item.f ?? "").trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) continue;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const stars = typeof item.s === "number" ? item.s : 0;
    const safety = gradeSafety[(item.g ?? "").toLowerCase()] ?? "";
    out.push({
      fullName,
      repoName: (item.n ?? "").trim() || (fullName.split("/")[1] ?? fullName),
      url: `https://github.com/${fullName}`,
      starsText: formatStars(stars),
      starsNum: stars,
      description: (item.d ?? "").trim().slice(0, 300),
      category: (item.c ?? "").trim().slice(0, 60),
      safety,
      // Per-repo grade pages exist for 50+ star repos.
      safetyUrl:
        safety && stars >= 50
          ? `https://agentskillshub.top/skill/${fullName}/`
          : "",
      searchExtra: [item.w ?? "", ...(item.t ?? []), ...(item.p ?? [])]
        .join(" ")
        .slice(0, 600),
      skipBacklogTranslate: true,
    });
  }
  return out;
}

type FetchedCatalog = {
  kind: "list" | "single";
  name: string;
  entries: CatalogDraft[];
  sourceStars: number;
};

// The local X热门Skill source: no fetch, the curated list is
// embedded (x-hot-skills.ts). Entries are standalone repos with a
// Chinese description and no snapshot stars — the on-view lookup
// fills each repo's own stars. A caution about permissions /
// account risk becomes the CAUTION safety badge; softer cautions
// （目录类 / 工具类 / 许可待核…) stay in the description text.
function localXHotCatalog(): FetchedCatalog {
  return {
    kind: "list",
    name: X_HOT_SOURCE.name,
    sourceStars: 0,
    entries: X_HOT_ITEMS.map((item) => ({
      fullName: item.repo,
      repoName: item.name,
      url: `https://github.com/${item.repo}`,
      starsText: "",
      starsNum: 0,
      description: item.caution
        ? `${item.descriptionZh}（注意：${item.caution}）`
        : item.descriptionZh,
      category: item.category,
      safety: /高权限|账号|条款|审计|cookie|登录/i.test(item.caution)
        ? "CAUTION"
        : "",
      safetyUrl: "",
      searchExtra: `X热门 ${item.signal} ${item.caution} ${item.repo.split("/")[1] ?? ""}`,
    })),
  };
}

async function fetchSourceCatalog(
  owner: string,
  repo: string,
  onProgress?: ProgressFn,
): Promise<{
  kind: "list" | "single";
  name: string;
  entries: CatalogDraft[];
  sourceStars: number;
}> {
  const fullName = `${owner}/${repo}`;
  // The repo API gives the default branch + source stars, but its
  // unauthenticated quota (60/hr, shared IP) is often exhausted —
  // adding several sources at once would fail on it. A rate-limited
  // or failed API call falls back to probing raw files on the
  // usual branch names; source stars stay unknown (0) until the
  // on-view lookup fills them, and a resync keeps the stored count.
  let branches = ["main", "master"];
  let sourceStars = 0;
  let repoDescription = "";
  try {
    const apiRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: GH_HEADERS,
      signal: AbortSignal.timeout(20_000),
    });
    if (apiRes.status === 404) {
      throw new Error(`找不到仓库 ${owner}/${repo}，检查一下链接。`);
    }
    if (apiRes.ok) {
      const api = (await apiRes.json()) as {
        default_branch?: string;
        description?: string | null;
        stargazers_count?: number;
      };
      branches = [api.default_branch ?? "main"];
      sourceStars = api.stargazers_count ?? 0;
      repoDescription = api.description ?? "";
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("找不到仓库")) throw e;
    // Network/API failure: raw probing below decides.
  }

  // agent-skills-hub publishes its catalog as a public search index,
  // not in the repo (see fetchHubCatalog).
  if (fullName.toLowerCase() === "zhuyansen/agent-skills-hub") {
    const entries = await fetchHubCatalog(onProgress);
    return { kind: "list", name: repo, entries, sourceStars };
  }

  for (const branch of branches) {
    // Structured catalog files first: they carry the full list with
    // categories/descriptions that a README table usually truncates.
    const structured: { file: string; parse: typeof parseCatalogCsv }[] = [
      { file: "catalog.csv", parse: parseCatalogCsv },
      { file: "skills_index.json", parse: parseSkillsIndexJson },
    ];
    for (const { file, parse } of structured) {
      const text = await fetchText(rawUrl(owner, repo, branch, file));
      if (!text) continue;
      const entries = parse(text, owner, repo, branch);
      if (entries.length >= 3) {
        return { kind: "list", name: repo, entries, sourceStars };
      }
    }

    // In-repo skill index table (github/awesome-copilot).
    const skillsTable = await fetchText(
      rawUrl(owner, repo, branch, "docs/README.skills.md"),
    );
    if (skillsTable) {
      const entries = parseSkillsTableMarkdown(skillsTable, owner, repo, branch);
      if (entries.length >= 3) {
        return { kind: "list", name: repo, entries, sourceStars };
      }
    }

    // Marketplace plugin bundles (anthropics/skills,
    // anthropics/knowledge-work-plugins).
    const marketplace = await fetchMarketplaceCatalog(
      owner,
      repo,
      branch,
      onProgress,
    );
    if (marketplace.length >= 3) {
      return { kind: "list", name: repo, entries: marketplace, sourceStars };
    }

    let entries: CatalogDraft[] = [];
    for (const file of ["README.zh-CN.md", "README.md", "readme.md"]) {
      const md = await fetchText(rawUrl(owner, repo, branch, file));
      if (!md) continue;
      entries = parseCatalogMarkdown(md, owner, repo, branch);
      if (entries.length >= 3) break;
    }
    if (entries.length >= 3) {
      entries = await resolveOfficialSkills(entries, onProgress);
      return { kind: "list", name: repo, entries, sourceStars };
    }
  }

  return {
    kind: "single",
    name: repo,
    sourceStars,
    entries: [
      {
        fullName,
        repoName: repo,
        url: `https://github.com/${fullName}`,
        starsText: sourceStars ? formatStars(sourceStars) : "",
        starsNum: sourceStars,
        description: repoDescription.slice(0, 500),
        category: "单个仓库",
        safety: "",
        safetyUrl: "",
      },
    ],
  };
}

// Returns the dedup keys this store touched (prior ∪ new
// full_names) so the caller can re-pick representative rows for
// exactly those groups.
async function storeCatalog(
  ctx: Ctx,
  sourceId: number,
  entries: CatalogDraft[],
  onProgress?: ProgressFn,
): Promise<string[]> {
  const db = ctx.db<typeof schema>();
  // Carry over what the panel already worked out and a resync would
  // otherwise wipe: Chinese descriptions (keyed by original text, so
  // duplicates across sources share one translation) and star counts
  // looked up on demand for entries whose source list carries none.
  // Only this source's prior rows are loaded; translations are
  // fetched by description index in chunks for small sources, or as
  // one translated-text map for a huge source (61k descriptions
  // would otherwise be 300+ IN queries).
  const prior = await db
    .select({
      fullName: schema.catalogEntries.fullName,
      starsText: schema.catalogEntries.starsText,
      starsNum: schema.catalogEntries.starsNum,
      starsCheckedAt: schema.catalogEntries.starsCheckedAt,
      skillMdPath: schema.catalogEntries.skillMdPath,
      skillMdCheckedAt: schema.catalogEntries.skillMdCheckedAt,
    })
    .from(schema.catalogEntries)
    .where(eq(schema.catalogEntries.sourceId, sourceId));
  const priorByName = new Map(prior.map((p) => [p.fullName.toLowerCase(), p]));
  const zhByText = new Map<string, string>();
  const descriptions = [...new Set(entries.map((e) => e.description).filter(Boolean))];
  if (descriptions.length > 3000) {
    const rows = await db
      .select({
        description: schema.catalogEntries.description,
        descriptionZh: schema.catalogEntries.descriptionZh,
      })
      .from(schema.catalogEntries)
      .where(ne(schema.catalogEntries.descriptionZh, ""));
    for (const r of rows) {
      if (!zhByText.has(r.description)) zhByText.set(r.description, r.descriptionZh);
    }
  } else {
    for (let i = 0; i < descriptions.length; i += 200) {
      const chunk = descriptions.slice(i, i + 200);
      const rows = await db
        .select({
          description: schema.catalogEntries.description,
          descriptionZh: schema.catalogEntries.descriptionZh,
        })
        .from(schema.catalogEntries)
        .where(
          and(
            inArray(schema.catalogEntries.description, chunk),
            ne(schema.catalogEntries.descriptionZh, ""),
          ),
        );
      for (const r of rows) zhByText.set(r.description, r.descriptionZh);
    }
  }
  await db
    .delete(schema.catalogEntries)
    .where(eq(schema.catalogEntries.sourceId, sourceId));
  // Chunked insert with progress: a 61k-entry source lands
  // progressively (rows are queryable as they arrive) and the panel
  // progress bar advances instead of one long silent write.
  await onProgress?.("入库", 0, entries.length);
  const freshCheckedAfter = Date.now() - 7 * 24 * 60 * 60_000;
  for (let i = 0; i < entries.length; i += 250) {
    const chunk = entries.slice(i, i + 250).map((e) => {
      const old = priorByName.get(e.fullName.toLowerCase());
      // A star count fetched from GitHub within the week beats the
      // source list's snapshot (the hub index / README table can lag
      // GitHub by days, and overwriting a fresh lookup with it made
      // the same skill show different numbers on different
      // accounts). An older checked value yields to the fresh
      // snapshot, and its checked-at resets so the snapshot refreshes
      // on view instead of masquerading as checked at that time.
      const keepOldStars =
        !!old?.starsText &&
        (!e.starsText ||
          (old.starsCheckedAt !== null &&
            old.starsCheckedAt.getTime() > freshCheckedAfter));
      const descriptionZh = zhByText.get(e.description) ?? "";
      const { searchExtra: _searchExtra, skipBacklogTranslate: _skip, ...row } = e;
      return {
        sourceId,
        ...row,
        starsText: keepOldStars ? (old?.starsText ?? "") : e.starsText,
        starsNum: keepOldStars ? (old?.starsNum ?? 0) : e.starsNum,
        starsCheckedAt: keepOldStars
          ? (old?.starsCheckedAt ?? null)
          : e.starsText
            ? null
            : (old?.starsCheckedAt ?? null),
        descriptionZh,
        // The live SKILL.md check outcome survives a resync like
        // looked-up stars do; otherwise the daily refresh would flip
        // a confirmed 适合 back to unconfirmed 谨慎.
        skillMdPath: old?.skillMdPath ?? "",
        skillMdCheckedAt: old?.skillMdCheckedAt ?? null,
        // Precomputed query index (fit / category label / search
        // blob) so search-filter-sort-paginate runs in SQL.
        ...catalogIndexFields(
          {
            ...e,
            skillMdPath: old?.skillMdPath ?? "",
            skillMdCheckedAt: old?.skillMdCheckedAt ?? null,
          },
          descriptionZh,
        ),
      };
    });
    if (chunk.length) await db.insert(schema.catalogEntries).values(chunk);
    await onProgress?.("入库", Math.min(i + 250, entries.length), entries.length);
    // Let concurrent panel queries interleave between chunks.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return [
    ...prior.map((p) => p.fullName.toLowerCase()),
    ...entries.map((e) => e.fullName.toLowerCase()),
  ];
}

// Store one fetched catalog and make it shelf-ready: chunked insert,
// installed claims, cross-source dedup representative, source row.
// Shared by single-source sync and the background bootstrap (which
// fetches in parallel but stores through here one source at a time,
// so claims/primary recomputes never race each other).
async function storeFetchedCatalog(
  ctx: Ctx,
  source: {
    id: number;
    entryCount: number;
    starsNum: number;
    starsCheckedAt: Date | null;
  },
  fetched: Awaited<ReturnType<typeof fetchSourceCatalog>>,
  onProgress?: ProgressFn,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const { kind, entries, sourceStars } = fetched;
  // A fetch that suddenly returns a fraction of the known catalog
  // is a parse/rate-limit failure, not the source shrinking —
  // keep the old entries instead of wiping the source to a stub.
  if (source.entryCount >= 50 && entries.length < source.entryCount / 2) {
    throw new Error(
      `这次只拉到 ${entries.length} 条（原来 ${source.entryCount} 条），像是拉取或解析出了问题，旧目录已保留，稍后再同步。`,
    );
  }
  const affectedKeys = await storeCatalog(ctx, source.id, entries, onProgress);
  await onProgress?.("整理索引", entries.length, entries.length);
  await recomputeClaims(ctx);
  await recomputePrimary(ctx, affectedKeys);
  await db
    .update(schema.sources)
    .set({
      kind,
      entryCount: entries.length,
      // sourceStars 0 means the API was rate-limited and the count
      // is unknown — keep the stored one rather than zeroing it.
      starsNum: sourceStars || source.starsNum,
      starsCheckedAt: sourceStars ? new Date() : source.starsCheckedAt,
      lastSyncedAt: new Date(),
      syncError: null,
    })
    .where(eq(schema.sources.id, source.id));
  return entries.length;
}

async function syncSourceById(
  ctx: Ctx,
  sourceId: number,
): Promise<{ ok: boolean; count: number; error: string | null }> {
  const db = ctx.db<typeof schema>();
  const [source] = await db
    .select()
    .from(schema.sources)
    .where(eq(schema.sources.id, sourceId));
  if (!source) return { ok: false, count: 0, error: "源不存在。" };
  const isLocal = source.url === X_HOT_SOURCE.url;
  const parsed = isLocal ? null : parseGithubUrl(source.url);
  if (!isLocal && !parsed) return { ok: false, count: 0, error: "源链接无法解析。" };
  // One catalog sync at a time: a 61k-entry import and another sync
  // interleaving delete/insert chunks (and progress writes) would
  // corrupt each other's progress and claims recompute. The
  // background bootstrap counts as a sync here too.
  const bootstrap = await readBootstrapProgress(ctx);
  if (bootstrap) {
    return {
      ok: false,
      count: source.entryCount,
      error: "默认源正在后台入库，等它完成再同步这个源。",
    };
  }
  const active = await readSyncProgress(ctx);
  if (active) {
    return {
      ok: false,
      count: source.entryCount,
      error: `${active.ownerRepo} 正在同步（${active.phase}），等它完成再同步这个源。`,
    };
  }
  const onProgress = syncProgressWriter(ctx, source.ownerRepo);
  try {
    await onProgress(isLocal ? "读取本地清单" : "拉取目录", 0, 0);
    const fetched =
      isLocal || !parsed
        ? localXHotCatalog()
        : await fetchSourceCatalog(parsed.owner, parsed.repo, onProgress);
    const count = await storeFetchedCatalog(ctx, source, fetched, onProgress);
    await clearSyncProgress(ctx);
    return { ok: true, count, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : "同步失败。";
    await db
      .update(schema.sources)
      .set({ syncError: message })
      .where(eq(schema.sources.id, sourceId));
    await clearSyncProgress(ctx);
    return { ok: false, count: source.entryCount, error: message };
  }
}

// Build-time installed-skills snapshot, inserted once when the
// installed table is empty. Local and fast — the panel shows the
// installed list immediately while catalog sources import behind it.
async function seedInstalledIfEmpty(ctx: Ctx): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.installedSkills).limit(1);
  if (existing.length) return false;
  const skills = SEED_INVENTORY.skills.map((s) => ({
    name: s.name,
    folder: s.folder,
    source_type: s.source_type as "custom" | "system",
    category: s.category ?? "",
    intro: s.intro ?? "",
    intro_zh: s.intro_zh ?? "",
    source_url: s.source_url ?? "",
    source_origin: "" as const,
    health: s.health ?? "green",
    health_reasons: [...(s.health_reasons ?? [])],
    skill_md_bytes: s.skill_md_bytes ?? 0,
    has_scripts: !!s.has_scripts,
    has_references: !!s.has_references,
    has_templates: !!s.has_templates,
    mentions_key_or_payment: !!s.mentions_key_or_payment,
    call_example: s.call_example ?? "",
  }));
  await replaceInstalled(ctx, skills);
  await setMeta(ctx, "last_inventory_at", SEED_INVENTORY.generated_at);
  await setMeta(ctx, "overlap", JSON.stringify(SEED_INVENTORY.overlap_candidates));
  await setMeta(ctx, "extras", JSON.stringify(SEED_INVENTORY.extras));
  await setMeta(ctx, "inventory_status", "idle");
  return true;
}

// Background import of the default sources (see DEFAULT_SOURCE_GROUPS).
// The panel is delivered first; this runs post-submit (and again from
// the panel itself if it opens before the post-submit run lands, or
// after a killed run). Only the three `auto` sources import here
// （本地 X热门Skill + awesome-muse-skills +
// awesome-claude-video-skills), fetching in parallel and storing
// through a serial queue so each hits the shelf as it lands
// （先入完的先上架） with dedup/claims already applied. The other
// default sources are only listed as rows in 源管理 — importing
// them is the user's manual 同步. Group flags are set once every
// source in the group has been offered: a failed auto source stays
// as a row with its sync error for manual 同步 retry, and a source
// the user later removes is never re-added (force=true is the
// owner's explicit 恢复缺失的默认源， which re-adds missing rows and
// re-imports the auto ones; optional ones come back listed-only).
// `listed` in the result counts optional default sources sitting in
// 源管理 not yet imported, so the panel can say so.
async function runDefaultSourcesBootstrap(
  ctx: Ctx,
  force: boolean,
): Promise<{
  ok: boolean;
  alreadyRunning: boolean;
  total: number;
  done: number;
  failed: number;
  listed: number;
  catalog: number;
  errors: string[];
}> {
  const db = ctx.db<typeof schema>();
  const catalogCount = async () => {
    const rows = (await db.all(
      sql`SELECT coalesce(SUM(is_primary), 0) AS n FROM catalog_entries`,
    )) as { n: number }[];
    return rows[0]?.n ?? 0;
  };
  if (await readBootstrapProgress(ctx)) {
    return {
      ok: false,
      alreadyRunning: true,
      total: 0,
      done: 0,
      failed: 0,
      listed: 0,
      catalog: await catalogCount(),
      errors: [],
    };
  }
  if (await readSyncProgress(ctx)) {
    // A manual sync is mid-import; don't interleave stores with it.
    // bootstrapNeeded stays true, so the next panel open / post-submit
    // retries once the sync finishes.
    return {
      ok: false,
      alreadyRunning: true,
      total: 0,
      done: 0,
      failed: 0,
      listed: 0,
      catalog: await catalogCount(),
      errors: [],
    };
  }

  const meta = await getMeta(ctx);
  const sourceRows = await db.select().from(schema.sources);
  const byUrl = new Map(sourceRows.map((s) => [s.url, s]));
  const installedRows = await db
    .select({ id: schema.installedSkills.id })
    .from(schema.installedSkills)
    .limit(1);
  const otherGroupsOffered = DEFAULT_SOURCE_GROUPS.some(
    (g) => !g.onlyWhenEmpty && meta[g.flag] === "1",
  );

  type PlanItem = {
    def: (typeof ALL_DEFAULT_SOURCES)[number];
    existing: (typeof sourceRows)[number] | null;
    // sync/add: auto source importing now. list: optional source —
    // row inserted if missing, catalog left for manual 同步.
    action: "done" | "sync" | "add" | "list" | "skip";
  };
  const plan: PlanItem[] = [];
  const attemptedFlags: string[] = [];
  for (const group of DEFAULT_SOURCE_GROUPS) {
    const offered = meta[group.flag] === "1";
    if (offered && !force) {
      // Already offered once: whatever is missing was removed by
      // the user and stays removed.
      for (const def of group.sources) {
        plan.push({ def, existing: byUrl.get(def.url) ?? null, action: "skip" });
      }
      continue;
    }
    attemptedFlags.push(group.flag);
    for (const def of group.sources) {
      const existing = byUrl.get(def.url) ?? null;
      if (existing) {
        plan.push({
          def,
          existing,
          action:
            existing.entryCount > 0 ? "done" : def.auto ? "sync" : "list",
        });
      } else if (
        group.onlyWhenEmpty &&
        !force &&
        (sourceRows.length > 0 || (otherGroupsOffered && installedRows.length > 0))
      ) {
        // Other sources exist (or existed and were all removed):
        // the original default was removed, not pending.
        plan.push({ def, existing: null, action: "skip" });
      } else {
        plan.push({
          def,
          existing: null,
          action: def.auto ? "add" : "list",
        });
      }
    }
  }
  const pending = plan.filter((p) => p.action === "sync" || p.action === "add");
  const toList = plan.filter((p) => p.action === "list" && !p.existing);
  const needSeed = installedRows.length === 0;
  const needMemory = meta["memory_sources_seeded"] !== "1";
  // Progress counts only the auto sources on the shelf or heading
  // there （已上架 2/3 while one imports); optional sources are not
  // importing, so they never enter the progress banner. A
  // removed-and-not-restoring auto source is excluded too.
  const visible = plan.filter(
    (p) => p.def.auto && (p.action !== "skip" || p.existing !== null),
  );
  const isDone = (p: PlanItem) =>
    p.action === "done" || (p.action === "skip" && p.existing !== null);
  const doneCount = () => visible.filter(isDone).length;
  // Optional default sources present as rows but not yet imported
  // (entryCount snapshot from plan time; rows inserted below start
  // at 0, which is exactly the not-imported state).
  const listedCount = () =>
    plan.filter((p) => !p.def.auto && p.existing && p.existing.entryCount === 0)
      .length;

  if (!pending.length && !toList.length && !needSeed && !needMemory) {
    // Everything already offered (the usual post-submit run on an
    // established panel): just record that the groups were offered,
    // no progress banner, no fetches. Already-imported optional
    // sources keep their data; never-imported ones stay listed.
    for (const flag of attemptedFlags) await setMeta(ctx, flag, "1");
    return {
      ok: true,
      alreadyRunning: false,
      total: visible.length,
      done: doneCount(),
      failed: 0,
      listed: listedCount(),
      catalog: await catalogCount(),
      errors: [],
    };
  }

  const progress: BootstrapProgress = {
    token: crypto.randomUUID(),
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sources: visible.map((p) => ({
      ownerRepo: p.def.ownerRepo,
      state: isDone(p) ? "done" : "waiting",
      phase: isDone(p) ? "已上架" : "等待入库",
      done: 0,
      total: 0,
      count: p.existing?.entryCount ?? 0,
      error: "",
    })),
  };
  const stateByRepo = new Map(progress.sources.map((s) => [s.ownerRepo, s]));
  // Atomic claim: only one bootstrap runs at a time, even when the
  // post-submit invocation and a panel-open trigger race. A stale
  // leftover (dead run) is cleared first so the claim can land.
  const rawExisting = meta["bootstrap_progress"];
  if (rawExisting) await setMeta(ctx, "bootstrap_progress", "");
  const claimed = (await db.all(
    sql`INSERT INTO panel_meta (meta_key, value) VALUES ('bootstrap_progress', ${JSON.stringify(progress)})
        ON CONFLICT(meta_key) DO UPDATE SET value = excluded.value
        WHERE panel_meta.value = '' RETURNING value`,
  )) as { value: string }[];
  if (!claimed.length) {
    return {
      ok: false,
      alreadyRunning: true,
      total: visible.length,
      done: doneCount(),
      failed: 0,
      listed: 0,
      catalog: await catalogCount(),
      errors: [],
    };
  }

  let lastWrite = 0;
  const writeProgress = async (forceWrite = false) => {
    const now = Date.now();
    if (!forceWrite && now - lastWrite < 700) return;
    lastWrite = now;
    progress.updatedAt = new Date().toISOString();
    await setMeta(ctx, "bootstrap_progress", JSON.stringify(progress));
  };
  const errors: string[] = [];
  try {
    await seedInstalledIfEmpty(ctx);
    // Source rows up front: 源管理 lists all eleven immediately —
    // auto ones showing 拉取中/入库中， optional ones as 未入库
    // awaiting a manual 同步 — instead of sources popping in one by
    // one as their turn comes.
    for (const item of [...pending, ...toList]) {
      if (item.existing) continue;
      const inserted = await db
        .insert(schema.sources)
        .values({
          name: item.def.name,
          url: item.def.url,
          ownerRepo: item.def.ownerRepo,
          kind: "list",
        })
        .onConflictDoNothing()
        .returning();
      item.existing =
        inserted[0] ??
        (await db
          .select()
          .from(schema.sources)
          .where(eq(schema.sources.url, item.def.url)))[0] ??
        null;
    }
    await writeProgress(true);

    // Parallel fetch, serial store: the pending auto sources fetch
    // at once (two README/catalog pulls plus the embedded local
    // list); storing is DB-bound and recomputes claims/dedup, so
    // stores queue one at a time in fetch-completion order.
    let storeChain: Promise<void> = Promise.resolve();
    const tasks = pending.map((item) =>
      (async () => {
        const state = stateByRepo.get(item.def.ownerRepo);
        const source = item.existing;
        if (!state || !source) return;
        const parsed = item.def.local ? null : parseGithubUrl(item.def.url);
        if (!item.def.local && !parsed) {
          state.state = "failed";
          state.error = "源链接无法解析。";
          errors.push(`${item.def.ownerRepo} 同步失败：源链接无法解析。`);
          await writeProgress(true);
          return;
        }
        const onProgress: ProgressFn = async (phase, done, total) => {
          state.state =
            phase === "入库" || phase === "整理索引" ? "storing" : "fetching";
          state.phase = phase;
          state.done = done;
          state.total = total;
          await writeProgress();
        };
        let fetched: Awaited<ReturnType<typeof fetchSourceCatalog>>;
        try {
          state.state = "fetching";
          state.phase = item.def.local ? "读取本地清单" : "拉取目录";
          await writeProgress(true);
          fetched =
            item.def.local || !parsed
              ? localXHotCatalog()
              : await fetchSourceCatalog(parsed.owner, parsed.repo, onProgress);
        } catch (e) {
          const message = e instanceof Error ? e.message : "同步失败。";
          state.state = "failed";
          state.error = message;
          errors.push(`${item.def.ownerRepo} 同步失败：${message}`);
          await db
            .update(schema.sources)
            .set({ syncError: message })
            .where(eq(schema.sources.id, source.id));
          await writeProgress(true);
          return;
        }
        const storeTask = storeChain.then(async () => {
          try {
            state.state = "storing";
            state.phase = "入库";
            state.done = 0;
            state.total = fetched.entries.length;
            await writeProgress(true);
            const count = await storeFetchedCatalog(ctx, source, fetched, onProgress);
            state.state = "done";
            state.phase = "已上架";
            state.count = count;
            state.done = count;
            state.total = count;
            item.action = "done";
          } catch (e) {
            const message = e instanceof Error ? e.message : "同步失败。";
            state.state = "failed";
            state.error = message;
            errors.push(`${item.def.ownerRepo} 同步失败：${message}`);
            await db
              .update(schema.sources)
              .set({ syncError: message })
              .where(eq(schema.sources.id, source.id));
          }
          await writeProgress(true);
        });
        storeChain = storeTask.catch(() => {});
        await storeTask;
      })(),
    );
    await Promise.all(tasks);

    // Safety pass: incremental re-picks during each store already
    // folded duplicates; one full pass catches any group whose
    // representative changed across sources landing out of order.
    await recomputePrimary(ctx);
    await setMeta(ctx, "catalog_dedup_v1", "1");
    await applyMemorySources(ctx);
    for (const flag of attemptedFlags) await setMeta(ctx, flag, "1");
    await bumpDataVersion(ctx);
    const failed = progress.sources.filter((s) => s.state === "failed").length;
    return {
      ok: failed === 0,
      alreadyRunning: false,
      total: visible.length,
      done: progress.sources.filter((s) => s.state === "done").length,
      failed,
      listed: listedCount(),
      catalog: await catalogCount(),
      errors,
    };
  } finally {
    // Clear only our own progress (a stale-takeover run may own the
    // slot by now if this run somehow went silent for 5+ minutes).
    const current = await getMeta(ctx);
    try {
      const parsed = JSON.parse(current["bootstrap_progress"] ?? "") as {
        token?: string;
      };
      if (parsed.token === progress.token) {
        await setMeta(ctx, "bootstrap_progress", "");
      }
    } catch {
      // already cleared
    }
  }
}

// One-time offering of one default-source group (the legacy
// ensureSources / ensureBigSources / ensureQualitySources actions;
// ensureDefaultSources is the normal path now). Auto sources sync
// immediately; optional sources are only listed as rows — importing
// them is a manual 同步 in 源管理， never unprompted. The group flag
// is set once every source is present (and every auto source has
// synced), so a source the user later removes stays removed.
async function ensureSourceGroup(
  ctx: Ctx,
  flag: string,
  defs: (typeof ALL_DEFAULT_SOURCES)[number][],
): Promise<{ added: number; errors: string[] }> {
  const db = ctx.db<typeof schema>();
  const meta = await getMeta(ctx);
  const errors: string[] = [];
  let added = 0;
  if (meta[flag] === "1") return { added, errors };
  let allPresent = true;
  for (const def of defs) {
    const [existing] = await db
      .select()
      .from(schema.sources)
      .where(eq(schema.sources.url, def.url));
    if (existing) {
      // Auto source present but never synced successfully: retry.
      // Optional source present-but-empty is the listed state, done.
      if (def.auto && existing.entryCount === 0) {
        const synced = await syncSourceById(ctx, existing.id);
        if (!synced.ok) {
          allPresent = false;
          errors.push(`${def.ownerRepo} 同步失败：${synced.error ?? ""}`);
        }
      }
      continue;
    }
    const [inserted] = await db
      .insert(schema.sources)
      .values({
        name: def.name,
        url: def.url,
        ownerRepo: def.ownerRepo,
        kind: "list",
      })
      .returning();
    if (!inserted) {
      allPresent = false;
      errors.push(`${def.ownerRepo} 添加失败。`);
      continue;
    }
    added += 1;
    if (!def.auto) continue; // listed only; manual 同步 imports it
    const synced = await syncSourceById(ctx, inserted.id);
    if (!synced.ok) {
      // Keep the source row (sync error recorded on it, retry from
      // 源管理）; flag waits until the auto source has synced once.
      allPresent = false;
      errors.push(`${def.ownerRepo} 同步失败：${synced.error ?? ""}`);
    }
  }
  if (allPresent) await setMeta(ctx, flag, "1");
  return { added, errors };
}

// ---------- On-demand GitHub star lookup ----------
// The structured sources (catalog.csv / skills_index.json) carry no
// per-skill star count, and their skills live in subdirectories of
// the source repo — GitHub stars belong to a repo, not a directory.
// So for the rows actually on screen: a standalone-repo entry gets
// its own repo's stars fetched; a subdirectory entry gets its source
// repo's stars (one call per source), displayed labeled 源仓库.
// 星数优先 ranks by the displayed number either way (see
// catalog-index.ts), so the order on screen matches the numbers.

type RepoStars =
  | { status: "ok"; stars: number }
  | { status: "notfound" }
  | { status: "ratelimited" }
  | { status: "error" };

async function fetchRepoStars(owner: string, repo: string): Promise<RepoStars> {
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: GH_HEADERS,
    });
    if (res.status === 404) return { status: "notfound" };
    if (res.status === 403 || res.status === 429) return { status: "ratelimited" };
    if (!res.ok) return { status: "error" };
    const api = (await res.json()) as { stargazers_count?: number };
    return { status: "ok", stars: api.stargazers_count ?? 0 };
  } catch {
    return { status: "error" };
  }
}

function parseEntryUrl(url: string): { owner: string; repo: string; subdir: boolean } | null {
  const m = url.match(/github\.com\/([\w.-]+)\/([\w.-]+?)(\/tree\/.*)?\/?$/i);
  if (!m || !m[1] || !m[2]) return null;
  return { owner: m[1], repo: m[2], subdir: !!m[3] };
}

// ---------- Live SKILL.md check for standalone repos ----------
// The fit screen caps a standalone repo at 谨慎 because nothing has
// confirmed it is skill-shaped. Opening its detail checks the repo
// itself: HEAD requests against raw.githubusercontent.com at HEAD
// (the default branch, resolved server-side) for the root and the
// common skill locations. Raw HEADs don't consume the GitHub API
// quota the star lookups keep hitting. "missing" is only claimed
// when every candidate definitively 404s; any network/5xx failure
// with nothing found is an error and writes nothing, so the next
// detail open retries instead of recording a guess.
async function probeSkillMd(
  owner: string,
  repo: string,
  repoName: string,
): Promise<
  | { status: "found"; path: string }
  | { status: "missing" }
  | { status: "error" }
> {
  const candidates = [
    "SKILL.md",
    `skills/${repoName}/SKILL.md`,
    `.claude/skills/${repoName}/SKILL.md`,
    `${repoName}/SKILL.md`,
  ];
  const results = await Promise.all(
    candidates.map(async (path) => {
      try {
        const res = await fetch(rawUrl(owner, repo, "HEAD", path), {
          method: "HEAD",
          headers: { "User-Agent": "muse-skills-panel" },
          signal: AbortSignal.timeout(10_000),
        });
        return { path, code: res.status };
      } catch {
        return { path, code: 0 };
      }
    }),
  );
  const found = results.find((r) => r.code === 200);
  if (found) return { status: "found", path: found.path };
  if (results.every((r) => r.code === 404)) return { status: "missing" };
  return { status: "error" };
}

// ---------- Stars for locally inventoried (installed) skills ----------
// The local inventory knows folders, not provenance: most custom
// skills have no recorded source repo, so their cards showed no star
// count even though the user downloaded them from GitHub. Resolve
// each custom skill's repo in order of confidence and store the
// result on the installed row:
//   1. a recorded source_url (user-pasted link, the skill's own
//      SKILL.md, or memory / install records when GitHub same-name
//      search cannot determine the repo — labeled 来源：记忆/安装记录）,
//   2. a matching catalog entry (standalone repo, else the source
//      collection repo for a subdirectory entry),
//   3. a strict same-name GitHub search: exactly one exact-name
//      repo, or one that dominates the other exact-name repos
//      (>= 50 stars and >= 10x the runner-up — the original vs its
//      forks/copies). Anything else stays unresolved rather than
//      guessing: the detail view says so and lets the user paste
//      the source link, which then wins over every guess.
// Unauthenticated GitHub limits shape the caps: core 60/hr, search
// 10/min — so a call fetches at most 40 repos and 8 searches, and
// the rest come back as pending for a later retry.

type InstalledStarsUpdate = {
  folder: string;
  starsText: string;
  starsNum: number;
  starsRepo: string;
  starsKind: string;
  starsOrigin: string;
  starsCheckedAt: string;
};

type SourceStarsUpdate = {
  id: number;
  starsNum: number;
  starsText: string;
  starsCheckedAt: string;
};

async function searchExactNameRepo(
  folder: string,
): Promise<
  | { status: "ok"; repo: string; stars: number }
  | { status: "unresolved" }
  | { status: "ratelimited" }
  | { status: "error" }
> {
  try {
    const q = encodeURIComponent(`${folder} in:name`);
    const res = await fetch(
      `https://api.github.com/search/repositories?q=${q}&per_page=20&sort=stars&order=desc`,
      { headers: GH_HEADERS },
    );
    if (res.status === 403 || res.status === 429) return { status: "ratelimited" };
    if (!res.ok) return { status: "error" };
    const api = (await res.json()) as {
      items?: { name: string; full_name: string; stargazers_count: number }[];
    };
    const exact = (api.items ?? [])
      .filter((i) => i.name.toLowerCase() === folder.toLowerCase())
      .sort((a, b) => b.stargazers_count - a.stargazers_count);
    const top = exact[0];
    if (!top) return { status: "unresolved" };
    const second = exact[1]?.stargazers_count ?? 0;
    if (
      exact.length === 1 ||
      (top.stargazers_count >= 50 && top.stargazers_count >= 10 * Math.max(second, 1))
    ) {
      return { status: "ok", repo: top.full_name, stars: top.stargazers_count };
    }
    return { status: "unresolved" };
  } catch {
    return { status: "error" };
  }
}

async function resolveInstalledStars(
  ctx: Ctx,
  folders: string[],
): Promise<{
  updates: InstalledStarsUpdate[];
  sourceUpdates: SourceStarsUpdate[];
  pendingFolders: string[];
  rateLimited: boolean;
}> {
  const db = ctx.db<typeof schema>();
  const empty = { updates: [], sourceUpdates: [], pendingFolders: [], rateLimited: false };
  if (!folders.length) return empty;
  const rows = await db
    .select()
    .from(schema.installedSkills)
    .where(inArray(schema.installedSkills.folder, folders));
  const now = new Date();
  const staleKnown = now.getTime() - 7 * 24 * 60 * 60_000;
  const staleUnresolved = now.getTime() - 30 * 24 * 60 * 60_000;
  const todo = rows.filter((r) => {
    if (r.sourceType !== "custom") return false;
    if (!r.starsCheckedAt) return true;
    return r.starsText
      ? r.starsCheckedAt.getTime() < staleKnown
      : r.starsCheckedAt.getTime() < staleUnresolved;
  });
  if (!todo.length) return empty;

  // Catalog matches for the folders/names in play (same matching the
  // client merge uses: repo name == folder/name, or URL == source).
  const nameKeys = [
    ...new Set(todo.flatMap((r) => [r.folder.toLowerCase(), r.name.toLowerCase()])),
  ];
  const urlKeys = [
    ...new Set(
      todo
        .map((r) => r.sourceUrl.toLowerCase().replace(/\/$/, ""))
        .filter((u) => u.length > 0),
    ),
  ];
  const [catalogMatches, sourceRows] = await Promise.all([
    db
      .select()
      .from(schema.catalogEntries)
      .where(
        or(
          inArray(sql`lower(${schema.catalogEntries.repoName})`, nameKeys),
          ...(urlKeys.length
            ? [inArray(sql`lower(rtrim(${schema.catalogEntries.url}, '/'))`, urlKeys)]
            : []),
        ),
      ),
    db.select().from(schema.sources),
  ]);
  const sourcesById = new Map(sourceRows.map((s) => [s.id, s]));

  type Job =
    | { type: "copy"; stars: number; repo: string; kind: string; origin: string }
    | {
        type: "fetch";
        owner: string;
        repo: string;
        kind: string;
        origin: string;
        sourceId?: number;
      }
    | { type: "search" };
  const jobs = new Map<string, Job>();
  for (const row of todo) {
    const folderKey = row.folder.toLowerCase();
    const nameKey = row.name.toLowerCase();
    const sourceKey = row.sourceUrl.toLowerCase().replace(/\/$/, "");
    const matches = catalogMatches.filter(
      (c) =>
        c.repoName.toLowerCase() === folderKey ||
        c.repoName.toLowerCase() === nameKey ||
        (sourceKey && c.url.toLowerCase().replace(/\/$/, "") === sourceKey),
    );
    const standalone = matches.filter((c) => !c.url.includes("/tree/"));
    const subdir = matches.filter((c) => c.url.includes("/tree/"));

    // Refresh of an already-resolved repo keeps its kind/origin,
    // unless the recorded source is now known to come from memory /
    // install records for that same repo — then the label follows.
    if (row.starsText && row.starsRepo) {
      const p = parseGithubUrl(row.starsRepo);
      if (p) {
        const src = row.sourceUrl ? parseGithubUrl(row.sourceUrl) : null;
        const sameAsSource =
          src &&
          `${src.owner}/${src.repo}`.toLowerCase() ===
            `${p.owner}/${p.repo}`.toLowerCase();
        jobs.set(row.folder, {
          type: "fetch",
          owner: p.owner,
          repo: p.repo,
          kind: row.starsKind || "own",
          origin:
            sameAsSource && row.sourceOrigin === "memory"
              ? "memory"
              : row.starsOrigin || "search",
        });
        continue;
      }
    }
    const fromSource = row.sourceUrl ? parseEntryUrl(row.sourceUrl) : null;
    if (fromSource) {
      jobs.set(row.folder, {
        type: "fetch",
        owner: fromSource.owner,
        repo: fromSource.repo,
        // A subdirectory link, or a repo whose name is not the
        // skill's folder (collection repo like renky1025/agent-skills
        // holding black-humor-writing, or a renamed repo): the stars
        // are the source repo's, labeled 源仓库 — never the skill's
        // own in sorting.
        kind:
          fromSource.subdir ||
          fromSource.repo.toLowerCase() !== row.folder.toLowerCase()
            ? "source"
            : "own",
        origin: row.sourceOrigin === "memory" ? "memory" : "source_url",
      });
      continue;
    }
    const withStars = standalone
      .filter((c) => c.starsText)
      .sort((a, b) => b.starsNum - a.starsNum)[0];
    if (withStars) {
      jobs.set(row.folder, {
        type: "copy",
        stars: withStars.starsNum,
        repo: withStars.fullName,
        kind: "own",
        origin: "catalog",
      });
      continue;
    }
    const unchecked = standalone.find((c) => !c.starsCheckedAt);
    const uncheckedRepo = unchecked ? parseEntryUrl(unchecked.url) : null;
    if (unchecked && uncheckedRepo) {
      jobs.set(row.folder, {
        type: "fetch",
        owner: uncheckedRepo.owner,
        repo: uncheckedRepo.repo,
        kind: "own",
        origin: "catalog",
      });
      continue;
    }
    const sub = subdir[0];
    const subSource = sub ? sourcesById.get(sub.sourceId) : undefined;
    // A subdirectory entry in a different repo than the list source:
    // the parent repo is the skill's source repo, not the list's.
    const subParent = sub ? parseEntryUrl(sub.url) : null;
    if (
      sub &&
      subParent &&
      subSource &&
      `${subParent.owner}/${subParent.repo}`.toLowerCase() !==
        subSource.ownerRepo.toLowerCase()
    ) {
      if (sub.starsText && sub.starsCheckedAt && sub.starsCheckedAt.getTime() >= staleKnown) {
        jobs.set(row.folder, {
          type: "copy",
          stars: sub.starsNum,
          repo: `${subParent.owner}/${subParent.repo}`,
          kind: "source",
          origin: "catalog",
        });
      } else {
        jobs.set(row.folder, {
          type: "fetch",
          owner: subParent.owner,
          repo: subParent.repo,
          kind: "source",
          origin: "catalog",
        });
      }
      continue;
    }
    if (sub && subSource) {
      if (subSource.starsCheckedAt && subSource.starsCheckedAt.getTime() >= staleKnown) {
        jobs.set(row.folder, {
          type: "copy",
          stars: subSource.starsNum,
          repo: subSource.ownerRepo,
          kind: "source",
          origin: "catalog",
        });
      } else {
        const p = parseGithubUrl(subSource.url);
        if (p) {
          jobs.set(row.folder, {
            type: "fetch",
            owner: p.owner,
            repo: p.repo,
            kind: "source",
            origin: "catalog",
            sourceId: subSource.id,
          });
          continue;
        }
        jobs.set(row.folder, { type: "search" });
      }
      continue;
    }
    jobs.set(row.folder, { type: "search" });
  }

  const updates: InstalledStarsUpdate[] = [];
  const sourceUpdates: SourceStarsUpdate[] = [];
  const pendingFolders: string[] = [];
  let rateLimited = false;

  const apply = async (
    folder: string,
    stars: number | null,
    repo: string,
    kind: string,
    origin: string,
  ) => {
    const starsText = stars === null ? "" : formatStars(stars);
    await db
      .update(schema.installedSkills)
      .set({
        starsNum: stars ?? 0,
        starsText,
        starsRepo: repo,
        starsKind: kind,
        starsOrigin: origin,
        starsCheckedAt: now,
      })
      .where(eq(schema.installedSkills.folder, folder));
    updates.push({
      folder,
      starsText,
      starsNum: stars ?? 0,
      starsRepo: repo,
      starsKind: kind,
      starsOrigin: origin,
      starsCheckedAt: now.toISOString(),
    });
  };

  // Copies need no GitHub call.
  for (const [folder, job] of jobs) {
    if (job.type === "copy") await apply(folder, job.stars, job.repo, job.kind, job.origin);
  }

  // Repo fetches, deduped by repo, capped, a few at a time; a
  // rate-limit response leaves the rest unchecked (pending).
  const fetchJobs = new Map<
    string,
    { owner: string; repo: string; folders: { folder: string; kind: string; origin: string; sourceId?: number }[] }
  >();
  for (const [folder, job] of jobs) {
    if (job.type !== "fetch") continue;
    const key = `${job.owner}/${job.repo}`.toLowerCase();
    const entry = fetchJobs.get(key) ?? { owner: job.owner, repo: job.repo, folders: [] };
    entry.folders.push({ folder, kind: job.kind, origin: job.origin, sourceId: job.sourceId });
    fetchJobs.set(key, entry);
  }
  const fetchList = [...fetchJobs.values()];
  const fetchNow = fetchList.slice(0, 40);
  for (const job of fetchList.slice(40)) {
    for (const f of job.folders) pendingFolders.push(f.folder);
  }
  let nextFetch = 0;
  const fetchWorkers = Array.from({ length: Math.min(5, fetchNow.length) }, async () => {
    while (nextFetch < fetchNow.length) {
      const job = fetchNow[nextFetch++];
      if (!job) break;
      if (rateLimited) {
        for (const f of job.folders) pendingFolders.push(f.folder);
        continue;
      }
      const result = await fetchRepoStars(job.owner, job.repo);
      if (result.status === "ratelimited") {
        rateLimited = true;
        for (const f of job.folders) pendingFolders.push(f.folder);
        continue;
      }
      if (result.status === "error") continue; // stays unchecked; next view retries
      for (const f of job.folders) {
        if (result.status === "ok") {
          await apply(f.folder, result.stars, `${job.owner}/${job.repo}`, f.kind, f.origin);
          if (f.sourceId !== undefined) {
            await db
              .update(schema.sources)
              .set({ starsNum: result.stars, starsCheckedAt: now })
              .where(eq(schema.sources.id, f.sourceId));
            sourceUpdates.push({
              id: f.sourceId,
              starsNum: result.stars,
              starsText: formatStars(result.stars),
              starsCheckedAt: now.toISOString(),
            });
          }
        } else {
          // Repo gone/renamed: keep the repo name so the detail view
          // can say which link went dead, clear the count.
          await apply(f.folder, null, `${job.owner}/${job.repo}`, f.kind, f.origin);
        }
      }
    }
  });
  await Promise.all(fetchWorkers);

  // Same-name searches: the tightest quota (10/min), so at most 8
  // per call, sequential; the rest wait for the client's retry.
  const searchFolders = [...jobs.entries()]
    .filter(([, job]) => job.type === "search")
    .map(([folder]) => folder);
  for (const folder of searchFolders.slice(8)) pendingFolders.push(folder);
  for (const folder of searchFolders.slice(0, 8)) {
    if (rateLimited) {
      pendingFolders.push(folder);
      continue;
    }
    const result = await searchExactNameRepo(folder);
    if (result.status === "ratelimited") {
      rateLimited = true;
      pendingFolders.push(folder);
    } else if (result.status === "ok") {
      await apply(folder, result.stars, result.repo, "own", "search");
    } else if (result.status === "unresolved") {
      await apply(folder, null, "", "", "unresolved");
    }
    // "error" leaves the row unchecked for a later view.
  }

  return { updates, sourceUpdates, pendingFolders, rateLimited };
}

// One-time fill of the MEMORY_SOURCES provenance into installed
// rows whose source_url is still empty, then star resolution for the
// filled rows. The meta flag makes it one-time: a source the user
// later clears or replaces in the panel is never re-filled. Rows the
// user (or an earlier scan) already filled are untouched.
async function applyMemorySources(ctx: Ctx): Promise<{
  filled: number;
  resolved: number;
  pending: number;
  rateLimited: boolean;
}> {
  const db = ctx.db<typeof schema>();
  const meta = await getMeta(ctx);
  if (meta["memory_sources_seeded"] === "1") {
    return { filled: 0, resolved: 0, pending: 0, rateLimited: false };
  }
  const rows = await db
    .select()
    .from(schema.installedSkills)
    .where(eq(schema.installedSkills.sourceType, "custom"));
  if (!rows.length) {
    // Inventory not seeded yet; leave the flag unset so a later run
    // (post-submit retry, daily refresh) can still fill.
    return { filled: 0, resolved: 0, pending: 0, rateLimited: false };
  }
  const filledFolders: string[] = [];
  for (const row of rows) {
    if (row.sourceUrl) continue;
    const repo = MEMORY_SOURCES[row.folder] ?? MEMORY_SOURCES[row.folder.toLowerCase()];
    if (!repo) continue;
    await db
      .update(schema.installedSkills)
      .set({
        sourceUrl: `https://github.com/${repo}`,
        sourceOrigin: "memory",
        // Clear any earlier guess/unresolved mark so the next lookup
        // resolves stars from this recorded source.
        starsNum: 0,
        starsText: "",
        starsRepo: "",
        starsKind: "",
        starsOrigin: "",
        starsCheckedAt: null,
      })
      .where(eq(schema.installedSkills.folder, row.folder));
    filledFolders.push(row.folder);
  }
  if (filledFolders.length) await recomputeClaims(ctx);
  await setMeta(ctx, "memory_sources_seeded", "1");
  // Trigger star resolution now (bounded per call; a second round
  // drains the remainder unless GitHub rate-limits, in which case
  // the unchecked rows resolve on view / daily refresh).
  let resolved = 0;
  let pending = filledFolders;
  let rateLimited = false;
  for (let round = 0; round < 2 && pending.length; round++) {
    const result = await resolveInstalledStars(ctx, pending);
    resolved += result.updates.length;
    pending = result.pendingFolders;
    rateLimited = result.rateLimited;
    if (rateLimited) break;
  }
  return { filled: filledFolders.length, resolved, pending: pending.length, rateLimited };
}

async function spawnInventory(ctx: Ctx): Promise<boolean> {
  const token = crypto.randomUUID();
  await setMeta(ctx, "inventory_token", token);
  await setMeta(ctx, "inventory_status", "running");
  await setMeta(ctx, "inventory_requested_at", new Date().toISOString());
  const result = await ctx.agent.spawnTask(
    [
      "任务：只读重新盘点用户已安装的 Muse skills，并把结果存回 Skills管理面板（artifact slug: skillsguan-li-mian-ban）。",
      "步骤：",
      "1. 运行 `python3 ~/workspace/custom-skills/muse-skill-manager/scripts/inventory.py --json /tmp/skill-panel-inventory.json`（只读扫描 /opt/muse/skills 与 ~/workspace/custom-skills，不要修改、移动或删除任何技能文件）。",
      "2. 读取生成的 JSON，把 skills 数组逐条映射为 saveInventory 的 skills 参数：name、folder、source_type、category、intro（截断到 400 字）、intro_zh（截断到 400 字）、source_url、source_origin、health、health_reasons、skill_md_bytes、has_scripts、has_references、has_templates、mentions_key_or_payment、call_example；同时传 overlap_candidates（summary.overlap_candidates）、extras（summary.extras）、generated_at（summary.generated_at）。source_url 为空的自定义 skill，再读它自己的 SKILL.md：若里面有 github.com/<owner>/<repo> 链接且 repo 名与 folder 相同（或链接是 .../tree/<分支>/.../<folder> 形式的子目录链接），把该链接填为 source_url、source_origin 填 \"inventory\"（面板靠它显示 GitHub 星数）；对不上的链接不要填，宁缺毋滥。",
      "3. 上一步仍没找到来源的自定义 skill，再从记忆和安装记录里查来源（这类 skill 常在合集仓库的子目录里或改过名，GitHub 同名搜索认不准）：用 muse.memory_search 以 folder 名（和 skill 名）检索，必要时读 ~/MEMORY.md 与 ~/memory/scenes/ 下的相关文件。只有当记忆/安装记录里明确写了这个 skill 的来源仓库（github.com/<owner>/<repo> 链接，或安装记录点名的 owner/repo）时才填：source_url 填 https://github.com/<owner>/<repo>（在合集子目录里的就填合集仓库根链接），source_origin 填 \"memory\"，面板会标明「来源：记忆/安装记录」且用户可改。记忆里没写、写法含糊或有多个候选对不准的，一律留空，不要按名字相似猜仓库。面板里已经存下的来源链接服务端会自动保留，不必重复查。",
      `4. 用 artifact.invoke_action 调用 slug=skillsguan-li-mian-ban 的 saveInventory action 保存，参数里必须带 token: "${token}"（一次性校验令牌，不要外传）。不要编造使用频率或链接，查不到的字段留空。`,
      "完成后简短汇报盘点总数即可。",
    ].join("\n"),
    { expectsAction: "saveInventory", dedupeKey: "skills-panel-inventory" },
  );
  if (!result.ok) {
    await setMeta(ctx, "inventory_status", "failed");
    return false;
  }
  return true;
}

// ---------- Chinese description translation ----------
// The structured sources publish English descriptions. Translate them
// once, store the Chinese next to the original, and display Chinese
// first (the original stays visible in the detail view). Visible rows
// translate on demand; a bounded backlog drain works through the rest.

const translationSchema = z.object({
  items: z.array(
    z.object({ i: z.number().int(), zh: z.string().max(800) }),
  ),
});

async function translateChunk(
  ctx: Ctx,
  texts: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!texts.length) return out;
  const result = await ctx.inference.complete(
    [
      `把下面 ${texts.length} 条 skill 简介逐条译成简洁的中文，一条对应一条，顺序和编号不要变。`,
      "要求：只翻译不增删信息；专有名词、产品名、平台名和 API、ERP、POS、SEO 这类技术缩写保留原文；译文一句话说清这个 skill 是干什么的，不要加「这个技能」之类的废话。",
      JSON.stringify(texts.map((text, i) => ({ i, text }))),
    ].join("\n"),
    { schema: translationSchema, timeout_secs: 180 },
  );
  for (const item of result.items) {
    const original = texts[item.i];
    const zh = item.zh.trim().slice(0, 400);
    if (original && zh && !needsZh(zh)) out.set(original, zh);
  }
  return out;
}

async function translateTexts(
  ctx: Ctx,
  texts: string[],
): Promise<Map<string, string>> {
  const chunks: string[][] = [];
  for (let i = 0; i < texts.length; i += 50) chunks.push(texts.slice(i, i + 50));
  const merged = new Map<string, string>();
  let next = 0;
  const workers = Array.from({ length: Math.min(8, chunks.length) }, async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++];
      if (!chunk) break;
      try {
        const translated = await translateChunk(ctx, chunk);
        for (const [k, v] of translated) merged.set(k, v);
      } catch {
        // One failed chunk leaves its texts pending for a later retry.
      }
    }
  });
  await Promise.all(workers);
  return merged;
}

async function applyTranslations(ctx: Ctx, translated: Map<string, string>) {
  const db = ctx.db<typeof schema>();
  // One batch instead of three awaited updates per text (a 400-text
  // round was 1200 sequential writes); the description index keeps
  // each catalog update from scanning the whole table.
  const statements: BatchItem<"sqlite">[] = [];
  for (const [original, zh] of translated) {
    statements.push(
      db
        .update(schema.catalogEntries)
        .set({
          descriptionZh: zh,
          searchText: sql`${schema.catalogEntries.searchText} || ' ' || ${zh.toLowerCase()}`,
        })
        .where(
          and(
            eq(schema.catalogEntries.description, original),
            eq(schema.catalogEntries.descriptionZh, ""),
          ),
        ),
      db
        .update(schema.installedSkills)
        .set({ introZh: zh })
        .where(
          and(eq(schema.installedSkills.intro, original), eq(schema.installedSkills.introZh, "")),
        ),
      db
        .update(schema.installedSkills)
        .set({ introZh: zh })
        .where(eq(schema.installedSkills.introZh, original)),
    );
  }
  for (let i = 0; i < statements.length; i += 200) {
    const chunk = statements.slice(i, i + 200);
    const [first, ...rest] = chunk;
    if (first) await db.batch([first, ...rest]);
  }
}

type TranslationState = {
  total: number;
  done: number;
  pendingTexts: string[];
};

async function translationState(ctx: Ctx): Promise<TranslationState> {
  const db = ctx.db<typeof schema>();
  // Indexed counts over desc_needs_zh instead of scanning every
  // description; pending texts are capped at one drain round (400
  // distinct), the next round re-queries.
  const [countRows, pendingRows, installedRows] = await Promise.all([
    db.all(
      sql`SELECT
            coalesce(SUM(desc_needs_zh), 0) AS total,
            coalesce(SUM(CASE WHEN desc_needs_zh = 1 AND description_zh <> '' THEN 1 ELSE 0 END), 0) AS done
          FROM catalog_entries WHERE is_primary = 1`,
    ) as Promise<{ total: number; done: number }[]>,
    // Highest-starred first: the backlog eats the head of the
    // catalog users actually browse before the long tail.
    db.all(
      sql`SELECT description FROM catalog_entries
          WHERE is_primary = 1 AND desc_needs_zh = 1 AND description_zh = ''
          GROUP BY description ORDER BY MAX(stars_num) DESC LIMIT 400`,
    ) as Promise<{ description: string }[]>,
    db
      .select({ intro: schema.installedSkills.intro, introZh: schema.installedSkills.introZh })
      .from(schema.installedSkills),
  ]);
  let total = countRows[0]?.total ?? 0;
  const done = countRows[0]?.done ?? 0;
  const pending = new Set(pendingRows.map((r) => r.description));
  for (const row of installedRows) {
    const source = needsZh(row.introZh) ? row.introZh : row.introZh ? "" : row.intro;
    if (!source || !needsZh(source)) continue;
    total += 1;
    pending.add(source);
  }
  return { total, done, pendingTexts: [...pending] };
}

// Counts-only variant for getPanel: the shell only displays
// total/done/pending, so opening the panel must not pay for the
// pending-texts GROUP BY over the whole catalog.
async function translationCounts(
  ctx: Ctx,
): Promise<{ total: number; done: number }> {
  const db = ctx.db<typeof schema>();
  const [countRows, installedRows] = await Promise.all([
    db.all(
      sql`SELECT
            coalesce(SUM(desc_needs_zh), 0) AS total,
            coalesce(SUM(CASE WHEN desc_needs_zh = 1 AND description_zh <> '' THEN 1 ELSE 0 END), 0) AS done
          FROM catalog_entries WHERE is_primary = 1`,
    ) as Promise<{ total: number; done: number }[]>,
    db
      .select({ intro: schema.installedSkills.intro, introZh: schema.installedSkills.introZh })
      .from(schema.installedSkills),
  ]);
  let total = countRows[0]?.total ?? 0;
  for (const row of installedRows) {
    const source = needsZh(row.introZh) ? row.introZh : row.introZh ? "" : row.intro;
    if (source && needsZh(source)) total += 1;
  }
  return { total, done: countRows[0]?.done ?? 0 };
}

async function drainTranslationBacklog(
  ctx: Ctx,
  rounds: number,
): Promise<{
  translated: number;
  pending: number;
  busy: boolean;
  translations: { original: string; zh: string }[];
}> {
  const meta = await getMeta(ctx);
  const startedAt = Number(meta["translation_started_at"] ?? 0);
  if (meta["translation_status"] === "running" && Date.now() - startedAt < 12 * 60_000) {
    const state = await translationState(ctx);
    return { translated: 0, pending: state.total - state.done, busy: true, translations: [] };
  }
  await setMeta(ctx, "translation_status", "running");
  await setMeta(ctx, "translation_started_at", String(Date.now()));
  const all = new Map<string, string>();
  try {
    for (let round = 0; round < rounds; round++) {
      const state = await translationState(ctx);
      const batch = state.pendingTexts.slice(0, 400);
      if (!batch.length) break;
      const result = await translateTexts(ctx, batch);
      if (!result.size) break;
      await applyTranslations(ctx, result);
      for (const [k, v] of result) all.set(k, v);
    }
  } finally {
    await setMeta(ctx, "translation_status", "idle");
  }
  const state = await translationState(ctx);
  // No invalidateQueries: the caller patches its cached panel with the
  // returned translations instead of refetching the whole catalog.
  // (refreshAll invalidates once after its own drain.)
  return {
    translated: all.size,
    pending: state.total - state.done,
    busy: false,
    translations: [...all].map(([original, zh]) => ({ original, zh })),
  };
}

// ---------- Actions ----------

async function dbStaleCatalogStars(ctx: Ctx) {
  const staleBefore = new Date(Date.now() - 7 * 24 * 60 * 60_000);
  return ctx
    .db<typeof schema>()
    .select({ id: schema.catalogEntries.id, url: schema.catalogEntries.url })
    .from(schema.catalogEntries)
    .where(
      and(
        eq(schema.catalogEntries.isPrimary, 1),
        ne(schema.catalogEntries.starsText, ""),
        sql`${schema.catalogEntries.starsCheckedAt} IS NOT NULL AND ${schema.catalogEntries.starsCheckedAt} < ${staleBefore.getTime()}`,
        sql`instr(${schema.catalogEntries.url}, '/tree/') = 0`,
      ),
    )
    .orderBy(asc(schema.catalogEntries.starsCheckedAt))
    .limit(40);
}

const sourceSchema = z.object({
  id: z.number(),
  name: z.string(),
  url: z.string(),
  ownerRepo: z.string(),
  kind: z.string(),
  // True for the three default sources that import on first entry;
  // other default sources are listed-only until manually synced.
  autoImport: z.boolean(),
  entryCount: z.number(),
  starsNum: z.number(),
  starsText: z.string(),
  starsCheckedAt: z.string().nullable(),
  lastSyncedAt: z.string().nullable(),
  syncError: z.string().nullable(),
});

const installedSchema = z.object({
  id: z.number(),
  name: z.string(),
  folder: z.string(),
  sourceType: z.string(),
  category: z.string(),
  intro: z.string(),
  introZh: z.string(),
  sourceUrl: z.string(),
  sourceOrigin: z.string(),
  health: z.string(),
  healthReasons: z.array(z.string()),
  skillMdBytes: z.number(),
  hasScripts: z.boolean(),
  hasReferences: z.boolean(),
  hasTemplates: z.boolean(),
  mentionsKey: z.boolean(),
  callExample: z.string(),
  starsText: z.string(),
  starsNum: z.number(),
  starsRepo: z.string(),
  starsKind: z.string(),
  starsOrigin: z.string(),
  starsCheckedAt: z.string().nullable(),
});

const catalogSchema = z.object({
  id: z.number(),
  sourceId: z.number(),
  fullName: z.string(),
  repoName: z.string(),
  url: z.string(),
  starsText: z.string(),
  starsNum: z.number(),
  starsCheckedAt: z.string().nullable(),
  description: z.string(),
  descriptionZh: z.string(),
  category: z.string(),
  safety: z.string(),
  safetyUrl: z.string(),
  skillMdPath: z.string(),
  skillMdCheckedAt: z.string().nullable(),
});

const fitCountsSchema = z.object({
  fit: z.number(),
  caution: z.number(),
  unfit: z.number(),
});

const tabAggregateSchema = z.object({
  count: z.number(),
  categories: z.array(
    z.object({ category: z.string(), label: z.string(), count: z.number() }),
  ),
  fit: fitCountsSchema,
});

// Panel shell: sources, pre-aggregated counts (stats + per-tab
// category/fit counts) and meta. Deliberately no catalog rows — the
// list itself pages through queryItems, so opening the panel costs
// the same whether the catalog holds 8k or 267k entries.
const panelResponse = z.object({
  sources: z.array(sourceSchema),
  installedFolders: z.array(z.string()),
  stats: z.object({
    installed: z.number(),
    custom: z.number(),
    system: z.number(),
    catalog: z.number(),
    duplicatesMerged: z.number(),
    uninstalled: z.number(),
    want: z.number(),
    fitUninstalled: fitCountsSchema,
  }),
  tabs: z.object({
    all: tabAggregateSchema,
    installed: tabAggregateSchema,
    uninstalled: tabAggregateSchema,
    want: tabAggregateSchema,
  }),
  meta: z.object({
    lastInventoryAt: z.string().nullable(),
    inventoryStatus: z.string(),
    overlap: z.array(
      z.object({ topic: z.string(), skills: z.array(z.string()) }),
    ),
    extras: z.object({
      cronJobs: z.array(z.string()),
      globalRuleFiles: z.array(z.string()),
    }),
    translation: z.object({
      total: z.number(),
      done: z.number(),
      pending: z.number(),
      status: z.string(),
    }),
    // Live catalog-sync progress (large sources import chunk by
    // chunk); null when no sync is running.
    syncProgress: z
      .object({
        ownerRepo: z.string(),
        phase: z.string(),
        done: z.number(),
        total: z.number(),
        startedAt: z.string(),
      })
      .nullable(),
    // Background default-source bootstrap: per-source state while
    // the three auto-import default sources fetch in parallel and
    // land one by one (the other default sources are only listed
    // for manual 同步）. Null when not running.
    bootstrap: z
      .object({
        startedAt: z.string(),
        total: z.number(),
        done: z.number(),
        failed: z.number(),
        sources: z.array(
          z.object({
            ownerRepo: z.string(),
            state: z.enum(["waiting", "fetching", "storing", "done", "failed"]),
            phase: z.string(),
            done: z.number(),
            total: z.number(),
            count: z.number(),
            error: z.string(),
          }),
        ),
      })
      .nullable(),
    // True when default sources still need their first import (or
    // the installed seed / memory-source fill never landed) and no
    // bootstrap is running yet — the panel fires
    // ensureDefaultSources once on open so a fresh panel starts
    // importing immediately instead of waiting on post-submit.
    bootstrapNeeded: z.boolean(),
    // Default sources not currently in the panel (removed, or not
    // yet added): drives the owner's 恢复缺失的默认源 button.
    missingDefaultSources: z.array(z.string()),
  }),
});

const itemSchema = z.object({
  key: z.string(),
  name: z.string(),
  fullName: z.string(),
  url: z.string(),
  category: z.string(),
  catLabel: z.string(),
  description: z.string(),
  installed: installedSchema.nullable(),
  catalog: catalogSchema.nullable(),
  mark: z
    .object({
      key: z.string(),
      starred: z.boolean(),
      wantInstall: z.boolean(),
      note: z.string(),
    })
    .nullable(),
  sourceStars: z.number(),
  fit: z.enum(["fit", "caution", "unfit"]),
  fitReasons: z.array(z.string()),
  alsoIn: z.array(z.string()),
});

export const Actions = {
  getPanel: defineAction({
    description: "Returns the panel shell: sources, pre-aggregated stats and per-tab category/fit counts, and panel meta. Catalog rows themselves page through queryItems.",
    request: z.object({}),
    response: panelResponse,
    async handler(ctx): Promise<z.infer<typeof panelResponse>> {
      // Read-only fast path, one meta load shared by every step.
      // While a source sync is importing, serve the cached aggregates
      // (live totals overlay below) instead of recomputing/writing
      // them against the chunk inserts — opening the panel mid-import
      // used to hang until it errored.
      const meta = await getMeta(ctx);
      await ensureCatalogIndex(ctx, meta);
      const syncProgress = await readSyncProgress(ctx, meta);
      const bootstrapProgress = await readBootstrapProgress(ctx, meta);
      const importing = !!syncProgress || !!bootstrapProgress;
      const db = ctx.db<typeof schema>();
      const [sourceRows, installedRows, aggregates, translation] =
        await Promise.all([
          db.select().from(schema.sources).orderBy(asc(schema.sources.id)),
          db
            .select({ folder: schema.installedSkills.folder })
            .from(schema.installedSkills),
          getAggregates(ctx, { serveStale: importing, meta }),
          translationCounts(ctx),
        ]);
      let overlap: { topic: string; skills: string[] }[] = [];
      try {
        const parsed = JSON.parse(meta["overlap"] ?? "[]") as unknown;
        if (Array.isArray(parsed)) {
          overlap = parsed
            .filter(
              (o): o is { topic: string; skills: string[] } =>
                !!o && typeof o === "object" && "topic" in o && "skills" in o,
            )
            .map((o) => ({
              topic: String(o.topic),
              skills: Array.isArray(o.skills) ? o.skills.map(String) : [],
            }));
        }
      } catch {
        overlap = [];
      }
      let extras = { cronJobs: [] as string[], globalRuleFiles: [] as string[] };
      try {
        const parsed = JSON.parse(meta["extras"] ?? "{}") as {
          cron_jobs?: unknown;
          global_rule_files?: unknown;
        };
        extras = {
          cronJobs: Array.isArray(parsed.cron_jobs) ? parsed.cron_jobs.map(String) : [],
          globalRuleFiles: Array.isArray(parsed.global_rule_files)
            ? parsed.global_rule_files.map(String)
            : [],
        };
      } catch {
        // keep empty extras
      }
      // While a source imports chunk by chunk, the pre-aggregated
      // counts lag until it finishes. Overlay live counts so the
      // catalog/tab numbers visibly grow as rows land (category/fit
      // breakdowns catch up at completion). Two indexed COUNTs, only
      // during a sync.
      let stats = aggregates.stats;
      let tabs = aggregates.tabs;
      if (importing) {
        const liveRows = (await db.all(
          sql`SELECT coalesce(SUM(is_primary), 0) AS catalog,
                     coalesce(SUM(is_primary = 1 AND installed_id IS NOT NULL), 0) AS claimed,
                     COUNT(*) - coalesce(SUM(is_primary), 0) AS duplicates
              FROM catalog_entries`,
        )) as { catalog: number; claimed: number; duplicates: number }[];
        const liveCatalog = liveRows[0]?.catalog ?? stats.catalog;
        const claimed = liveRows[0]?.claimed ?? 0;
        const unclaimedInstalled = Math.max(0, stats.installed - claimed);
        stats = {
          ...stats,
          catalog: liveCatalog,
          duplicatesMerged: liveRows[0]?.duplicates ?? stats.duplicatesMerged,
          uninstalled: Math.max(0, liveCatalog - claimed),
        };
        tabs = {
          ...tabs,
          all: { ...tabs.all, count: liveCatalog + unclaimedInstalled },
          uninstalled: { ...tabs.uninstalled, count: stats.uninstalled },
        };
      }
      const bootstrapByRepo = new Map(
        (bootstrapProgress?.sources ?? []).map((s) => [s.ownerRepo, s]),
      );
      const sourceByUrl = new Map(sourceRows.map((s) => [s.url, s]));
      // Mirror of the bootstrap plan's need-work check, read-only:
      // any default-source group not yet offered (the bootstrap
      // imports its auto sources, lists its optional ones, and
      // records the flag — even when everything is already in
      // place, so a later removal is never mistaken for pending),
      // an unseeded installed list, or the memory-source fill
      // pending. An optional source sitting listed-but-not-imported
      // does NOT retrigger this once its group flag is set.
      const bootstrapNeeded =
        !bootstrapProgress &&
        (installedRows.length === 0 ||
          meta["memory_sources_seeded"] !== "1" ||
          DEFAULT_SOURCE_GROUPS.some((group) => meta[group.flag] !== "1"));
      return {
        sources: sourceRows.map((s) => ({
          id: s.id,
          name: s.name,
          url: s.url,
          ownerRepo: s.ownerRepo,
          kind: s.kind,
          autoImport: AUTO_DEFAULT_URLS.has(s.url),
          // The importing source shows rows landed so far.
          entryCount:
            syncProgress && syncProgress.ownerRepo === s.ownerRepo
              ? syncProgress.done
              : bootstrapByRepo.get(s.ownerRepo)?.state === "storing"
                ? (bootstrapByRepo.get(s.ownerRepo)?.done ?? s.entryCount)
                : bootstrapByRepo.get(s.ownerRepo)?.state === "done"
                  ? (bootstrapByRepo.get(s.ownerRepo)?.count ?? s.entryCount)
                  : s.entryCount,
          starsNum: s.starsNum,
          starsText: s.starsCheckedAt ? formatStars(s.starsNum) : "",
          starsCheckedAt: s.starsCheckedAt ? s.starsCheckedAt.toISOString() : null,
          lastSyncedAt: s.lastSyncedAt ? s.lastSyncedAt.toISOString() : null,
          syncError: s.syncError,
        })),
        installedFolders: installedRows.map((r) => r.folder),
        stats,
        tabs,
        meta: {
          lastInventoryAt: meta["last_inventory_at"] ?? null,
          inventoryStatus: meta["inventory_status"] ?? "idle",
          overlap,
          extras,
          translation: {
            total: translation.total,
            done: translation.done,
            pending: translation.total - translation.done,
            status: meta["translation_status"] ?? "idle",
          },
          syncProgress,
          bootstrap: bootstrapProgress
            ? {
                startedAt: bootstrapProgress.startedAt,
                total: bootstrapProgress.sources.length,
                done: bootstrapProgress.sources.filter((s) => s.state === "done")
                  .length,
                failed: bootstrapProgress.sources.filter(
                  (s) => s.state === "failed",
                ).length,
                sources: bootstrapProgress.sources,
              }
            : null,
          bootstrapNeeded,
          missingDefaultSources: ALL_DEFAULT_SOURCES.filter(
            (def) => !sourceByUrl.has(def.url),
          ).map((def) => def.ownerRepo),
        },
      };
    },
  }),

  queryItems: defineAction({
    description: "One page of the unified skill list with server-side search, tab/category/source/fit filtering and star/name sorting; returns the page plus the filtered total.",
    request: z.object({
      tab: z.enum(["all", "installed", "uninstalled", "want"]).default("all"),
      q: z.string().max(200).default(""),
      category: z.string().max(100).default(""),
      source: z.string().max(50).default(""),
      fit: z.enum(["", "fit", "caution", "unfit"]).default(""),
      sort: z.enum(["stars", "name"]).default("stars"),
      offset: z.number().int().min(0).max(1_000_000).default(0),
      limit: z.number().int().min(1).max(1200).default(60),
    }),
    response: z.object({
      total: z.number(),
      items: z.array(itemSchema),
    }),
    async handler(ctx, args) {
      await ensureCatalogIndex(ctx);
      return queryItems(ctx, args);
    },
  }),

  getFilterCounts: defineAction({
    description: "Faceted counts for the category/source/fit filter sheets: each option's count reflects the current tab, search and other active filters (not its own dimension), and zero-count options are omitted.",
    request: z.object({
      tab: z.enum(["all", "installed", "uninstalled", "want"]).default("all"),
      q: z.string().max(200).default(""),
      category: z.string().max(100).default(""),
      source: z.string().max(50).default(""),
      fit: z.enum(["", "fit", "caution", "unfit"]).default(""),
    }),
    response: z.object({
      categories: z.array(
        z.object({ category: z.string(), label: z.string(), count: z.number() }),
      ),
      categoryTotal: z.number(),
      fit: fitCountsSchema,
      fitTotal: z.number(),
      sources: z.object({
        total: z.number(),
        custom: z.number(),
        system: z.number(),
        byId: z.array(z.object({ sourceId: z.number(), count: z.number() })),
      }),
    }),
    async handler(ctx, args) {
      await ensureCatalogIndex(ctx);
      return filterCounts(ctx, args);
    },
  }),

  suggestItems: defineAction({
    description: "Search-box suggestions matching skill name, full name or category label, name-prefix first then by stars.",
    request: z.object({ q: z.string().max(200) }),
    response: z.object({
      suggestions: z.array(
        z.object({
          key: z.string(),
          name: z.string(),
          installed: z.boolean(),
          catLabel: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await ensureCatalogIndex(ctx);
      return { suggestions: await suggestItems(ctx, args.q) };
    },
  }),

  ensureServerIndex: defineAction({
    description: "One-time backfill of the server query index (fit, category label, search text, installed claims) for catalog rows stored before server-side pagination, then refreshes the pre-aggregated counts.",
    request: z.object({}),
    response: z.object({ backfilled: z.number() }),
    async handler(ctx) {
      // No owner guard, same rationale as seedInitial: post-submit
      // system invocation, no input, idempotent via meta flag, and
      // only ever fills derived index columns from stored rows.
      const result = await ensureCatalogIndex(ctx);
      await getAggregates(ctx);
      ctx.invalidateQueries();
      return result;
    },
  }),

  seedInitial: defineAction({
    description: "One-time seed: inserts the build-time installed-skills snapshot and the default GitHub source, then syncs that source. No-op when data already exists.",
    request: z.object({}),
    response: z.object({
      installed: z.number(),
      catalog: z.number(),
      error: z.string().nullable(),
    }),
    async handler(ctx) {
      // No owner guard: this runs as the post-submit system invocation
      // (no viewer) and is idempotent — it only seeds when tables are
      // empty and is a no-op afterwards, so triggering it can only
      // install the intended initial data.
      const db = ctx.db<typeof schema>();
      await seedInstalledIfEmpty(ctx);
      let error: string | null = null;
      const existingSources = await db.select().from(schema.sources).limit(1);
      if (!existingSources.length) {
        const [inserted] = await db
          .insert(schema.sources)
          .values({
            name: DEFAULT_SOURCE_NAME,
            url: DEFAULT_SOURCE_URL,
            ownerRepo: "zhuyansen/awesome-claude-video-skills",
            kind: "list",
          })
          .returning();
        if (inserted) {
          const synced = await syncSourceById(ctx, inserted.id);
          error = synced.error;
        }
      }
      const countRows = (await db.all(
        sql`SELECT (SELECT COUNT(*) FROM installed_skills) AS installed,
                   (SELECT COUNT(*) FROM catalog_entries) AS catalog`,
      )) as { installed: number; catalog: number }[];
      const installedCount = countRows[0]?.installed ?? 0;
      const catalogCount = countRows[0]?.catalog ?? 0;
      ctx.invalidateQueries();
      return { installed: installedCount, catalog: catalogCount, error };
    },
  }),

  ensureSources: defineAction({
    description: "One-time offering of the awesome-muse-skills (auto-imports) and agentic-awesome-skills (listed only, manual 同步 imports it) sources; never re-adds one the user later removed.",
    request: z.object({}),
    response: z.object({
      added: z.number(),
      catalog: z.number(),
      errors: z.array(z.string()),
    }),
    async handler(ctx) {
      // No owner guard, same rationale as seedInitial: post-submit
      // system invocation, no input, only ever offers these two
      // fixed sources, one-time via meta flag.
      const { added, errors } = await ensureSourceGroup(
        ctx,
        "extra_sources_added",
        EXTRA_SOURCES,
      );
      const catalogRows = (await ctx.db<typeof schema>().all(
        sql`SELECT COUNT(*) AS n FROM catalog_entries`,
      )) as { n: number }[];
      ctx.invalidateQueries();
      return { added, catalog: catalogRows[0]?.n ?? 0, errors };
    },
  }),
  ensureBigSources: defineAction({
    description: "One-time listing of the agent-skills-hub and ComposioHQ/awesome-claude-skills sources in 源管理； neither auto-imports — a manual 同步 imports each. Never re-adds one the user later removed.",
    request: z.object({}),
    response: z.object({
      added: z.number(),
      catalog: z.number(),
      errors: z.array(z.string()),
    }),
    async handler(ctx) {
      // No owner guard, same rationale as ensureSources.
      const { added, errors } = await ensureSourceGroup(
        ctx,
        "big_sources_added",
        BIG_SOURCES,
      );
      const catalogRows = (await ctx.db<typeof schema>().all(
        sql`SELECT COUNT(*) AS n FROM catalog_entries`,
      )) as { n: number }[];
      ctx.invalidateQueries();
      return { added, catalog: catalogRows[0]?.n ?? 0, errors };
    },
  }),
  ensureQualitySources: defineAction({
    description: "One-time listing of the five quality sources (anthropics/skills, github/awesome-copilot, anthropics/knowledge-work-plugins, hesreallyhim/awesome-claude-code Skills section, VoltAgent/awesome-agent-skills) in 源管理； none auto-import — a manual 同步 imports each, with cross-source duplicates folded into one card. Never re-adds one the user later removed.",
    request: z.object({}),
    response: z.object({
      added: z.number(),
      catalog: z.number(),
      duplicatesMerged: z.number(),
      errors: z.array(z.string()),
    }),
    async handler(ctx) {
      // No owner guard, same rationale as ensureSources.
      const { added, errors } = await ensureSourceGroup(
        ctx,
        "quality_sources_added",
        QUALITY_SOURCES,
      );
      // Full dedup re-pick once here (post-submit, not panel-open):
      // rows stored before dedup existed get folded too.
      await recomputePrimary(ctx);
      await setMeta(ctx, "catalog_dedup_v1", "1");
      const catalogRows = (await ctx.db<typeof schema>().all(
        sql`SELECT COUNT(*) AS raw, coalesce(SUM(is_primary), 0) AS primary_n
            FROM catalog_entries`,
      )) as { raw: number; primary_n: number }[];
      const catalog = catalogRows[0]?.primary_n ?? 0;
      const duplicatesMerged = (catalogRows[0]?.raw ?? 0) - catalog;
      ctx.invalidateQueries();
      return { added, catalog, duplicatesMerged, errors };
    },
  }),
  ensureDefaultSources: defineAction({
    description: "Background bootstrap of the default sources: seeds the installed snapshot if empty, auto-imports only the three default sources （本地 X热门Skill, awesome-muse-skills, awesome-claude-video-skills) in parallel with per-source progress, and merely lists the other default sources in 源管理 for manual 同步； never re-adds a source the user removed unless force=true (owner-only 恢复缺失的默认源）. Runs post-submit and once on panel open when the first import is still pending.",
    request: z.object({
      force: z.boolean().default(false),
    }),
    response: z.object({
      ok: z.boolean(),
      alreadyRunning: z.boolean(),
      total: z.number(),
      done: z.number(),
      failed: z.number(),
      listed: z.number(),
      catalog: z.number(),
      errors: z.array(z.string()),
    }),
    async handler(ctx, args) {
      // No owner guard for the plain run, same rationale as
      // seedInitial/ensureSources: post-submit system invocation and
      // the panel's first-open trigger, no input beyond force, and
      // it only ever imports the fixed default sources that were
      // never offered. force re-adds sources the user removed, so
      // that path is owner-only.
      if (args.force) guardOwner(ctx);
      const result = await runDefaultSourcesBootstrap(ctx, args.force);
      ctx.invalidateQueries();
      return result;
    },
  }),

  ensureMemorySources: defineAction({
    description: "One-time fill of installed skills' source repos from the user's memory / install records (only where the source link is still empty, labeled 来源：记忆/安装记录）, then resolves their GitHub stars.",
    request: z.object({}),
    response: z.object({
      filled: z.number(),
      resolved: z.number(),
      pending: z.number(),
      rateLimited: z.boolean(),
    }),
    async handler(ctx) {
      // No owner guard, same rationale as seedInitial/ensureSources:
      // this runs as the post-submit system invocation, takes no
      // input, and only ever fills empty source links from the fixed
      // MEMORY_SOURCES map exactly once (meta flag) — it cannot
      // overwrite a link the user filled, and a link the user later
      // clears stays cleared.
      const result = await applyMemorySources(ctx);
      ctx.invalidateQueries();
      return result;
    },
  }),

  addSource: defineAction({
    description: "Adds a GitHub repo as a skill source: an awesome-list README becomes a catalog, a plain repo becomes a single entry.",
    request: z.object({
      url: z.string().trim().min(3).max(500),
      name: z.string().trim().max(100).default(""),
    }),
    response: z.object({
      ok: z.boolean(),
      count: z.number(),
      kind: z.string(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      guardOwner(ctx);
      const parsed = parseGithubUrl(args.url);
      if (!parsed) {
        return {
          ok: false,
          count: 0,
          kind: "",
          error: "没认出这个链接。贴 GitHub 仓库链接，如 https://github.com/owner/repo",
        };
      }
      const ownerRepo = `${parsed.owner}/${parsed.repo}`;
      const url = `https://github.com/${ownerRepo}`;
      const db = ctx.db<typeof schema>();
      const dup = await db
        .select()
        .from(schema.sources)
        .where(eq(schema.sources.url, url));
      if (dup.length) {
        return { ok: false, count: 0, kind: "", error: "这个源已经添加过了。" };
      }
      if (await readBootstrapProgress(ctx)) {
        return {
          ok: false,
          count: 0,
          kind: "",
          error: "默认源正在后台入库，等它完成再添加新源。",
        };
      }
      const active = await readSyncProgress(ctx);
      if (active) {
        return {
          ok: false,
          count: 0,
          kind: "",
          error: `${active.ownerRepo} 正在同步（${active.phase}），等它完成再添加新源。`,
        };
      }
      const onProgress = syncProgressWriter(ctx, ownerRepo);
      let fetched: Awaited<ReturnType<typeof fetchSourceCatalog>>;
      try {
        await onProgress("拉取目录", 0, 0);
        fetched = await fetchSourceCatalog(parsed.owner, parsed.repo, onProgress);
      } catch (e) {
        await clearSyncProgress(ctx);
        return {
          ok: false,
          count: 0,
          kind: "",
          error: e instanceof Error ? e.message : "拉取失败，稍后再试。",
        };
      }
      const [inserted] = await db
        .insert(schema.sources)
        .values({
          name: args.name || fetched.name,
          url,
          ownerRepo,
          kind: fetched.kind,
          entryCount: fetched.entries.length,
          starsNum: fetched.sourceStars,
          starsCheckedAt: fetched.sourceStars ? new Date() : null,
          lastSyncedAt: new Date(),
        })
        .returning();
      if (!inserted) {
        await clearSyncProgress(ctx);
        throw new Error("添加源失败。");
      }
      try {
        const affectedKeys = await storeCatalog(
          ctx,
          inserted.id,
          fetched.entries,
          onProgress,
        );
        await onProgress("整理索引", fetched.entries.length, fetched.entries.length);
        await recomputeClaims(ctx);
        await recomputePrimary(ctx, affectedKeys);
      } finally {
        await clearSyncProgress(ctx);
      }
      ctx.invalidateQueries();
      return { ok: true, count: fetched.entries.length, kind: fetched.kind, error: null };
    },
  }),

  syncSource: defineAction({
    description: "Re-fetches one source's catalog from GitHub; on failure keeps the old entries and records the error.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      ok: z.boolean(),
      count: z.number(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      guardOwner(ctx);
      const result = await syncSourceById(ctx, args.id);
      ctx.invalidateQueries();
      return result;
    },
  }),

  removeSource: defineAction({
    description: "Removes a source and its catalog entries. Installed skills and user marks are untouched.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      guardOwner(ctx);
      if (await readBootstrapProgress(ctx)) {
        throw new Error("默认源正在后台入库，等它完成再移除源。");
      }
      const db = ctx.db<typeof schema>();
      const removed = await db
        .select({ fullName: schema.catalogEntries.fullName })
        .from(schema.catalogEntries)
        .where(eq(schema.catalogEntries.sourceId, args.id));
      await db
        .delete(schema.catalogEntries)
        .where(eq(schema.catalogEntries.sourceId, args.id));
      await db.delete(schema.sources).where(eq(schema.sources.id, args.id));
      await recomputeClaims(ctx);
      // A duplicate listing in a remaining source becomes the
      // representative once this source's row is gone.
      await recomputePrimary(
        ctx,
        removed.map((r) => r.fullName.toLowerCase()),
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setMark: defineAction({
    description: "Sets the user's star / want-to-install flag / note for one skill, keyed by a stable skill key that survives refreshes.",
    request: z.object({
      key: z.string().min(1).max(300),
      starred: z.boolean().optional(),
      wantInstall: z.boolean().optional(),
      note: z.string().max(500).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      guardOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [existing] = await db
        .select()
        .from(schema.userMarks)
        .where(eq(schema.userMarks.markKey, args.key));
      const next = {
        starred:
          args.starred !== undefined ? (args.starred ? 1 : 0) : (existing?.starred ?? 0),
        wantInstall:
          args.wantInstall !== undefined
            ? args.wantInstall
              ? 1
              : 0
            : (existing?.wantInstall ?? 0),
        note: args.note !== undefined ? args.note : (existing?.note ?? ""),
        updatedAt: new Date(),
      };
      if (existing) {
        await db
          .update(schema.userMarks)
          .set(next)
          .where(eq(schema.userMarks.markKey, args.key));
      } else {
        await db.insert(schema.userMarks).values({ markKey: args.key, ...next });
      }
      // Want counts live in the pre-aggregated cache: bump its
      // version so the next shell read recomputes. No
      // invalidateQueries — the panel patches optimistically and
      // refetches only the current page + shell counts.
      await bumpDataVersion(ctx);
      return { ok: true };
    },
  }),

  refreshInventory: defineAction({
    description: "Starts a read-only rescan of the user's installed skill directories via their agent; results land through saveInventory.",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      guardOwner(ctx);
      const ok = await spawnInventory(ctx);
      ctx.invalidateQueries();
      return { ok };
    },
  }),

  saveInventory: defineAction({
    description: "Saves a fresh installed-skills inventory gathered by the user's agent, replacing the previous list while preserving user marks.",
    request: z.object({
      skills: z.array(installedSkillInput).max(600),
      overlap_candidates: z
        .array(
          z.object({
            topic: z.string().max(100),
            skills: z.array(z.string().max(200)).max(100),
          }),
        )
        .max(50)
        .default([]),
      extras: z
        .object({
          cron_jobs: z.array(z.string().max(300)).max(100).default([]),
          global_rule_files: z.array(z.string().max(300)).max(50).default([]),
        })
        .default({ cron_jobs: [], global_rule_files: [] }),
      generated_at: z.string().max(100).default(""),
      token: z.string().max(100).default(""),
    }),
    response: z.object({ ok: z.boolean(), count: z.number() }),
    async handler(ctx, args) {
      // The spawned inventory task calls back without a viewer, so it
      // proves itself with the one-time token minted in spawnInventory.
      // A verified owner viewer may also save directly.
      if (ctx.viewer?.isOwner !== true) {
        const meta = await getMeta(ctx);
        if (
          !args.token ||
          meta["inventory_token"] !== args.token ||
          meta["inventory_status"] !== "running"
        ) {
          throw new Error("只有面板主人或盘点任务可以保存盘点结果。");
        }
      }
      if (!args.skills.length) throw new Error("盘点结果为空，未覆盖原有清单。");
      await replaceInstalled(ctx, args.skills);
      await setMeta(
        ctx,
        "last_inventory_at",
        args.generated_at || new Date().toISOString(),
      );
      await setMeta(ctx, "overlap", JSON.stringify(args.overlap_candidates));
      await setMeta(ctx, "extras", JSON.stringify(args.extras));
      await setMeta(ctx, "inventory_status", "idle");
      await setMeta(ctx, "inventory_token", "");
      ctx.invalidateQueries();
      return { ok: true, count: args.skills.length };
    },
  }),

  translateVisible: defineAction({
    description: "Translates the English descriptions of the catalog rows currently on screen into Chinese and stores them, so the list shows Chinese intros.",
    request: z.object({
      catalogIds: z.array(z.number().int().positive()).max(120).default([]),
      installedFolders: z.array(z.string().max(200)).max(120).default([]),
    }),
    response: z.object({
      ok: z.boolean(),
      translated: z.number(),
      translations: z.array(z.object({ original: z.string(), zh: z.string() })),
    }),
    async handler(ctx, args) {
      // Owner-only, but a guest viewing a shared panel triggers this
      // automatically on scroll — decline quietly instead of erroring.
      if (ctx.viewer?.isOwner !== true) return { ok: false, translated: 0, translations: [] };
      const db = ctx.db<typeof schema>();
      const texts = new Set<string>();
      if (args.catalogIds.length) {
        const rows = await db
          .select()
          .from(schema.catalogEntries)
          .where(inArray(schema.catalogEntries.id, args.catalogIds));
        for (const row of rows) {
          if (!row.descriptionZh && needsZh(row.description)) texts.add(row.description);
        }
      }
      if (args.installedFolders.length) {
        const rows = await db
          .select()
          .from(schema.installedSkills)
          .where(inArray(schema.installedSkills.folder, args.installedFolders));
        for (const row of rows) {
          const source = needsZh(row.introZh) ? row.introZh : row.introZh ? "" : row.intro;
          if (source && needsZh(source)) texts.add(source);
        }
      }
      if (!texts.size) return { ok: true, translated: 0, translations: [] };
      const translated = await translateTexts(ctx, [...texts]);
      await applyTranslations(ctx, translated);
      return {
        ok: true,
        translated: translated.size,
        translations: [...translated].map(([original, zh]) => ({ original, zh })),
      };
    },
  }),

  fetchStarsVisible: defineAction({
    description: "Looks up GitHub star counts for the catalog rows currently on screen: a standalone repo entry gets its own stars, a subdirectory entry gets its source repo's stars fetched once per source.",
    request: z.object({
      catalogIds: z.array(z.number().int().positive()).max(120).default([]),
    }),
    response: z.object({
      ok: z.boolean(),
      updated: z.number(),
      rateLimited: z.boolean(),
      entryUpdates: z.array(
        z.object({
          id: z.number(),
          starsText: z.string(),
          starsNum: z.number(),
          starsCheckedAt: z.string(),
        }),
      ),
      sourceUpdates: z.array(
        z.object({
          id: z.number(),
          starsNum: z.number(),
          starsText: z.string(),
          starsCheckedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      // No owner guard, deliberately: the lookup only fetches public
      // star counts for repos already in the catalog (URLs come from
      // stored rows, never from the caller), each standalone repo is
      // refreshed after 7 days (查不到 after 30), each source repo
      // once a day, one call covers at most 24 repos, and a
      // rate-limit response stops the batch — so a guest viewing a
      // shared panel can only fill in the same bounded cache the
      // owner would, and the shared view shows stars too.
      if (!args.catalogIds.length)
        return { ok: true, updated: 0, rateLimited: false, entryUpdates: [], sourceUpdates: [] };
      const db = ctx.db<typeof schema>();
      const [entries, sourceRows] = await Promise.all([
        db
          .select()
          .from(schema.catalogEntries)
          .where(inArray(schema.catalogEntries.id, args.catalogIds)),
        db.select().from(schema.sources),
      ]);
      const sourcesById = new Map(sourceRows.map((s) => [s.id, s]));
      const staleBefore = Date.now() - 24 * 60 * 60_000;
      const staleKnown = Date.now() - 7 * 24 * 60 * 60_000;
      const staleMissing = Date.now() - 30 * 24 * 60 * 60_000;
      const sourceJobs = new Map<number, { owner: string; repo: string }>();
      const repoJobs = new Map<
        string,
        {
          owner: string;
          repo: string;
          ids: number[];
          fullNames: string[];
          starsNum: number;
          needsLookup: boolean;
        }
      >();
      for (const entry of entries) {
        const parsed = parseEntryUrl(entry.url);
        if (!parsed) continue;
        const source = sourcesById.get(entry.sourceId);
        const sameSourceRepo =
          source &&
          `${parsed.owner}/${parsed.repo}`.toLowerCase() ===
            source.ownerRepo.toLowerCase();
        if (parsed.subdir && sameSourceRepo) {
          if (
            source &&
            (!source.starsCheckedAt || source.starsCheckedAt.getTime() < staleBefore)
          ) {
            const sp = parseGithubUrl(source.url);
            if (sp) sourceJobs.set(source.id, sp);
          }
        } else if (
          // Standalone repos, plus subdirectory entries in a
          // different repo than the list source (their parent repo's
          // stars land on the entry and display labeled 源仓库）.
          // Rows never checked against GitHub refresh on view —
          // including ones carrying list-provided snapshot stars
          // (hub index / README table): those numbers are as old as
          // the list, and on a fresh account they were the only
          // numbers shown and disagreed with GitHub. Checked rows
          // expire: known stars after 7 days, 查不到 after 30. The
          // client resorts the page when updates land.
          !entry.starsCheckedAt ||
          (entry.starsText
            ? entry.starsCheckedAt.getTime() < staleKnown
            : entry.starsCheckedAt.getTime() < staleMissing)
        ) {
          const key = `${parsed.owner}/${parsed.repo}`.toLowerCase();
          const job = repoJobs.get(key) ?? {
            owner: parsed.owner,
            repo: parsed.repo,
            ids: [],
            fullNames: [],
            starsNum: 0,
            needsLookup: false,
          };
          job.ids.push(entry.id);
          job.fullNames.push(entry.fullName.toLowerCase());
          job.starsNum = Math.max(job.starsNum, entry.starsNum);
          if (!entry.starsText) job.needsLookup = true;
          repoJobs.set(key, job);
        }
      }
      let updated = 0;
      let rateLimited = false;
      const now = new Date();
      const entryUpdates: {
        id: number;
        starsText: string;
        starsNum: number;
        starsCheckedAt: string;
      }[] = [];
      const sourceUpdates: {
        id: number;
        starsNum: number;
        starsText: string;
        starsCheckedAt: string;
      }[] = [];
      // Source repos first: one call covers every subdirectory row of
      // that source on screen (the common case — a whole page).
      for (const [sourceId, { owner, repo }] of sourceJobs) {
        if (rateLimited) break;
        const result = await fetchRepoStars(owner, repo);
        if (result.status === "ok") {
          await db
            .update(schema.sources)
            .set({ starsNum: result.stars, starsCheckedAt: now })
            .where(eq(schema.sources.id, sourceId));
          sourceUpdates.push({
            id: sourceId,
            starsNum: result.stars,
            starsText: formatStars(result.stars),
            starsCheckedAt: now.toISOString(),
          });
          updated += 1;
        } else if (result.status === "ratelimited") {
          rateLimited = true;
        }
      }
      // Standalone repos, a few at a time; stop starting new lookups
      // once GitHub rate-limits us and leave those rows unchecked so
      // a later view retries them. Capped at 24 repos per call (the
      // unauthenticated quota is 60/hr): rows with no number at all
      // first, then the highest snapshot stars, so the top of the
      // page the user is looking at is what gets verified; the rest
      // keep their snapshot until a later view.
      const jobs = [...repoJobs.values()]
        .sort(
          (a, b) =>
            Number(b.needsLookup) - Number(a.needsLookup) || b.starsNum - a.starsNum,
        )
        .slice(0, 24);
      let next = 0;
      const workers = Array.from({ length: Math.min(5, jobs.length) }, async () => {
        while (next < jobs.length && !rateLimited) {
          const job = jobs[next++];
          if (!job) break;
          const result = await fetchRepoStars(job.owner, job.repo);
          if (result.status === "ratelimited") {
            rateLimited = true;
            break;
          }
          if (result.status === "ok") {
            // Duplicate listings of the same skill in other sources
            // share the count, so no source view shows a stale twin.
            await db
              .update(schema.catalogEntries)
              .set({
                starsText: formatStars(result.stars),
                starsNum: result.stars,
                starsCheckedAt: now,
              })
              .where(
                or(
                  inArray(schema.catalogEntries.id, job.ids),
                  sql`lower(${schema.catalogEntries.fullName}) IN (${sql.join(
                    [...new Set(job.fullNames)].map((k) => sql`${k}`),
                    sql`, `,
                  )})`,
                ),
              );
            for (const id of job.ids) {
              entryUpdates.push({
                id,
                starsText: formatStars(result.stars),
                starsNum: result.stars,
                starsCheckedAt: now.toISOString(),
              });
            }
            updated += job.ids.length;
          } else if (result.status === "notfound") {
            await db
              .update(schema.catalogEntries)
              .set({ starsCheckedAt: now })
              .where(
                or(
                  inArray(schema.catalogEntries.id, job.ids),
                  sql`lower(${schema.catalogEntries.fullName}) IN (${sql.join(
                    [...new Set(job.fullNames)].map((k) => sql`${k}`),
                    sql`, `,
                  )})`,
                ),
              );
            for (const id of job.ids) {
              entryUpdates.push({
                id,
                starsText: "",
                starsNum: 0,
                starsCheckedAt: now.toISOString(),
              });
            }
            updated += job.ids.length;
          }
        }
      });
      await Promise.all(workers);
      // The panel patches these rows into its cache; no full refetch.
      return { ok: true, updated, rateLimited, entryUpdates, sourceUpdates };
    },
  }),

  checkSkillMd: defineAction({
    description: "Live-checks a standalone-repo catalog entry's GitHub repo for a SKILL.md (root and common skill locations) when its detail is opened, stores the outcome, and refits its Muse 适配 level — confirmed skill form can lift 谨慎 to 适合 unless another blocker applies.",
    request: z.object({
      catalogId: z.number().int().positive(),
    }),
    response: z.object({
      ok: z.boolean(),
      status: z.enum(["found", "missing", "cached", "error", "not-applicable"]),
      catalogId: z.number(),
      key: z.string(),
      skillMdPath: z.string(),
      skillMdCheckedAt: z.string().nullable(),
      fit: z.enum(["fit", "caution", "unfit"]),
      fitReasons: z.array(z.string()),
    }),
    async handler(ctx, args) {
      // No owner guard, same rationale as fetchStarsVisible: the
      // repo comes from a stored catalog row (never the caller), the
      // probe is four raw HEAD requests, and the outcome is cached
      // for 30 days — a guest opening the same detail only fills in
      // the same bounded cache the owner would.
      const db = ctx.db<typeof schema>();
      const [entry] = await db
        .select()
        .from(schema.catalogEntries)
        .where(eq(schema.catalogEntries.id, args.catalogId));
      if (!entry) throw new Error("这条目录记录不存在了，刷新页面再看。");
      const currentFit = (): "fit" | "caution" | "unfit" =>
        entry.fitLevel === "fit" || entry.fitLevel === "unfit"
          ? entry.fitLevel
          : "caution";
      const currentReasons = (): string[] => {
        try {
          const parsed = JSON.parse(entry.fitReasons) as unknown;
          return Array.isArray(parsed) ? parsed.map(String) : [];
        } catch {
          return [];
        }
      };
      const base = {
        ok: true,
        catalogId: entry.id,
        key: entry.fullName.toLowerCase(),
        skillMdPath: entry.skillMdPath,
        skillMdCheckedAt: entry.skillMdCheckedAt
          ? entry.skillMdCheckedAt.toISOString()
          : null,
        fit: currentFit(),
        fitReasons: currentReasons(),
      };
      // Subdirectory entries carry a SKILL.md by construction, and a
      // non-GitHub link has no repo to probe.
      const parsed = parseEntryUrl(entry.url);
      if (!parsed || parsed.subdir || skillFormOf(entry) === "subdir") {
        return { ...base, status: "not-applicable" as const };
      }
      const staleBefore = Date.now() - 30 * 24 * 60 * 60_000;
      if (
        entry.skillMdCheckedAt &&
        entry.skillMdCheckedAt.getTime() >= staleBefore
      ) {
        return { ...base, status: "cached" as const };
      }
      const probe = await probeSkillMd(parsed.owner, parsed.repo, entry.repoName);
      if (probe.status === "error") {
        return { ...base, ok: false, status: "error" as const };
      }
      const now = new Date();
      const skillMdPath = probe.status === "found" ? probe.path : "";
      // Duplicate listings of the same skill in other sources share
      // the outcome, refit from each row's own signals.
      const dupRows = await db
        .select()
        .from(schema.catalogEntries)
        .where(
          sql`lower(${schema.catalogEntries.fullName}) = ${entry.fullName.toLowerCase()}`,
        );
      const statements: BatchItem<"sqlite">[] = dupRows.map((row) =>
        db
          .update(schema.catalogEntries)
          .set({
            skillMdPath,
            skillMdCheckedAt: now,
            ...skillMdRefitFields(row, skillMdPath),
          })
          .where(eq(schema.catalogEntries.id, row.id)),
      );
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      // Fit counts in the shell aggregates depend on this.
      await bumpDataVersion(ctx);
      const refit = skillMdRefitFields(entry, skillMdPath);
      return {
        ok: true,
        status: probe.status,
        catalogId: entry.id,
        key: entry.fullName.toLowerCase(),
        skillMdPath,
        skillMdCheckedAt: now.toISOString(),
        fit: refit.fitLevel,
        fitReasons: JSON.parse(refit.fitReasons) as string[],
      };
    },
  }),

  fetchInstalledStars: defineAction({
    description: "Resolves GitHub star counts for locally inventoried installed skills on screen: recorded source link first, then a matching catalog entry, then a strict same-name GitHub search; unresolved skills are marked checked so the detail view can explain and offer a source-link fix.",
    request: z.object({
      folders: z.array(z.string().min(1).max(200)).max(120).default([]),
    }),
    response: z.object({
      ok: z.boolean(),
      rateLimited: z.boolean(),
      installedUpdates: z.array(
        z.object({
          folder: z.string(),
          starsText: z.string(),
          starsNum: z.number(),
          starsRepo: z.string(),
          starsKind: z.string(),
          starsOrigin: z.string(),
          starsCheckedAt: z.string(),
        }),
      ),
      sourceUpdates: z.array(
        z.object({
          id: z.number(),
          starsNum: z.number(),
          starsText: z.string(),
          starsCheckedAt: z.string(),
        }),
      ),
      pendingFolders: z.array(z.string()),
    }),
    async handler(ctx, args) {
      // Owner-only, unlike fetchStarsVisible: same-name search spends
      // the tight unauthenticated search quota (10/min), so guests
      // see the stored counts but cannot trigger new lookups. Decline
      // quietly (ok: false) instead of throwing — the panel fires
      // this on view, and a shared view should not log a 500.
      if (ctx.viewer?.isOwner !== true) {
        return {
          ok: false,
          rateLimited: false,
          installedUpdates: [],
          sourceUpdates: [],
          pendingFolders: [],
        };
      }
      const result = await resolveInstalledStars(ctx, args.folders);
      return {
        ok: true,
        rateLimited: result.rateLimited,
        installedUpdates: result.updates,
        sourceUpdates: result.sourceUpdates,
        pendingFolders: result.pendingFolders,
      };
    },
  }),

  setInstalledSource: defineAction({
    description: "Sets (or clears) the GitHub source repo link for an installed custom skill, clearing its resolved stars so the next lookup uses the pasted link.",
    request: z.object({
      folder: z.string().min(1).max(200),
      url: z.string().max(500),
    }),
    response: z.object({
      ok: z.boolean(),
      folder: z.string(),
      sourceUrl: z.string(),
      sourceOrigin: z.string(),
    }),
    async handler(ctx, args) {
      guardOwner(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.installedSkills)
        .where(eq(schema.installedSkills.folder, args.folder));
      const row = rows[0];
      if (!row) throw new Error("找不到这个已安装 skill，刷新页面再试。");
      if (row.sourceType !== "custom") {
        throw new Error("系统自带 skill 没有 GitHub 来源仓库，不用填。");
      }
      const raw = args.url.trim();
      let sourceUrl = "";
      if (raw) {
        const parsed = parseEntryUrl(raw) ?? parseGithubUrl(raw);
        if (!parsed) {
          throw new Error("没认出 GitHub 仓库链接，贴形如 https://github.com/owner/repo 的地址。");
        }
        sourceUrl =
          "subdir" in parsed && parsed.subdir
            ? raw.replace(/\/$/, "")
            : `https://github.com/${parsed.owner}/${parsed.repo}`;
      }
      // A link the user pastes (or clears) here is theirs: it drops
      // any 记忆/安装记录 label and wins over later rescans.
      const sourceOrigin = sourceUrl ? "user" : "";
      await db
        .update(schema.installedSkills)
        .set({
          sourceUrl,
          sourceOrigin,
          starsNum: 0,
          starsText: "",
          starsRepo: "",
          starsKind: "",
          starsOrigin: "",
          starsCheckedAt: null,
        })
        .where(eq(schema.installedSkills.folder, args.folder));
      await recomputeClaims(ctx);
      return { ok: true, folder: args.folder, sourceUrl, sourceOrigin };
    },
  }),

  translateBacklog: defineAction({
    description: "Translates the backlog of English skill descriptions into Chinese in bounded rounds, storing each translation next to its original.",
    request: z.object({
      rounds: z.number().int().min(1).max(40).default(5),
    }),
    response: z.object({
      ok: z.boolean(),
      translated: z.number(),
      pending: z.number(),
      busy: z.boolean(),
      sample: z.array(z.object({ original: z.string(), zh: z.string() })),
      translations: z.array(z.object({ original: z.string(), zh: z.string() })),
    }),
    async handler(ctx, args) {
      // The post-submit system invocation has no viewer, so a plain
      // owner guard would block the one bulk drain it exists for.
      // Instead: a non-owner caller may trigger that bulk drain exactly
      // once (meta flag, capped at 10 rounds — the same work the
      // post-submit run would do); every later drain, including the
      // panel's 20-second续译 timer, requires the owner and declines
      // quietly for guests. A meta lock keeps drains from doubling up.
      const isOwner = ctx.viewer?.isOwner === true;
      let rounds = args.rounds;
      if (!isOwner) {
        const meta = await getMeta(ctx);
        if (meta["bulk_translation_started"] === "1") {
          const state = await translationState(ctx);
          return {
            ok: false,
            translated: 0,
            pending: state.total - state.done,
            busy: false,
            sample: [],
            translations: [],
          };
        }
        await setMeta(ctx, "bulk_translation_started", "1");
        rounds = Math.min(rounds, 10);
      }
      const result = await drainTranslationBacklog(ctx, rounds);
      return {
        ok: true,
        translated: result.translated,
        pending: result.pending,
        busy: result.busy,
        sample: result.translations.slice(0, 5),
        translations: result.translations,
      };
    },
  }),

  refreshAll: defineAction({
    description: "Daily refresh: re-syncs every imported source catalog (default sources never manually synced stay listed-only and are skipped) and starts an installed-skills rescan via the user's agent.",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), synced: z.number() }),
    async handler(ctx) {
      guardOwner(ctx);
      const sourceRows = await ctx.db<typeof schema>().select().from(schema.sources);
      let synced = 0;
      for (const s of sourceRows) {
        // Optional default sources import only on manual 同步；
        // the daily refresh must not pull them in unprompted.
        // Once manually synced once, they refresh like the rest.
        if (OPTIONAL_DEFAULT_URLS.has(s.url) && !s.lastSyncedAt) continue;
        // A huge source (agent-skills-hub's 61k-entry index) is a
        // ~54MB download + full reimport; daily is wasteful when
        // star counts move slowly at that scale. Weekly in the
        // background, anytime on manual 同步.
        if (
          s.entryCount > 20_000 &&
          s.lastSyncedAt &&
          Date.now() - s.lastSyncedAt.getTime() < 7 * 24 * 60 * 60_000
        ) {
          continue;
        }
        const r = await syncSourceById(ctx, s.id);
        if (r.ok) synced += 1;
      }
      // Daily safety pass for cross-source dedup representatives
      // (incremental re-picks on sync cover the normal path).
      await recomputePrimary(ctx);
      await setMeta(ctx, "catalog_dedup_v1", "1");
      // Expired cached star counts refresh in the background too:
      // standalone catalog repos checked over 7 days ago, oldest
      // first, bounded per run (the rest refresh on view).
      const staleStars = await dbStaleCatalogStars(ctx);
      for (const entry of staleStars) {
        const parsed = parseEntryUrl(entry.url);
        if (!parsed || parsed.subdir) continue;
        const result = await fetchRepoStars(parsed.owner, parsed.repo);
        if (result.status === "ratelimited") break;
        if (result.status === "ok") {
          await ctx
            .db<typeof schema>()
            .update(schema.catalogEntries)
            .set({
              starsText: formatStars(result.stars),
              starsNum: result.stars,
              starsCheckedAt: new Date(),
            })
            .where(eq(schema.catalogEntries.id, entry.id));
        } else if (result.status === "notfound") {
          await ctx
            .db<typeof schema>()
            .update(schema.catalogEntries)
            .set({ starsText: "", starsNum: 0, starsCheckedAt: new Date() })
            .where(eq(schema.catalogEntries.id, entry.id));
        }
      }
      const ok = await spawnInventory(ctx);
      // Newly synced entries may carry fresh English descriptions;
      // translate a couple of rounds now, the rest drains on view.
      await drainTranslationBacklog(ctx, 2);
      // If the one-time memory-source fill never landed (e.g. the
      // post-submit run was skipped), the daily refresh does it;
      // after that the meta flag keeps it from re-filling links the
      // user cleared.
      await applyMemorySources(ctx);
      // Keep installed skills' star counts fresh too (bounded by the
      // same per-call caps; the rest resolve on view).
      const customRows = await ctx
        .db<typeof schema>()
        .select({ folder: schema.installedSkills.folder })
        .from(schema.installedSkills)
        .where(eq(schema.installedSkills.sourceType, "custom"));
      await resolveInstalledStars(
        ctx,
        customRows.slice(0, 120).map((r) => r.folder),
      );
      ctx.invalidateQueries();
      return { ok, synced };
    },
  }),
} satisfies ActionsModule;
