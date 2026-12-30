import type { Ctx } from "@hatch/space-sdk";
import { asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

// Server-side catalog query layer (pagination refactor).
//
// The panel used to download the whole catalog (~8.4k rows, multi-MB)
// and merge/filter/sort/search in the browser; a 267k-entry source
// would freeze it. Now everything the list needs is precomputed in
// catalog_entries at store time (installed claim, Muse 适配 fit,
// Chinese category label, lowercased search blob, translation flag),
// category/fit/tab counts are pre-aggregated and cached in
// panel_meta, and the client only ever receives the current page.

export async function setMeta(ctx: Ctx, key: string, value: string) {
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select()
    .from(schema.panelMeta)
    .where(eq(schema.panelMeta.metaKey, key));
  if (existing.length) {
    await db
      .update(schema.panelMeta)
      .set({ value })
      .where(eq(schema.panelMeta.metaKey, key));
  } else {
    await db.insert(schema.panelMeta).values({ metaKey: key, value });
  }
}

export async function getMeta(ctx: Ctx): Promise<Record<string, string>> {
  const rows = await ctx.db<typeof schema>().select().from(schema.panelMeta);
  const out: Record<string, string> = {};
  for (const r of rows) out[r.metaKey] = r.value;
  return out;
}

// Bumped whenever data the pre-aggregated counts depend on changes
// (catalog sync, inventory, marks, claims). getAggregates recomputes
// only when its cached version lags this one. catalog_version moves
// alongside it except for mark changes: the facet cube below does
// not depend on marks (want counts overlay fresh from user_marks),
// so tapping 想装 must not force a cube rescan on the next sheet open.
export async function bumpDataVersion(
  ctx: Ctx,
  opts?: { catalog?: boolean },
) {
  const meta = await getMeta(ctx);
  const next = Number(meta["data_version"] ?? 0) + 1;
  await setMeta(ctx, "data_version", String(next));
  if (opts?.catalog !== false) {
    const nextCatalog = Number(meta["catalog_version"] ?? 0) + 1;
    await setMeta(ctx, "catalog_version", String(nextCatalog));
  }
}

// Page translations append Chinese text to search_text, which can
// move search-result counts without touching any catalog structure.
// Search-combo cache entries stamp this version too, so they refresh
// after a translation lands while no-search counts stay cached.
export async function bumpSearchVersion(ctx: Ctx) {
  const meta = await getMeta(ctx);
  const next = Number(meta["search_version"] ?? 0) + 1;
  await setMeta(ctx, "search_version", String(next));
}

// Point-load a few meta keys instead of the whole table (which now
// carries the aggregates and facet cube JSON): the count-cache hit
// path only needs the version stamps.
async function getMetaKeys(
  ctx: Ctx,
  keys: string[],
): Promise<Record<string, string>> {
  const rows = await ctx
    .db<typeof schema>()
    .select()
    .from(schema.panelMeta)
    .where(inArray(schema.panelMeta.metaKey, keys));
  const out: Record<string, string> = {};
  for (const r of rows) out[r.metaKey] = r.value;
  return out;
}

export function formatStars(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

// Mostly-Latin text needs a Chinese version. One char pass instead of
// two regex match arrays; this runs over every catalog description.
export function needsZh(text: string): boolean {
  if (!text) return false;
  let cjk = 0;
  let latin = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x3400 && code <= 0x9fff) cjk++;
    else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) latin++;
  }
  return latin >= 15 && cjk * 4 < latin;
}

// Catalog sources publish English category slugs; display them in
// Chinese while keeping the slug as the filter value. Enumerated from
// awesome-muse-skills catalog.csv + agentic-awesome-skills
// skills_index.json (2026-12-29), plus agent-skills-hub's public
// search index categories and ComposioHQ/awesome-claude-skills'
// README section headings (2026-12-29); already-Chinese categories
// and unknown future slugs pass through unchanged.
const CATEGORY_ZH: Record<string, string> = {
  "3d-modeling": "三维建模",
  accessibility: "无障碍",
  accounting: "会计",
  "agent-evaluation": "智能体评测",
  "agent-orchestration": "智能体编排",
  "agent-tooling": "智能体工具",
  "ai-agents": "AI智能体",
  "ai-maestro": "AI指挥",
  "ai-ml": "AI与机器学习",
  "ai-research": "AI研究",
  analytics: "数据分析",
  animation: "动画",
  "api-integration": "API集成",
  "application-security": "应用安全",
  architecture: "架构设计",
  audio: "音频",
  automation: "自动化",
  backend: "后端",
  "bdd-testing": "行为驱动测试",
  blockchain: "区块链",
  "browser-automation": "浏览器自动化",
  business: "商业",
  "business-marketing": "商业营销",
  career: "职业发展",
  "career-jobs": "求职就业",
  cloud: "云服务",
  "cloud-testing": "云测试",
  "code-quality": "代码质量",
  communication: "沟通",
  containers: "容器",
  "conversion-optimization": "转化优化",
  "creative-design": "创意设计",
  curviate: "Curviate工具",
  "customer-support": "客户支持",
  data: "数据",
  "data-engineering": "数据工程",
  "data-science": "数据科学",
  database: "数据库",
  debugging: "调试",
  design: "设计",
  desktop: "桌面应用",
  "dev-tools": "开发工具",
  "developer-tools": "开发者工具",
  development: "软件开发",
  devops: "运维部署",
  "document-processing": "文档处理",
  documentation: "文档编写",
  doordash: "DoorDash外卖",
  "e2e-testing": "端到端测试",
  ecommerce: "电商",
  education: "教育",
  "embedded-systems": "嵌入式系统",
  "engineering / code quality": "工程与代码质量",
  "enterprise-communication": "企业沟通",
  "everyday-assistant": "日常助手",
  finance: "金融财务",
  framework: "框架",
  frontend: "前端",
  "game-development": "游戏开发",
  genealogy: "家谱",
  general: "通用",
  geospatial: "地理空间",
  git: "Git版本管理",
  "granular-workflow-bundle": "细粒度工作流合集",
  "graphic-design": "平面设计",
  health: "健康",
  "human-resources": "人力资源",
  "identity-access": "身份与权限",
  images: "图像",
  "knowledge-management": "知识管理",
  legal: "法律",
  lifestyle: "生活方式",
  "llm-development": "大模型开发",
  "market-research": "市场调研",
  marketing: "营销",
  mcp: "MCP协议",
  muse: "Muse技能",
  media: "媒体",
  memory: "记忆",
  mobile: "移动端",
  "mobile-testing": "移动端测试",
  "open-banking-io": "开放银行",
  operations: "运营",
  pocketbase: "PocketBase后端",
  "presentation-processing": "演示文稿处理",
  "privacy-compliance": "隐私合规",
  product: "产品",
  productivity: "效率工具",
  "programming-languages": "编程语言",
  "project-management": "项目管理",
  railway: "Railway部署",
  reliability: "可靠性",
  research: "研究",
  sales: "销售",
  science: "科学",
  scientific: "科研",
  security: "安全",
  "security-operations": "安全运营",
  sentry: "Sentry监控",
  seo: "SEO优化",
  "skill-authoring": "技能编写",
  "social-media": "社交媒体",
  "spreadsheet-processing": "表格处理",
  sports: "体育",
  "supply-chain": "供应链",
  tech: "科技",
  "test-automation": "自动化测试",
  testing: "测试",
  "unit-testing": "单元测试",
  utilities: "实用工具",
  "version-control": "版本控制",
  video: "视频",
  "visual-testing": "视觉测试",
  "web-data": "网页数据",
  "web-dev": "网站开发",
  "web-development": "网页开发",
  "web-scraping": "网页抓取",
  "workflow-automation": "工作流自动化",
  "workflow-bundle": "工作流合集",
  writing: "写作",
  // agent-skills-hub public search index categories.
  "mcp-server": "MCP服务器",
  "claude-skill": "Claude技能",
  "codex-skill": "Codex技能",
  "agent-tool": "智能体工具",
  "ai-skill": "AI技能",
  "llm-plugin": "大模型插件",
  "youmind-plugin": "YouMind插件",
  uncategorized: "未分类",
  // ComposioHQ/awesome-claude-skills README section headings.
  "document processing": "文档处理",
  "development & code tools": "开发与代码工具",
  "data & analysis": "数据与分析",
  "business & marketing": "商业与营销",
  "communication & writing": "沟通与写作",
  "creative & media": "创意与媒体",
  "productivity & organization": "效率与整理",
  "collaboration & project management": "协作与项目管理",
  "security & systems": "安全与系统",
  "assistive technology": "辅助技术",
  "app automation via composio": "Composio应用自动化",
  // Quality sources added 2026-12-30: VoltAgent official/community
  // sections, hesreallyhim Skills section, anthropics/skills plugin
  // bundles, awesome-copilot skill index, knowledge-work plugin names.
  "official-skills": "官方技能",
  "community-skills": "社区技能",
  "curated-skills": "精选技能",
  "agent-skills": "智能体技能",
  "core skills": "官方核心技能",
  ".net skills": ".NET技能",
  "java skills": "Java技能",
  "python skills": "Python技能",
  "rust skills": "Rust技能",
  "typescript skills": "TypeScript技能",
  "vector databases": "向量数据库",
  "productivity and collaboration": "效率与协作",
  "development and testing": "开发与测试",
  "context engineering": "上下文工程",
  "specialized domains": "专业领域",
  "n8n automation": "n8n自动化",
  "document-skills": "文档技能",
  "example-skills": "示例技能",
  "claude-api": "Claude API",
  "academy-guide": "学院指南",
  "discernment-nudge": "思考提醒",
  "enterprise-search": "企业搜索",
  "cowork-plugin-management": "插件管理",
  "product-management": "产品管理",
  "bio-research": "生物研究",
  engineering: "工程开发",
  "small-business": "小企业经营",
  "pdf-viewer": "PDF查看",
  "slack-by-salesforce": "Slack协作",
  apollo: "Apollo销售",
  "common-room": "Common Room",
  "brand-voice": "品牌语调",
  "zoom-plugin": "Zoom",
};

export function categoryLabel(category: string): string {
  return CATEGORY_ZH[category.trim().toLowerCase()] ?? category;
}

export type FitLevel = "fit" | "pending" | "caution" | "unfit";
export const FIT_LABEL: Record<FitLevel, string> = {
  fit: "适合",
  pending: "待确认",
  caution: "谨慎",
  unfit: "不适合",
};

export function isFitLevel(value: string): value is FitLevel {
  return (
    value === "fit" || value === "pending" || value === "caution" || value === "unfit"
  );
}

// Muse 适配初筛 for an uninstalled catalog entry. The panel has no
// per-skill dependency manifest, so this is a transparent rule screen
// over the signals it does have: the entry's skill form (a skill
// inside a collection carries a SKILL.md by construction; a
// standalone repo may be a whole system with no skill form — until
// its detail is opened and the repo itself is checked live, which
// turns "standalone" into "confirmed" or "missing"), the source
// safety rating, category, and dependency words in the
// name/description (cloud-runnable toolchain vs GPU / paid API /
// desktop app / real device). It is a first screen for browsing, not
// a per-skill audit: the detail view says so, and install still
// audits first. An installed claim overrides the result to 适合.
// An unchecked standalone repo whose verdict actually depends on
// the SKILL.md check screens 待确认, not 谨慎 — nobody has looked at
// the repo yet, so claiming 谨慎 would be a verdict without the
// check. Verdicts the check cannot change (a CAUTION safety rating
// caps at 谨慎 either way; a GPU/private-key hard blocker is 不适合
// either way) keep their level with the reason stated.
export type SkillForm = "subdir" | "standalone" | "confirmed" | "missing";
const STANDALONE_UNCHECKED_REASON =
  "独立仓库，还没查有没有 SKILL.md（展开详情会现查仓库）";
const FIT_TEXT_CATEGORIES = new Set([
  "writing", "document-processing", "spreadsheet-processing",
  "presentation-processing", "research", "marketing", "seo",
  "social-media", "video", "animation", "design", "graphic-design",
  "creative-design", "productivity", "education", "data",
  "data-science", "analytics", "business", "business-marketing",
  "ecommerce", "communication", "knowledge-management", "media",
  "audio", "images", "everyday-assistant", "lifestyle", "career",
  "career-jobs", "legal", "finance", "accounting", "sales",
  "customer-support", "project-management", "product",
  "market-research", "content", "脚本与学习", "讲解科普", "故事与动画",
  "短视频与口播", "产品宣传与演示", "剪辑与后期", "动效与 logo",
  "音乐视频", "数字人",
  // agent-skills-hub skill categories + Composio section headings.
  "claude-skill", "codex-skill", "ai-skill",
  "document processing", "data & analysis", "business & marketing",
  "communication & writing", "creative & media",
  "productivity & organization", "collaboration & project management",
  "assistive technology",
  // Quality sources: official/curated sections and office plugin
  // categories are text/workflow skills by construction.
  "official-skills", "curated-skills", "agent-skills",
  "document-skills", "example-skills", "academy-guide",
  "discernment-nudge", "enterprise-search", "product-management",
  "bio-research", "small-business", "pdf-viewer", "brand-voice",
  "sales", "finance", "legal", "marketing", "data", "design",
  "productivity", "customer-support", "human-resources",
  "operations", "vector databases", "productivity and collaboration",
  "context engineering", "specialized domains",
  // Local X热门Skill categories (连接/高权限 deliberately absent:
  // those need local/account access, not plain cloud text work).
  "x/信息获取", "学习/管理", "视频/短剧", "设计", "通用/开发",
]);

export function museFitCatalog(
  form: SkillForm,
  safetyRaw: string,
  category: string,
  rawText: string,
  skillMdPath = "",
): { level: FitLevel; reasons: string[] } {
  // Strip negations so "无需付费 / no API key" never trips the
  // paid-dependency patterns below.
  const text = rawText
    .toLowerCase()
    .replace(
      /无需付费|不用付费|不需要付费|免费使用|no api key|without an? api key|无需 ?api|不需要 ?api|no gpu|无需 ?gpu|不需要 ?gpu|no subscription/g,
      " ",
    );
  const safety = safetyRaw.trim().toUpperCase();
  if (
    safety.includes("CRITICAL") ||
    safety.includes("OFFENSIVE") ||
    safety.includes("UNSAFE") ||
    safety.includes("REJECT")
  ) {
    return { level: "unfit", reasons: ["安全评级为高风险"] };
  }

  let score = 0;
  const reasons: string[] = [];
  if (form === "subdir") {
    score += 2;
    reasons.push("清单收录的 skill，带 SKILL.md 说明书");
  } else if (form === "confirmed") {
    score += 2;
    reasons.push(
      skillMdPath && skillMdPath !== "SKILL.md"
        ? `已查仓库：带 SKILL.md（${skillMdPath}）`
        : "已查仓库：带 SKILL.md 说明书",
    );
  } else if (form === "missing") {
    reasons.push("已查仓库：根目录等常见位置没找到 SKILL.md，可能是整套系统");
  } else {
    reasons.push(STANDALONE_UNCHECKED_REASON);
  }
  if (safety === "SAFE") {
    score += 1;
    reasons.push("安全评级：安全");
  }
  if (FIT_TEXT_CATEGORIES.has(category.trim().toLowerCase())) {
    score += 1;
    reasons.push("文本/代码类，云端能跑");
  }
  if (
    /ffmpeg|hyperframes|remotion|html|css|svg|markdown|提示词|prompt|文案|代码动画|逐字稿|字幕/.test(
      text,
    )
  ) {
    score += 1;
    reasons.push("依赖是云端可跑的工具链（ffmpeg / 代码动画 / 文本）");
  }

  // Hard blockers: needs hardware, a desktop GUI, a real device, a
  // wallet secret, or a paid service to do its core job.
  const blockers: [RegExp, string][] = [
    [/\bgpu\b|cuda|nvidia|显存|comfyui|ollama|本地(大)?模型|local (llm|model)|stable diffusion/, "依赖 GPU / 本地模型，云端跑不了"],
    [/桌面(应用|app|程序)|desktop app|electron|图形界面应用|gui 应用/, "桌面应用形态，云端跑不了"],
    [/\bunity\b|unreal engine|虚幻引擎/, "游戏引擎桌面环境，云端跑不了"],
    [/windows only|仅支持 ?windows|macos only|仅支持 ?mac|真机|硬件设备|树莓派|raspberry|arduino|嵌入式/, "依赖特定系统 / 真机 / 硬件"],
    [/私钥|private key|助记词|seed phrase/, "涉及钱包私钥，风险高"],
    [/付费订阅|subscription required|requires a paid|paid api|付费 ?api|需要充值|credits required|按量付费/, "核心功能要付费接口"],
  ];
  let blockerHit = false;
  for (const [re, why] of blockers) {
    if (re.test(text)) {
      blockerHit = true;
      score -= 3;
      reasons.unshift(why);
    }
  }
  // Soft blockers: usable only with extra setup or confirmation.
  const soft: [RegExp, string][] = [
    [/api key|apikey|api 密钥|access token|访问令牌/, "需要自备 API Key"],
    [/浏览器自动化|browser automation|playwright|puppeteer|selenium/, "浏览器自动化，登录态要另行处理"],
    [/非商用|non-?commercial|cc by-nc|仅供个人|personal use only/, "许可限制商用"],
    [/docker|kubernetes|部署到服务器|自建服务器/, "要部署/容器环境"],
  ];
  let softHit = false;
  for (const [re, why] of soft) {
    if (re.test(text)) {
      softHit = true;
      score -= 2;
      reasons.unshift(why);
    }
  }
  const cat = category.trim().toLowerCase();
  if (cat === "desktop" || cat === "embedded-systems") {
    blockerHit = true;
    score -= 3;
    reasons.unshift("分类是桌面/嵌入式，云端跑不了");
  } else if (
    cat === "mobile" || cat === "mobile-testing" || cat === "blockchain" ||
    cat === "containers" || cat === "devops" || cat === "game-development" ||
    cat === "3d-modeling" || cat === "cloud" || cat === "cloud-testing" ||
    cat === "mcp-server"
  ) {
    score -= 1;
    reasons.unshift("分类偏设备/部署环境，云端适配要确认");
  }

  let level: FitLevel = score >= 1 ? "fit" : score <= -2 ? "unfit" : "caution";
  // A hard blocker screens 不适合 no matter how many positives the
  // entry also has. Caps: a caution safety rating, a soft blocker,
  // or an unconfirmed skill form never screens as plain 适合.
  if (blockerHit) level = "unfit";
  if (level === "fit" && safety === "CAUTION") {
    level = "caution";
  }
  // A CAUTION safety rating is often the whole reason a verdict is
  // already determined before the SKILL.md check; always state it,
  // or the card reads 谨慎 with only "还没查" as the explanation.
  if (safety === "CAUTION" && level !== "unfit") {
    reasons.unshift("安全评级：谨慎");
  }
  if (level === "fit" && softHit) level = "caution";
  // Only a confirmed skill form screens as plain 适合： a collection
  // subdirectory by construction, or a standalone repo whose
  // SKILL.md the live check actually found.
  if (level === "fit" && form !== "subdir" && form !== "confirmed") {
    level = "caution";
  }
  if (!reasons.length) reasons.push("简介里没有明显的依赖信号，装前审计确认");
  // Unchecked standalone repo: if the SKILL.md check could still
  // move the verdict （查到带说明书 → 适合，查不到 → 谨慎）, the
  // honest label until someone looks is 待确认. If both outcomes
  // land on the same level, that verdict is already determined by
  // the other signals and stands as-is.
  if (form === "standalone") {
    const ifConfirmed = museFitCatalog(
      "confirmed",
      safetyRaw,
      category,
      rawText,
      skillMdPath,
    ).level;
    const ifMissing = museFitCatalog(
      "missing",
      safetyRaw,
      category,
      rawText,
      skillMdPath,
    ).level;
    if (ifConfirmed !== ifMissing) {
      return {
        level: "pending",
        reasons: [
          "独立仓库还没查有没有 SKILL.md，展开详情现查仓库，查完再判适合还是谨慎",
          ...reasons.filter((r) => r !== STANDALONE_UNCHECKED_REASON),
        ].slice(0, 3),
      };
    }
  }
  return { level, reasons: reasons.slice(0, 3) };
}

export type CatalogEntryLike = {
  fullName: string;
  repoName: string;
  url: string;
  description: string;
  category: string;
  safety: string;
  // Extra search keywords the source itself publishes (agent-skills-hub
  // ships Chinese search words + tags per entry), folded into the
  // search blob so Chinese queries match before any translation.
  searchExtra?: string;
  // Live SKILL.md check outcome carried over a resync (see
  // checkSkillMd): path found, or checked-at with empty path.
  skillMdPath?: string;
  skillMdCheckedAt?: Date | null;
};

// The entry's skill form for the fit screen. officialskills.sh links
// are VoltAgent's unresolved official skill pages — still a skill
// inside a collection, not a standalone repo.
export function skillFormOf(entry: {
  url: string;
  skillMdPath?: string;
  skillMdCheckedAt?: Date | null;
}): SkillForm {
  if (entry.url.includes("/tree/") || entry.url.includes("officialskills.sh/")) {
    return "subdir";
  }
  if (entry.skillMdCheckedAt) return entry.skillMdPath ? "confirmed" : "missing";
  return "standalone";
}

function fitTextOf(
  entry: CatalogEntryLike,
  catLabel: string,
  descriptionZh: string,
): string {
  return [
    entry.repoName,
    entry.fullName,
    entry.category,
    catLabel,
    entry.description,
    descriptionZh,
  ].join(" ");
}

// Precomputed query-index fields for one catalog row. Search blob
// mirrors the old client haystack: name, fullName, category + Chinese
// label, description + translation, fit label （搜「muse适配适合」).
export function catalogIndexFields(entry: CatalogEntryLike, descriptionZh: string) {
  const catLabel = entry.category ? categoryLabel(entry.category) : "";
  const fitText = fitTextOf(entry, catLabel, descriptionZh);
  const form = skillFormOf(entry);
  const fit = museFitCatalog(
    form,
    entry.safety,
    entry.category,
    fitText,
    entry.skillMdPath ?? "",
  );
  return {
    fitLevel: fit.level,
    fitReasons: JSON.stringify(fit.reasons),
    catLabel,
    searchText:
      `${fitText} ${entry.searchExtra ?? ""} muse适配${FIT_LABEL[fit.level]}${form === "confirmed" ? " 带skill.md 已确认skill" : ""}`.toLowerCase(),
    descNeedsZh: needsZh(entry.description) ? 1 : 0,
  };
}

// Refit one stored row after its live SKILL.md check lands, without
// rebuilding the search blob from scratch (that would drop the
// source's searchExtra keywords and any appended translation): only
// the fit level/reasons change, plus the fit-label token inside the
// blob. Duplicate listings of the same skill refit from their own
// category/safety/description, so each source view stays consistent.
export function skillMdRefitFields(
  row: typeof schema.catalogEntries.$inferSelect,
  skillMdPath: string,
): { fitLevel: FitLevel; fitReasons: string; searchText: string } {
  const fit = museFitCatalog(
    skillMdPath ? "confirmed" : "missing",
    row.safety,
    row.category,
    fitTextOf(row, row.catLabel, row.descriptionZh),
    skillMdPath,
  );
  let searchText = row.searchText.replace(
    /muse适配(适合|待确认|谨慎|不适合)/,
    `muse适配${FIT_LABEL[fit.level]}`,
  );
  if (skillMdPath && !searchText.includes("带skill.md")) {
    searchText += " 带skill.md 已确认skill";
  }
  return {
    fitLevel: fit.level,
    fitReasons: JSON.stringify(fit.reasons),
    searchText,
  };
}

// Installed-claim assignment, replicating the old client merge: a
// catalog entry claims an installed skill when its URL equals the
// skill's recorded source URL or its repo name equals the folder /
// name; entries are considered in stars order and each installed
// skill is claimed at most once (duplicate listings of an installed
// skill stay 未安装）. Only candidate rows (name/URL matches against
// the ~150 installed skills) are touched, so this stays cheap no
// matter how large the catalog grows.
export async function recomputeClaims(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const installed = await db
    .select()
    .from(schema.installedSkills)
    .orderBy(asc(schema.installedSkills.sourceType), asc(schema.installedSkills.folder));
  const assignments = new Map<number, number>();
  const assignmentKeys = new Map<number, string>();
  if (installed.length) {
    const byFolder = new Map<string, (typeof installed)[number]>();
    const byUrl = new Map<string, (typeof installed)[number]>();
    for (const s of installed) {
      byFolder.set(s.folder.toLowerCase(), s);
      byFolder.set(s.name.toLowerCase(), s);
      if (s.sourceUrl) byUrl.set(s.sourceUrl.toLowerCase().replace(/\/$/, ""), s);
    }
    const nameKeys = [...byFolder.keys()];
    const urlKeys = [...byUrl.keys()];
    const candidates = await db
      .select({
        id: schema.catalogEntries.id,
        repoName: schema.catalogEntries.repoName,
        fullName: schema.catalogEntries.fullName,
        url: schema.catalogEntries.url,
      })
      .from(schema.catalogEntries)
      .where(
        sql`lower(${schema.catalogEntries.repoName}) IN (${sql.join(
          nameKeys.map((k) => sql`${k}`),
          sql`, `,
        )})${urlKeys.length ? sql` OR lower(rtrim(${schema.catalogEntries.url}, '/')) IN (${sql.join(urlKeys.map((k) => sql`${k}`), sql`, `)})` : sql``}`,
      )
      .orderBy(sql`${schema.catalogEntries.starsNum} DESC`, asc(schema.catalogEntries.id));
    const claimed = new Set<number>();
    for (const c of candidates) {
      const inst =
        byUrl.get(c.url.toLowerCase().replace(/\/$/, "")) ??
        byFolder.get(c.repoName.toLowerCase());
      if (!inst || claimed.has(inst.id)) continue;
      claimed.add(inst.id);
      assignments.set(c.id, inst.id);
      assignmentKeys.set(c.id, c.fullName.toLowerCase());
    }
  }
  const current = await db
    .select({
      id: schema.catalogEntries.id,
      installedId: schema.catalogEntries.installedId,
      fullName: schema.catalogEntries.fullName,
    })
    .from(schema.catalogEntries)
    .where(sql`${schema.catalogEntries.installedId} IS NOT NULL`);
  const currentById = new Map(current.map((r) => [r.id, r.installedId]));
  const statements: BatchItem<"sqlite">[] = [];
  const changedKeys = new Set<string>();
  for (const row of current) {
    const want = assignments.get(row.id) ?? null;
    if (want !== row.installedId) {
      changedKeys.add(row.fullName.toLowerCase());
      statements.push(
        db
          .update(schema.catalogEntries)
          .set({ installedId: want })
          .where(eq(schema.catalogEntries.id, row.id)),
      );
    }
  }
  for (const [catalogId, installedId] of assignments) {
    if (!currentById.has(catalogId)) {
      const key = assignmentKeys.get(catalogId);
      if (key) changedKeys.add(key);
      statements.push(
        db
          .update(schema.catalogEntries)
          .set({ installedId })
          .where(eq(schema.catalogEntries.id, catalogId)),
      );
    }
  }
  for (let i = 0; i < statements.length; i += 200) {
    const chunk = statements.slice(i, i + 200);
    const [first, ...rest] = chunk;
    if (first) await db.batch([first, ...rest]);
  }
  // A claim change can move which duplicate row represents the
  // skill in the unified list (the claimed row always represents).
  if (changedKeys.size) await recomputePrimary(ctx, [...changedKeys]);
  await bumpDataVersion(ctx);
}

// Representative priority when several sources list the same skill
// (same lower(full_name)): official sources first, then curated
// lists, then bulk indexes. The hub's 61k public index is the
// long-tail fallback, never the face of a skill a curated source
// also lists. Unknown (user-added) sources sit between curated and
// bulk.
const SOURCE_PRIORITY: Record<string, number> = {
  "anthropics/skills": 10,
  "anthropics/knowledge-work-plugins": 11,
  "github/awesome-copilot": 12,
  "hesreallyhim/awesome-claude-code": 20,
  "voltagent/awesome-agent-skills": 21,
  // Local X热门Skill list: curated hot picks with Chinese
  // descriptions, so it faces a duplicate over the bulk lists.
  "x热门skill（本地）": 25,
  "composiohq/awesome-claude-skills": 30,
  "zhuyansen/awesome-claude-video-skills": 31,
  "sickn33/agentic-awesome-skills": 40,
  "aicodedecode/awesome-muse-skills": 41,
  "zhuyansen/agent-skills-hub": 50,
};

export function sourcePriority(ownerRepo: string): number {
  return SOURCE_PRIORITY[ownerRepo.toLowerCase()] ?? 35;
}

// Cross-source dedup maintenance: exactly one row per
// lower(full_name) is_primary — the card the unified list shows.
// Same name alone is NOT a duplicate (535 distinct repos are named
// "skills"); same owner/repo[/path] is. With keys, only those
// groups are re-picked (sync/add/remove/inventory pass the keys
// they touched, so this stays point lookups on the full_name index
// at any catalog size); without keys it re-picks every duplicate
// group plus every currently-demoted row (one-time backfill and
// the daily safety pass — a grouped scan, ~0.5s at 70k rows, never
// on the panel-open path once the dedup flag is set).
export async function recomputePrimary(
  ctx: Ctx,
  keys?: string[],
): Promise<{ changed: number }> {
  const db = ctx.db<typeof schema>();
  let groupKeys: string[];
  if (keys) {
    groupKeys = [...new Set(keys.map((k) => k.toLowerCase()).filter(Boolean))];
  } else {
    const dupRows = (await db.all(
      sql`SELECT lower(full_name) AS k FROM catalog_entries
          GROUP BY k HAVING COUNT(*) > 1`,
    )) as { k: string }[];
    const demoted = await db
      .select({ fullName: schema.catalogEntries.fullName })
      .from(schema.catalogEntries)
      .where(eq(schema.catalogEntries.isPrimary, 0));
    groupKeys = [
      ...new Set([
        ...dupRows.map((r) => r.k),
        ...demoted.map((r) => r.fullName.toLowerCase()),
      ]),
    ];
  }
  if (!groupKeys.length) return { changed: 0 };
  const sourceRows = await db
    .select({ id: schema.sources.id, ownerRepo: schema.sources.ownerRepo })
    .from(schema.sources);
  const priorityBySource = new Map(
    sourceRows.map((s) => [s.id, sourcePriority(s.ownerRepo)]),
  );
  type Row = {
    id: number;
    fullName: string;
    sourceId: number;
    installedId: number | null;
    safety: string;
    descriptionZh: string;
    starsNum: number;
    description: string;
    isPrimary: number;
  };
  const statements: BatchItem<"sqlite">[] = [];
  for (let i = 0; i < groupKeys.length; i += 200) {
    const chunk = groupKeys.slice(i, i + 200);
    const rows = (await db
      .select({
        id: schema.catalogEntries.id,
        fullName: schema.catalogEntries.fullName,
        sourceId: schema.catalogEntries.sourceId,
        installedId: schema.catalogEntries.installedId,
        safety: schema.catalogEntries.safety,
        descriptionZh: schema.catalogEntries.descriptionZh,
        starsNum: schema.catalogEntries.starsNum,
        description: schema.catalogEntries.description,
        isPrimary: schema.catalogEntries.isPrimary,
      })
      .from(schema.catalogEntries)
      .where(
        sql`lower(${schema.catalogEntries.fullName}) IN (${sql.join(
          chunk.map((k) => sql`${k}`),
          sql`, `,
        )})`,
      )) as Row[];
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const k = r.fullName.toLowerCase();
      const g = groups.get(k) ?? [];
      g.push(r);
      groups.set(k, g);
    }
    for (const group of groups.values()) {
      const ranked = [...group].sort(
        (a, b) =>
          Number(b.installedId !== null) - Number(a.installedId !== null) ||
          (priorityBySource.get(a.sourceId) ?? 35) -
            (priorityBySource.get(b.sourceId) ?? 35) ||
          Number(b.safety !== "") - Number(a.safety !== "") ||
          Number(b.descriptionZh !== "") - Number(a.descriptionZh !== "") ||
          b.starsNum - a.starsNum ||
          b.description.length - a.description.length ||
          a.id - b.id,
      );
      const primaryId = ranked[0]?.id;
      for (const r of group) {
        const want = r.id === primaryId ? 1 : 0;
        if (r.isPrimary !== want) {
          statements.push(
            db
              .update(schema.catalogEntries)
              .set({ isPrimary: want })
              .where(eq(schema.catalogEntries.id, r.id)),
          );
        }
      }
    }
  }
  for (let i = 0; i < statements.length; i += 200) {
    const chunk = statements.slice(i, i + 200);
    const [first, ...rest] = chunk;
    if (first) await db.batch([first, ...rest]);
  }
  if (statements.length) await bumpDataVersion(ctx);
  return { changed: statements.length };
}

// One-time backfill of the index columns for rows stored before the
// pagination refactor (fit_level '' marks them), then claims. New
// rows are indexed at store time, so after the flag is set this is a
// no-op; called lazily from the panel queries and once post-submit.
// The wrapper also runs the one-time 待确认 refit below.
export async function ensureCatalogIndex(
  ctx: Ctx,
  knownMeta?: Record<string, string>,
): Promise<{ backfilled: number }> {
  const meta = knownMeta ?? (await getMeta(ctx));
  const result = await ensureCatalogIndexInner(ctx, meta);
  await ensureFitPending(ctx, meta, "fit_pending_v2", false);
  // Migration 0014 cleared "missing" SKILL.md check stamps (the probe
  // gained the plugin layout, so old missing verdicts are stale);
  // refit just those rows — identified by their stored reason —
  // back to the unchecked screen （待确认 where the recheck can still
  // move the verdict) instead of leaving them 谨慎 on a dead check.
  await ensureFitPending(ctx, meta, "fit_pending_v3", true);
  return result;
}

async function ensureCatalogIndexInner(
  ctx: Ctx,
  meta: Record<string, string>,
): Promise<{ backfilled: number }> {
  if (meta["catalog_index_v1"] === "1") {
    // Cross-source dedup backfill (is_primary, migration 0010): one
    // full re-pick for rows stored before dedup existed. Skipped
    // while a source sync is importing — the sync's own incremental
    // re-pick plus the post-submit ensure cover it, and a grouped
    // scan against chunk inserts is what hung the panel before.
    if (meta["catalog_dedup_v1"] !== "1") {
      let syncActive = false;
      try {
        const progress = meta["sync_progress"]
          ? (JSON.parse(meta["sync_progress"]) as { startedAt?: string })
          : null;
        syncActive =
          !!progress?.startedAt &&
          Date.now() - new Date(progress.startedAt).getTime() < 15 * 60_000;
      } catch {
        syncActive = false;
      }
      if (!syncActive) {
        await recomputePrimary(ctx);
        await setMeta(ctx, "catalog_dedup_v1", "1");
      }
    }
    return { backfilled: 0 };
  }
  const db = ctx.db<typeof schema>();
  let backfilled = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(schema.catalogEntries)
      .where(eq(schema.catalogEntries.fitLevel, ""))
      .limit(500);
    if (!rows.length) break;
    const statements: BatchItem<"sqlite">[] = rows.map((r) =>
      db
        .update(schema.catalogEntries)
        .set(catalogIndexFields(r, r.descriptionZh))
        .where(eq(schema.catalogEntries.id, r.id)),
    );
    for (let i = 0; i < statements.length; i += 200) {
      const chunk = statements.slice(i, i + 200);
      const [first, ...rest] = chunk;
      if (first) await db.batch([first, ...rest]);
    }
    backfilled += rows.length;
    if (rows.length < 500) break;
  }
  await recomputeClaims(ctx);
  await recomputePrimary(ctx);
  await setMeta(ctx, "catalog_index_v1", "1");
  await setMeta(ctx, "catalog_dedup_v1", "1");
  return { backfilled };
}

// One-time refit for rows stored before the 待确认 level existed:
// an unchecked standalone repo used to screen 谨慎 purely because
// nobody had looked for its SKILL.md. Recompute those rows with the
// current screen (verdicts the check cannot change keep their level;
// only the reason wording refreshes). New rows are screened at store
// time, so after the flag this is a no-op. Skipped while a source
// import is running — rows landing then already use the new screen,
// and the next panel open after the import picks this up.
async function ensureFitPending(
  ctx: Ctx,
  meta: Record<string, string>,
  flag: string,
  formerMissingOnly: boolean,
): Promise<void> {
  if (meta[flag] === "1") return;
  const importActive = (key: string, freshMs: number): boolean => {
    try {
      const progress = meta[key]
        ? (JSON.parse(meta[key]) as { startedAt?: string; updatedAt?: string })
        : null;
      const stamp = progress?.updatedAt ?? progress?.startedAt;
      return !!stamp && Date.now() - new Date(stamp).getTime() < freshMs;
    } catch {
      return false;
    }
  };
  if (
    importActive("sync_progress", 15 * 60_000) ||
    importActive("bootstrap_progress", 5 * 60_000)
  ) {
    return;
  }
  const db = ctx.db<typeof schema>();
  const c = schema.catalogEntries;
  let changed = 0;
  let lastId = 0;
  for (;;) {
    const rows = await db
      .select({
        id: c.id,
        fullName: c.fullName,
        repoName: c.repoName,
        url: c.url,
        description: c.description,
        descriptionZh: c.descriptionZh,
        category: c.category,
        catLabel: c.catLabel,
        safety: c.safety,
        fitLevel: c.fitLevel,
        fitReasons: c.fitReasons,
      })
      .from(c)
      .where(
        sql`${c.id} > ${lastId}
          AND ${c.skillMdCheckedAt} IS NULL
          AND ${c.fitLevel} <> ''
          AND instr(${c.url}, '/tree/') = 0
          AND instr(${c.url}, 'officialskills.sh/') = 0
          ${formerMissingOnly ? sql`AND instr(${c.fitReasons}, '已查仓库：根目录等常见位置没找到') > 0` : sql``}`,
      )
      .orderBy(asc(c.id))
      .limit(5000);
    if (!rows.length) break;
    lastId = rows[rows.length - 1]?.id ?? lastId;
    // Group identical outcomes so tens of thousands of rows update
    // in a few hundred statements, not one write per row. The
    // search blob's fit token swaps in SQL, preserving the source
    // keywords and appended translations already in the blob.
    const groups = new Map<
      string,
      { level: FitLevel; reasons: string; oldLevel: string; ids: number[] }
    >();
    for (const row of rows) {
      const fit = museFitCatalog(
        "standalone",
        row.safety,
        row.category,
        fitTextOf(row, row.catLabel, row.descriptionZh),
      );
      const reasons = JSON.stringify(fit.reasons);
      if (fit.level === row.fitLevel && reasons === row.fitReasons) continue;
      const key = `${row.fitLevel}\n${fit.level}\n${reasons}`;
      const group = groups.get(key) ?? {
        level: fit.level,
        reasons,
        oldLevel: row.fitLevel,
        ids: [],
      };
      group.ids.push(row.id);
      groups.set(key, group);
      changed++;
    }
    const statements: BatchItem<"sqlite">[] = [];
    for (const group of groups.values()) {
      const oldToken = isFitLevel(group.oldLevel)
        ? `muse适配${FIT_LABEL[group.oldLevel]}`
        : "";
      const newToken = `muse适配${FIT_LABEL[group.level]}`;
      for (let i = 0; i < group.ids.length; i += 500) {
        statements.push(
          db
            .update(c)
            .set({
              fitLevel: group.level,
              fitReasons: group.reasons,
              ...(oldToken && oldToken !== newToken
                ? {
                    searchText: sql`replace(${c.searchText}, ${oldToken}, ${newToken})`,
                  }
                : {}),
            })
            .where(inArray(c.id, group.ids.slice(i, i + 500))),
        );
      }
    }
    for (let i = 0; i < statements.length; i += 200) {
      const chunk = statements.slice(i, i + 200);
      const [first, ...rest] = chunk;
      if (first) await db.batch([first, ...rest]);
    }
    if (rows.length < 5000) break;
    // Let panel queries interleave with the scan on a big catalog.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (changed) await bumpDataVersion(ctx);
  await setMeta(ctx, flag, "1");
}

// ---------- Unified item view (catalog ∪ unclaimed installed) ----------

// 星数优先 ranks by the star number the card displays, so the
// visible order always matches the visible numbers, top to bottom:
// an installed skill by its resolved stars (own repo, or its source
// collection labeled 源仓库）, a standalone catalog repo by its own
// stars, and a subdirectory entry by the 源仓库 stars its card
// shows — whether that is the list source's own repo or a cross-repo
// parent whose stars were fetched onto the entry (Composio's README
// links sanjay3290/ai-skills/tree/…/imagen). An earlier anti-flood
// tier ranked uninstalled subdirectory entries below every card with
// a count of its own, so a fresh account's 适合 list opened with an
// installed ★ 0 above 源仓库 ★ 82.5k cards — the user read that as
// broken sorting, correctly: whatever the rationale, numbers on
// screen must descend. The 源仓库 label is what distinguishes a
// collection's stars from a skill's own. Unknown/unchecked stars
// rank last (-1); a catalog starsNum of 0 only counts once starsText
// shows it was actually looked up.
// Encoded as the rank_stars / source_stars expressions below.
const SOURCE_STARS_EXPR = sql`CASE WHEN instr(c.url, '/tree/') > 0
  AND substr(lower(c.url), 1, 19 + length(s.owner_repo)) = 'https://github.com/' || lower(s.owner_repo)
  AND substr(lower(c.url), 20 + length(s.owner_repo), 6) = '/tree/'
  THEN coalesce(s.stars_num, 0) ELSE 0 END`;
// The 源仓库 star number a subdirectory card displays, whichever
// repo it belongs to: the list source's own repo, or the cross-repo
// parent whose stars were fetched onto the entry.
const DISPLAYED_SOURCE_STARS_EXPR = sql`max(${SOURCE_STARS_EXPR},
  CASE WHEN instr(c.url, '/tree/') > 0 AND c.stars_text <> ''
    THEN c.stars_num ELSE 0 END)`;

export type TabId = "all" | "installed" | "uninstalled" | "want";

export type ItemQuery = {
  tab: TabId;
  q: string;
  category: string;
  source: string;
  fit: string;
  sort: "stars" | "name";
  offset: number;
  limit: number;
};

type PushFilters = Pick<ItemQuery, "tab" | "category" | "source" | "fit"> & {
  // Cross-source dedup: the unified list shows one representative
  // row per skill (is_primary). Filtering by one specific source
  // shows that source's full table instead — duplicates included —
  // so a source can be browsed as published. filterCounts passes
  // dedupe:false and applies the rule per facet in JS.
  dedupe?: boolean;
  // Lowercased search term: pushed into the catalog branch as a
  // search_text prefilter (see branchConditions).
  searchQ?: string;
  // Mark keys carrying a note: the only unclaimed rows whose search
  // blob can match outside search_text (the note is folded in).
  noteKeys?: string[];
  // 想装 mark keys for the want tab, loaded by the caller so the
  // branch can seek the lower(full_name) index per key instead of
  // scanning the catalog against an IN-subquery.
  wantKeys?: string[];
};

function dedupeApplies(push: PushFilters): boolean {
  if (push.dedupe !== undefined) return push.dedupe;
  return !(push.source && push.source !== "custom" && push.source !== "system");
}

// Branch-level equivalents of the outer filterConditions() test, so
// SQLite seeks the covering index (catalog_list_idx, migration
// 0009) instead of scanning the whole ~70k-row union and filtering
// computed columns: the 已安装 tab touches the ~50 claimed catalog
// rows, not every row, and no tab pays for the wide catalog table
// (descriptions / search text) when it only needs list columns.
// These must stay exact equivalents of the outer conditions for
// their branch — queryItems also uses them for the total count.
function branchConditions(push: PushFilters): {
  catalog: SQL[];
  installed: SQL[];
} {
  const catalog: SQL[] = [];
  const installed: SQL[] = [];
  if (dedupeApplies(push)) catalog.push(sql`c.is_primary = 1`);
  if (push.tab === "installed") {
    catalog.push(sql`c.installed_id IS NOT NULL`);
  } else if (push.tab === "uninstalled") {
    catalog.push(sql`c.installed_id IS NULL`);
    installed.push(sql`0`);
  } else if (push.tab === "want") {
    // is_want requires an unclaimed row, which makes the m2 (folder)
    // mark join dead, so the want test is exactly a mark on the
    // catalog full_name. With the keys loaded, IN (params) seeks the
    // lower(full_name) index per key; the IN-subquery form scans the
    // whole catalog (the planner will not drive from user_marks).
    if (push.wantKeys) {
      if (push.wantKeys.length) {
        catalog.push(sql`c.installed_id IS NULL AND lower(c.full_name) IN (${sql.join(
          push.wantKeys.map((k) => sql`${k}`),
          sql`, `,
        )})`);
      } else {
        catalog.push(sql`0`);
      }
    } else {
      catalog.push(sql`c.installed_id IS NULL AND lower(c.full_name) IN
        (SELECT mark_key FROM user_marks WHERE want_install = 1 OR starred = 1)`);
    }
    installed.push(sql`0`);
  }
  if (push.searchQ) {
    // Search prefilter: a catalog row's search blob is search_text
    // plus extras that only exist for claimed rows (installed intro /
    // source / memory / fit tokens) and note-marked rows (the note).
    // Every other row can only match inside search_text, so the
    // branch skips building blobs and star expressions for the ~71k
    // non-matching rows; the outer blob LIKE stays the exact test
    // for the candidates that pass.
    const pattern = `%${escapeLike(push.searchQ)}%`;
    const noteCond = push.noteKeys?.length
      ? sql` OR lower(c.full_name) IN (${sql.join(
          push.noteKeys.map((k) => sql`${k}`),
          sql`, `,
        )})`
      : sql``;
    catalog.push(
      sql`(c.search_text LIKE ${pattern} ESCAPE '\\' OR c.installed_id IS NOT NULL${noteCond})`,
    );
  }
  if (push.category) {
    catalog.push(sql`(c.category = ${push.category}
      OR (c.category = '' AND i.category = ${push.category}))`);
    installed.push(sql`i.category = ${push.category}`);
  }
  if (push.source === "custom" || push.source === "system") {
    catalog.push(sql`i.source_type = ${push.source}`);
    installed.push(sql`i.source_type = ${push.source}`);
  } else if (push.source) {
    const sourceId = Number(push.source);
    if (Number.isInteger(sourceId)) {
      catalog.push(sql`c.source_id = ${sourceId}`);
      installed.push(sql`0`);
    }
  }
  if (push.fit === "fit") {
    catalog.push(sql`(c.installed_id IS NOT NULL OR c.fit_level = 'fit')`);
  } else if (push.fit) {
    catalog.push(sql`c.installed_id IS NULL AND c.fit_level = ${push.fit}`);
    installed.push(sql`0`);
  }
  return { catalog, installed };
}

// The unified list view: catalog rows (claimed ones merged with
// their installed skill) UNION ALL installed skills no catalog row
// claims. Options keep each caller from paying for columns it never
// reads at 70k rows:
// - blob "search" builds the per-row search text (string concat over
//   the catalog), "suggest" only the name/category text, "none"
//   neither;
// - needWant=false (and no search blob, which carries the note)
//   skips the user_marks joins and reports is_want = 0 — only the
//   想装 tab and the aggregates read it;
// - push carries the tab/category/source/fit filters into each
//   branch (see branchConditions); the outer WHERE in
//   queryItems/filterCounts stays as the semantic definition on top.
// source_stars is computed once in the catalog branch's inner select
// and rank_stars derives from it — the displayed-源仓库 expression
// used to be evaluated three times per row.
function itemsUnion(
  opts: {
    blob?: "none" | "search" | "suggest";
    needWant?: boolean;
    push?: PushFilters;
  } = {},
): SQL {
  const blob = opts.blob ?? "none";
  const needMarks = (opts.needWant ?? false) || blob === "search";
  const branch = opts.push
    ? branchConditions(opts.push)
    : { catalog: [sql`c.is_primary = 1`], installed: [] as SQL[] };
  const catalogBlob =
    blob === "search"
      ? sql`c.search_text
          || ' ' || coalesce(lower(i.intro), '')
          || ' ' || coalesce(lower(i.intro_zh), '')
          || ' ' || coalesce(lower(i.source_url), '')
          || ' ' || coalesce(lower(m1.note), lower(m2.note), '')
          || CASE WHEN i.source_origin = 'memory' THEN ' 来源 记忆 安装记录' ELSE '' END
          || CASE WHEN i.id IS NOT NULL THEN ' muse适配适合' ELSE '' END`
      : sql`''`;
  const catalogSuggest =
    blob === "suggest"
      ? sql`lower(c.repo_name || ' ' || c.full_name || ' ' || c.cat_label)`
      : sql`''`;
  const installedBlob =
    blob === "search"
      ? sql`lower(i.folder || ' ' || i.name || ' ' || i.category || ' ' || i.intro
          || ' ' || i.intro_zh || ' ' || i.source_url)
          || ' ' || coalesce(lower(m.note), '')
          || CASE WHEN i.source_origin = 'memory' THEN ' 来源 记忆 安装记录' ELSE '' END
          || ' muse适配适合'`
      : sql`''`;
  const installedSuggest =
    blob === "suggest"
      ? sql`lower(i.folder || ' ' || i.name || ' ' || i.category)`
      : sql`''`;
  const catalogWant = needMarks
    ? sql`CASE WHEN i.id IS NULL AND (coalesce(m1.want_install, m2.want_install, 0) = 1
        OR coalesce(m1.starred, m2.starred, 0) = 1) THEN 1 ELSE 0 END`
    : sql`0`;
  const catalogMarks = needMarks
    ? sql`LEFT JOIN user_marks m1 ON m1.mark_key = lower(c.full_name)
          LEFT JOIN user_marks m2 ON i.id IS NOT NULL AND m2.mark_key = lower(i.folder)`
    : sql``;
  const installedMarks = needMarks
    ? sql`LEFT JOIN user_marks m ON m.mark_key = lower(i.folder)`
    : sql``;
  const catalogWhere = branch.catalog.length
    ? sql`WHERE ${sql.join(branch.catalog, sql` AND `)}`
    : sql``;
  const installedWhere = branch.installed.length
    ? sql`AND ${sql.join(branch.installed, sql` AND `)}`
    : sql``;
  return sql`
    SELECT
      'catalog' AS kind,
      catalog_id,
      installed_id,
      item_key,
      name,
      CASE WHEN cat_category <> '' THEN cat_category ELSE coalesce(inst_category, '') END AS category,
      cat_label,
      CASE WHEN installed_id IS NOT NULL THEN 'fit' ELSE fit_level END AS fit,
      CASE WHEN installed_id IS NOT NULL THEN 1 ELSE 0 END AS is_installed,
      1 AS is_catalog,
      is_want,
      source_id,
      source_type,
      CASE
        WHEN inst_stars_text <> '' THEN inst_stars_num
        WHEN stars_text <> '' THEN stars_num
        WHEN source_stars > 0 THEN source_stars
        ELSE -1
      END AS rank_stars,
      source_stars,
      is_primary,
      search_blob,
      suggest_blob
    FROM (
      SELECT
        c.id AS catalog_id,
        c.is_primary AS is_primary,
        i.id AS installed_id,
        lower(c.full_name) AS item_key,
        c.repo_name AS name,
        c.category AS cat_category,
        i.category AS inst_category,
        c.cat_label AS cat_label,
        c.fit_level AS fit_level,
        ${catalogWant} AS is_want,
        c.source_id AS source_id,
        i.source_type AS source_type,
        coalesce(i.stars_text, '') AS inst_stars_text,
        coalesce(i.stars_num, 0) AS inst_stars_num,
        c.stars_text AS stars_text,
        c.stars_num AS stars_num,
        (${DISPLAYED_SOURCE_STARS_EXPR}) AS source_stars,
        ${catalogBlob} AS search_blob,
        ${catalogSuggest} AS suggest_blob
      FROM catalog_entries c
      LEFT JOIN installed_skills i ON i.id = c.installed_id
      LEFT JOIN sources s ON s.id = c.source_id
      ${catalogMarks}
      ${catalogWhere}
    )
    UNION ALL
    SELECT
      'installed' AS kind,
      NULL AS catalog_id,
      i.id AS installed_id,
      lower(i.folder) AS item_key,
      i.folder AS name,
      i.category AS category,
      '' AS cat_label,
      'fit' AS fit,
      1 AS is_installed,
      0 AS is_catalog,
      0 AS is_want,
      NULL AS source_id,
      i.source_type AS source_type,
      CASE WHEN i.stars_text <> '' THEN i.stars_num ELSE -1 END AS rank_stars,
      0 AS source_stars,
      1 AS is_primary,
      ${installedBlob} AS search_blob,
      ${installedSuggest} AS suggest_blob
    FROM installed_skills i
    ${installedMarks}
    WHERE NOT EXISTS (
      SELECT 1 FROM catalog_entries c2 WHERE c2.installed_id = i.id
    ) ${installedWhere}`;
}

export type PanelAggregates = {
  stats: {
    installed: number;
    custom: number;
    system: number;
    catalog: number;
    duplicatesMerged: number;
    uninstalled: number;
    want: number;
    fitUninstalled: Record<FitLevel, number>;
  };
  tabs: Record<
    TabId,
    {
      count: number;
      categories: { category: string; label: string; count: number }[];
      fit: Record<FitLevel, number>;
    }
  >;
};

const zhCollator = new Intl.Collator("zh-CN");

// Category / fit / tab counts, pre-aggregated in one grouped scan
// and cached in panel_meta until data_version moves. The client
// receives these few hundred numbers, never the catalog, so opening
// the category sheet costs nothing at any catalog size.
export async function getAggregates(
  ctx: Ctx,
  opts?: { serveStale?: boolean; meta?: Record<string, string> },
): Promise<PanelAggregates> {
  const meta = opts?.meta ?? (await getMeta(ctx));
  const version = meta["data_version"] ?? "0";
  // serveStale (a source sync is importing): hand back the cached
  // counts even if data_version moved, instead of running the grouped
  // scan and writing the cache while chunk inserts are landing — that
  // contention is what made opening the panel hang and then fail
  // during the 61k hub import. getPanel overlays live totals on top,
  // and the breakdowns catch up on the first open after the sync.
  if (
    meta["panel_aggregates"] &&
    (opts?.serveStale || meta["panel_agg_version"] === version)
  ) {
    try {
      const cached = JSON.parse(meta["panel_aggregates"]) as PanelAggregates;
      // Aggregates cached before cross-source dedup lack the field,
      // and ones cached before the 待确认 fit level lack its count;
      // recompute rather than serve counts that miss either.
      const cacheCurrent =
        typeof cached.stats?.duplicatesMerged === "number" &&
        typeof cached.stats?.fitUninstalled?.pending === "number";
      if (cacheCurrent) return cached;
      if (opts?.serveStale) {
        cached.stats.duplicatesMerged ??= 0;
        if (cached.stats.fitUninstalled) {
          cached.stats.fitUninstalled.pending ??= 0;
        }
        for (const tab of Object.values(cached.tabs ?? {})) {
          if (tab.fit) tab.fit.pending ??= 0;
        }
        return cached;
      }
    } catch {
      // fall through and recompute
    }
  }
  const db = ctx.db<typeof schema>();
  type GroupRow = {
    category: string;
    fit: string;
    is_installed: number;
    is_catalog: number;
    is_want: number;
    n: number;
  };
  const groups = (await db.all(
    sql`SELECT category, fit, is_installed, is_catalog, is_want, COUNT(*) AS n
        FROM (${itemsUnion({ needWant: true })}) GROUP BY category, fit, is_installed, is_catalog, is_want`,
  )) as GroupRow[];
  const installedRows = await db
    .select({ sourceType: schema.installedSkills.sourceType })
    .from(schema.installedSkills);
  const catalogCountRows = (await db.all(
    sql`SELECT COUNT(*) AS raw, coalesce(SUM(is_primary), 0) AS primary_n
        FROM catalog_entries`,
  )) as { raw: number; primary_n: number }[];

  const emptyFit = (): Record<FitLevel, number> => ({
    fit: 0,
    pending: 0,
    caution: 0,
    unfit: 0,
  });
  const tabDefs: Record<TabId, (g: GroupRow) => boolean> = {
    all: () => true,
    installed: (g) => g.is_installed === 1,
    uninstalled: (g) => g.is_catalog === 1 && g.is_installed === 0,
    want: (g) => g.is_want === 1,
  };
  const tabs = {} as PanelAggregates["tabs"];
  for (const tab of Object.keys(tabDefs) as TabId[]) {
    const inTab = tabDefs[tab];
    let count = 0;
    const fit = emptyFit();
    const catCounts = new Map<string, number>();
    for (const g of groups) {
      if (!inTab(g)) continue;
      count += g.n;
      if (isFitLevel(g.fit)) fit[g.fit] += g.n;
      if (g.category) catCounts.set(g.category, (catCounts.get(g.category) ?? 0) + g.n);
    }
    tabs[tab] = {
      count,
      fit,
      categories: [...catCounts.entries()]
        .map(([category, n]) => ({ category, label: categoryLabel(category), count: n }))
        .sort((a, b) => zhCollator.compare(a.label, b.label)),
    };
  }
  const fitUninstalled = emptyFit();
  let uninstalled = 0;
  let want = 0;
  for (const g of groups) {
    if (g.is_catalog === 1 && g.is_installed === 0) {
      uninstalled += g.n;
      if (isFitLevel(g.fit)) {
        fitUninstalled[g.fit] += g.n;
      }
    }
    if (g.is_want === 1) want += g.n;
  }
  const aggregates: PanelAggregates = {
    stats: {
      installed: installedRows.length,
      custom: installedRows.filter((r) => r.sourceType === "custom").length,
      system: installedRows.filter((r) => r.sourceType === "system").length,
      // Catalog headline counts distinct skills (representative
      // rows); duplicatesMerged is how many cross-source listings
      // were folded into them.
      catalog: catalogCountRows[0]?.primary_n ?? 0,
      duplicatesMerged:
        (catalogCountRows[0]?.raw ?? 0) - (catalogCountRows[0]?.primary_n ?? 0),
      uninstalled,
      want,
      fitUninstalled,
    },
    tabs,
  };
  await setMeta(ctx, "panel_aggregates", JSON.stringify(aggregates));
  await setMeta(ctx, "panel_agg_version", version);
  return aggregates;
}

function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function filterConditions(args: ItemQuery): SQL[] {
  const conds: SQL[] = [];
  if (args.tab === "installed") conds.push(sql`is_installed = 1`);
  else if (args.tab === "uninstalled") conds.push(sql`is_catalog = 1 AND is_installed = 0`);
  else if (args.tab === "want") conds.push(sql`is_want = 1`);
  if (args.category) conds.push(sql`category = ${args.category}`);
  if (args.source === "custom" || args.source === "system") {
    conds.push(sql`source_type = ${args.source}`);
  } else if (args.source) {
    const sourceId = Number(args.source);
    if (Number.isInteger(sourceId)) conds.push(sql`source_id = ${sourceId}`);
  }
  if (args.fit) conds.push(sql`fit = ${args.fit}`);
  const q = args.q.trim().toLowerCase();
  if (q) conds.push(sql`search_blob LIKE ${`%${escapeLike(q)}%`} ESCAPE '\\'`);
  return conds;
}

function whereClause(conds: SQL[]): SQL {
  return conds.length ? sql`WHERE ${sql.join(conds, sql` AND `)}` : sql``;
}

function pickDescription(candidates: (string | undefined)[]): string {
  const present = candidates.filter((c): c is string => !!c);
  return present.find((c) => !needsZh(c)) ?? present[0] ?? "";
}

function installedDto(s: typeof schema.installedSkills.$inferSelect) {
  let reasons: string[] = [];
  try {
    const parsed = JSON.parse(s.healthReasons) as unknown;
    if (Array.isArray(parsed)) reasons = parsed.map(String);
  } catch {
    reasons = [];
  }
  return {
    id: s.id,
    name: s.name,
    folder: s.folder,
    sourceType: s.sourceType,
    category: s.category,
    intro: s.intro,
    introZh: s.introZh,
    sourceUrl: s.sourceUrl,
    sourceOrigin: s.sourceOrigin,
    health: s.health,
    healthReasons: reasons,
    skillMdBytes: s.skillMdBytes,
    hasScripts: s.hasScripts === 1,
    hasReferences: s.hasReferences === 1,
    hasTemplates: s.hasTemplates === 1,
    mentionsKey: s.mentionsKey === 1,
    callExample: s.callExample,
    starsText: s.starsText,
    starsNum: s.starsNum,
    starsRepo: s.starsRepo,
    starsKind: s.starsKind,
    starsOrigin: s.starsOrigin,
    starsCheckedAt: s.starsCheckedAt ? s.starsCheckedAt.toISOString() : null,
  };
}

function catalogDto(c: typeof schema.catalogEntries.$inferSelect) {
  return {
    id: c.id,
    sourceId: c.sourceId,
    fullName: c.fullName,
    repoName: c.repoName,
    url: c.url,
    starsText: c.starsText,
    starsNum: c.starsNum,
    starsCheckedAt: c.starsCheckedAt ? c.starsCheckedAt.toISOString() : null,
    description: c.description,
    descriptionZh: c.descriptionZh,
    category: c.category,
    safety: c.safety,
    safetyUrl: c.safetyUrl,
    skillMdPath: c.skillMdPath,
    skillMdCheckedAt: c.skillMdCheckedAt ? c.skillMdCheckedAt.toISOString() : null,
  };
}

export type PanelItem = {
  key: string;
  name: string;
  fullName: string;
  url: string;
  category: string;
  catLabel: string;
  description: string;
  installed: ReturnType<typeof installedDto> | null;
  catalog: ReturnType<typeof catalogDto> | null;
  mark: { key: string; starred: boolean; wantInstall: boolean; note: string } | null;
  sourceStars: number;
  fit: FitLevel;
  fitReasons: string[];
  // Other sources listing this same skill (owner/repo), folded into
  // this one card by cross-source dedup; empty when listed once.
  alsoIn: string[];
};

// One page of the unified list: search / tab / category / source /
// fit filtering and 星数/名称 sorting all happen in SQL; only the
// page's rows are loaded in full and assembled into card DTOs. The
// filters are pushed into each union branch (branchConditions) so a
// tab switch seeks the covering index instead of scanning the whole
// catalog twice — this used to cost ~0.3–0.5s of SQL per switch at
// 70k rows, ~1ms for 已安装 and tens of ms for the big tabs now.
//
// tabCounts are faceted like the filter sheets: each tab's number
// reflects the current search/category/source/fit (every filter
// except the tab itself), so it is exactly how many rows switching
// to that tab would show, and the current tab's number equals the
// filtered total. They ride along with the page query so the tab
// bar and the list can never disagree.
export type TabCounts = Record<TabId, number>;

export async function queryItems(
  ctx: Ctx,
  args: ItemQuery,
): Promise<{ total: number; tabCounts: TabCounts; items: PanelItem[] }> {
  const db = ctx.db<typeof schema>();
  const where = whereClause(filterConditions(args));
  const order =
    args.sort === "stars"
      ? sql`ORDER BY rank_stars DESC, source_stars DESC, name COLLATE NOCASE ASC`
      : sql`ORDER BY name COLLATE NOCASE ASC`;
  type PageRow = { catalog_id: number | null; installed_id: number | null };
  const searching = args.q.trim().length > 0;
  // Mark keys for the want tab / search prefilter: one tiny table,
  // loaded only when a branch condition needs the keys as params.
  let wantKeys: string[] | undefined;
  let noteKeys: string[] | undefined;
  if (args.tab === "want" || searching) {
    const marks = await db
      .select({
        markKey: schema.userMarks.markKey,
        wantInstall: schema.userMarks.wantInstall,
        starred: schema.userMarks.starred,
        note: schema.userMarks.note,
      })
      .from(schema.userMarks);
    if (args.tab === "want") {
      wantKeys = marks
        .filter((m) => m.wantInstall === 1 || m.starred === 1)
        .map((m) => m.markKey);
    }
    if (searching) {
      noteKeys = marks.filter((m) => m.note !== "").map((m) => m.markKey);
    }
  }
  const union = itemsUnion({
    blob: searching ? "search" : "none",
    needWant: args.tab === "want",
    push: {
      ...args,
      searchQ: searching ? args.q.trim().toLowerCase() : undefined,
      noteKeys,
      wantKeys,
    },
  });
  // Tab counts come from the same cached facet groups as the filter
  // sheets (count_cache / facet cube below): paging and sort changes
  // re-ask for the same combo and hit the cache instead of paying a
  // grouped scan over the catalog on every page load.
  const countsPromise: Promise<TabCounts> = cachedTabCounts(ctx, args);
  const [tabCounts, pageRows] = await Promise.all([
    countsPromise,
    db.all(
      sql`SELECT catalog_id, installed_id FROM (${union}) ${where} ${order}
          LIMIT ${args.limit} OFFSET ${args.offset}`,
    ) as Promise<PageRow[]>,
  ]);
  const total = tabCounts[args.tab];
  if (!pageRows.length) return { total, tabCounts, items: [] };

  const catalogIds = pageRows
    .map((r) => r.catalog_id)
    .filter((id): id is number => id !== null);
  const installedIds = [
    ...new Set(
      pageRows.map((r) => r.installed_id).filter((id): id is number => id !== null),
    ),
  ];
  const [catalogRows, installedRows] = await Promise.all([
    catalogIds.length
      ? db
          .select()
          .from(schema.catalogEntries)
          .where(inArray(schema.catalogEntries.id, catalogIds))
      : Promise.resolve([]),
    installedIds.length
      ? db
          .select()
          .from(schema.installedSkills)
          .where(inArray(schema.installedSkills.id, installedIds))
      : Promise.resolve([]),
  ]);
  const catalogById = new Map(catalogRows.map((c) => [c.id, c]));
  const installedById = new Map(installedRows.map((s) => [s.id, s]));
  const sourceIds = [...new Set(catalogRows.map((c) => c.sourceId))];
  const markKeys = [
    ...new Set([
      ...catalogRows.map((c) => c.fullName.toLowerCase()),
      ...installedRows.map((s) => s.folder.toLowerCase()),
    ]),
  ];
  const [sourceRows, markRows] = await Promise.all([
    sourceIds.length
      ? db.select().from(schema.sources).where(inArray(schema.sources.id, sourceIds))
      : Promise.resolve([]),
    markKeys.length
      ? db
          .select()
          .from(schema.userMarks)
          .where(inArray(schema.userMarks.markKey, markKeys))
      : Promise.resolve([]),
  ]);
  const sourceById = new Map(sourceRows.map((s) => [s.id, s]));
  const marks = new Map(markRows.map((m) => [m.markKey, m]));
  // Duplicate listings of the page's skills in other sources, for
  // the detail view's 另被 X 收录 line. One indexed lookup by
  // lower(full_name) for the page's keys.
  const alsoInByKey = new Map<string, string[]>();
  if (catalogRows.length) {
    const pageKeys = [...new Set(catalogRows.map((c) => c.fullName.toLowerCase()))];
    const dupRows = await db
      .select({
        fullName: schema.catalogEntries.fullName,
        sourceId: schema.catalogEntries.sourceId,
      })
      .from(schema.catalogEntries)
      .where(
        sql`lower(${schema.catalogEntries.fullName}) IN (${sql.join(
          pageKeys.map((k) => sql`${k}`),
          sql`, `,
        )})`,
      );
    const dupSourceIds = [...new Set(dupRows.map((r) => r.sourceId))].filter(
      (id) => !sourceById.has(id),
    );
    if (dupSourceIds.length) {
      const extra = await db
        .select()
        .from(schema.sources)
        .where(inArray(schema.sources.id, dupSourceIds));
      for (const s of extra) sourceById.set(s.id, s);
    }
    const ownSourceByKey = new Map(
      catalogRows.map((c) => [c.fullName.toLowerCase(), c.sourceId]),
    );
    for (const r of dupRows) {
      const k = r.fullName.toLowerCase();
      if (r.sourceId === ownSourceByKey.get(k)) continue;
      const ownerRepo = sourceById.get(r.sourceId)?.ownerRepo;
      if (!ownerRepo) continue;
      const list = alsoInByKey.get(k) ?? [];
      if (!list.includes(ownerRepo)) list.push(ownerRepo);
      alsoInByKey.set(k, list);
    }
    for (const list of alsoInByKey.values()) {
      list.sort((a, b) => sourcePriority(a) - sourcePriority(b));
    }
  }

  const items: PanelItem[] = [];
  for (const row of pageRows) {
    const cat = row.catalog_id !== null ? catalogById.get(row.catalog_id) : undefined;
    const inst =
      row.installed_id !== null ? installedById.get(row.installed_id) : undefined;
    if (!cat && !inst) continue;
    const key = cat ? cat.fullName.toLowerCase() : (inst?.folder.toLowerCase() ?? "");
    const markRow =
      marks.get(key) ?? (inst ? marks.get(inst.folder.toLowerCase()) : undefined);
    const category = cat?.category || inst?.category || "";
    const fit: FitLevel = inst
      ? "fit"
      : cat && isFitLevel(cat.fitLevel)
        ? cat.fitLevel
        : "caution";
    let fitReasons: string[] = [];
    if (inst) {
      fitReasons = [
        inst.mentionsKey === 1
          ? "已安装在用（提及 API Key / 付费，装时已确认）"
          : "已安装在用",
      ];
    } else if (cat) {
      try {
        const parsed = JSON.parse(cat.fitReasons) as unknown;
        if (Array.isArray(parsed)) fitReasons = parsed.map(String);
      } catch {
        fitReasons = [];
      }
    }
    items.push({
      key,
      name: cat ? cat.repoName : (inst?.folder ?? ""),
      fullName: cat ? cat.fullName : (inst?.folder ?? ""),
      url: cat ? cat.url : (inst?.sourceUrl ?? ""),
      category,
      catLabel: category ? (cat?.catLabel || categoryLabel(category)) : "",
      description: pickDescription([
        cat?.descriptionZh,
        inst?.introZh,
        cat?.description,
        inst?.intro,
      ]),
      installed: inst ? installedDto(inst) : null,
      catalog: cat ? catalogDto(cat) : null,
      mark: markRow
        ? {
            key,
            starred: markRow.starred === 1,
            wantInstall: markRow.wantInstall === 1,
            note: markRow.note,
          }
        : null,
      // The displayed 源仓库 stars (see DISPLAYED_SOURCE_STARS_EXPR):
      // same-source subdirectory -> the source repo's stars;
      // cross-repo subdirectory -> the parent stars on the entry.
      sourceStars: (() => {
        if (!cat || !cat.url.includes("/tree/")) return 0;
        const source = sourceById.get(cat.sourceId);
        const prefix = source
          ? `https://github.com/${source.ownerRepo.toLowerCase()}/tree/`
          : "";
        const sameSource =
          source && cat.url.toLowerCase().startsWith(prefix)
            ? source.starsNum
            : 0;
        return Math.max(sameSource, cat.starsText ? cat.starsNum : 0);
      })(),
      fit,
      fitReasons,
      alsoIn: cat ? (alsoInByKey.get(key) ?? []) : [],
    });
  }
  return { total, tabCounts, items };
}

export type FilterCounts = {
  // Faceted counts for the filter sheets: each dimension's numbers
  // reflect every OTHER active filter (tab, search, and the other
  // two dimensions) but not its own, so the number next to an option
  // is exactly how many rows picking it would show. Options with 0
  // under the current filters are omitted entirely.
  categories: { category: string; label: string; count: number }[];
  categoryTotal: number;
  fit: Record<FitLevel, number>;
  fitTotal: number;
  sources: {
    total: number;
    custom: number;
    system: number;
    byId: { sourceId: number; count: number }[];
  };
};

// ---------- Facet groups, cube pre-aggregation, count cache ----------
//
// Every count the panel shows — filter-sheet facets and the faceted
// tab numbers riding along with queryItems — derives from one set of
// grouped rows: (primary, claimed, isCatalog, fit, category, source,
// sourceType, want) -> n. Opening a sheet used to run that GROUP BY
// over the full itemsUnion (star expressions, sources join and all)
// on every open: 125–370ms of SQL warm at 71k rows, seconds cold,
// queued behind the tab prefetches. Now:
// - no-search groups are a pre-aggregated cube cached in panel_meta,
//   recomputed once per catalog_version (sync / inventory / refit),
//   with want counts overlaid fresh from user_marks (marks move
//   data_version but not catalog_version, so 想装 taps never rescan);
// - search groups run lean grouped queries (search_text scan plus
//   the claimed / note-marked extras, no union, no star math);
// - both filterCounts and tabCounts results persist in count_cache
//   keyed by the exact filter combo and stamped with data_version
//   (plus search_version for search combos), so repeat opens, tab
//   switches, paging and sort changes are a primary-key lookup.
// Common combos are warmed after sync / inventory / daily refresh
// (warmCountCache); the client also prefetches the current combo
// while idle, so a sheet normally opens on a cache hit.

type FacetGroup = {
  primary: number;
  claimed: number;
  isCatalog: number;
  fit: string;
  category: string;
  sourceId: number | null;
  sourceType: string | null;
  want: number;
  n: number;
};

type CubeGroupRow = {
  is_primary: number;
  claimed: number;
  fit: string;
  category: string;
  source_id: number | null;
  source_type: string | null;
  n: number;
};

function groupKey(g: FacetGroup): string {
  return [
    g.primary,
    g.claimed,
    g.isCatalog,
    g.fit,
    g.category,
    g.sourceId ?? "",
    g.sourceType ?? "",
    g.want,
  ].join("\u0000");
}

// Move the want-marked rows out of their want=0 groups into want=1
// twins. The overlay rows are fetched by mark key through the
// lower(full_name) index (sub-ms per key); driving the join from
// user_marks instead makes the planner scan the catalog.
function applyWantOverlay(
  groups: FacetGroup[],
  overlay: {
    is_primary: number;
    fit: string;
    category: string;
    source_id: number | null;
    n: number;
  }[],
): FacetGroup[] {
  if (!overlay.length) return groups;
  const byKey = new Map<string, FacetGroup>();
  for (const g of groups) {
    // Search groups arrive as main + claimed-extra + note-extra
    // slices that can share the same dims; merge, never overwrite.
    const existing = byKey.get(groupKey(g));
    if (existing) existing.n += g.n;
    else byKey.set(groupKey(g), { ...g });
  }
  for (const o of overlay) {
    const base: FacetGroup = {
      primary: o.is_primary,
      claimed: 0,
      isCatalog: 1,
      fit: o.fit,
      category: o.category,
      sourceId: o.source_id,
      sourceType: null,
      want: 0,
      n: 0,
    };
    const from = byKey.get(groupKey(base));
    if (from) from.n -= o.n;
    const toKey = groupKey({ ...base, want: 1 });
    const to = byKey.get(toKey);
    if (to) to.n += o.n;
    else byKey.set(toKey, { ...base, want: 1, n: o.n });
  }
  return [...byKey.values()].filter((g) => g.n > 0);
}

async function loadMarks(ctx: Ctx) {
  return ctx
    .db<typeof schema>()
    .select({
      markKey: schema.userMarks.markKey,
      wantInstall: schema.userMarks.wantInstall,
      starred: schema.userMarks.starred,
      note: schema.userMarks.note,
    })
    .from(schema.userMarks);
}

function inParams(keys: string[]): SQL {
  return sql.join(
    keys.map((k) => sql`${k}`),
    sql`, `,
  );
}

// Want-marked catalog rows grouped by facet dims. With a search
// pattern, only rows whose full search blob matches (the same blob
// itemsUnion builds); without one, every want row.
async function wantOverlayRows(
  ctx: Ctx,
  wantKeys: string[],
  pattern: string | null,
): Promise<
  { is_primary: number; fit: string; category: string; source_id: number | null; n: number }[]
> {
  if (!wantKeys.length) return [];
  const db = ctx.db<typeof schema>();
  type Row = {
    is_primary: number;
    fit: string;
    category: string;
    source_id: number | null;
    installed_id: number | null;
    n: number;
  };
  const out: Row[] = [];
  for (let i = 0; i < wantKeys.length; i += 500) {
    const keys = wantKeys.slice(i, i + 500);
    const rows = (await db.all(
      pattern
        ? sql`SELECT c.is_primary AS is_primary, c.fit_level AS fit,
              c.category AS category, c.source_id AS source_id,
              c.installed_id AS installed_id, COUNT(*) AS n
            FROM catalog_entries c
            LEFT JOIN user_marks m1 ON m1.mark_key = lower(c.full_name)
            WHERE lower(c.full_name) IN (${inParams(keys)})
              AND (c.search_text || '    ' || coalesce(lower(m1.note), ''))
                LIKE ${pattern} ESCAPE '\\'
            GROUP BY 1, 2, 3, 4, 5`
        : sql`SELECT c.is_primary AS is_primary, c.fit_level AS fit,
              c.category AS category, c.source_id AS source_id,
              c.installed_id AS installed_id, COUNT(*) AS n
            FROM catalog_entries c
            WHERE lower(c.full_name) IN (${inParams(keys)})
            GROUP BY 1, 2, 3, 4, 5`,
    )) as Row[];
    out.push(...rows);
  }
  // Want requires an unclaimed row; claimed rows keep want=0 (the
  // category fallback to the installed skill never applies here).
  return out.filter((r) => r.installed_id === null);
}

async function computeCubeGroups(ctx: Ctx): Promise<FacetGroup[]> {
  const db = ctx.db<typeof schema>();
  // One covering-index scan (catalog_list_idx) grouping the catalog;
  // the installed join only resolves category fallback / source type
  // for the ~50 claimed rows. No star expressions, no sources join.
  const catalog = (await db.all(
    sql`SELECT c.is_primary AS is_primary,
          CASE WHEN c.installed_id IS NOT NULL THEN 1 ELSE 0 END AS claimed,
          CASE WHEN c.installed_id IS NOT NULL THEN 'fit' ELSE c.fit_level END AS fit,
          CASE WHEN c.category <> '' THEN c.category ELSE coalesce(i.category, '') END AS category,
          c.source_id AS source_id, i.source_type AS source_type, COUNT(*) AS n
        FROM catalog_entries c
        LEFT JOIN installed_skills i ON i.id = c.installed_id
        GROUP BY 1, 2, 3, 4, 5, 6`,
  )) as CubeGroupRow[];
  const installed = (await db.all(
    sql`SELECT i.category AS category, i.source_type AS source_type, COUNT(*) AS n
        FROM installed_skills i
        WHERE NOT EXISTS (
          SELECT 1 FROM catalog_entries c2 WHERE c2.installed_id = i.id
        )
        GROUP BY 1, 2`,
  )) as { category: string; source_type: string; n: number }[];
  return [
    ...catalog.map((r) => ({
      primary: r.is_primary,
      claimed: r.claimed,
      isCatalog: 1,
      fit: r.fit,
      category: r.category,
      sourceId: r.source_id,
      sourceType: r.source_type,
      want: 0,
      n: r.n,
    })),
    ...installed.map((r) => ({
      primary: 1,
      claimed: 1,
      isCatalog: 0,
      fit: "fit",
      category: r.category,
      sourceId: null,
      sourceType: r.source_type,
      want: 0,
      n: r.n,
    })),
  ];
}

async function getCubeGroups(
  ctx: Ctx,
  catalogVersion: string,
  importing: boolean,
): Promise<FacetGroup[]> {
  if (!importing) {
    const meta = await getMetaKeys(ctx, ["facet_cube", "facet_cube_version"]);
    if (meta["facet_cube"] && meta["facet_cube_version"] === catalogVersion) {
      try {
        return JSON.parse(meta["facet_cube"]) as FacetGroup[];
      } catch {
        // fall through and recompute
      }
    }
  }
  const groups = await computeCubeGroups(ctx);
  if (!importing) {
    await setMeta(ctx, "facet_cube", JSON.stringify(groups));
    await setMeta(ctx, "facet_cube_version", catalogVersion);
  }
  return groups;
}

// Search groups: the same dims over rows whose search blob matches.
// Decomposition is exact — a blob is search_text plus extras that
// only claimed rows (installed intro/source/memory/fit tokens) and
// note-marked rows (the note) can contribute, so the main scan
// groups search_text matches and two tiny candidate queries add the
// extra-only matches with the full blob test.
async function computeSearchGroups(
  ctx: Ctx,
  q: string,
  noteKeys: string[],
): Promise<FacetGroup[]> {
  const db = ctx.db<typeof schema>();
  const pattern = `%${escapeLike(q)}%`;
  const main = (await db.all(
    sql`SELECT c.is_primary AS is_primary,
          CASE WHEN c.installed_id IS NOT NULL THEN 1 ELSE 0 END AS claimed,
          CASE WHEN c.installed_id IS NOT NULL THEN 'fit' ELSE c.fit_level END AS fit,
          CASE WHEN c.category <> '' THEN c.category ELSE coalesce(i.category, '') END AS category,
          c.source_id AS source_id, i.source_type AS source_type, COUNT(*) AS n
        FROM catalog_entries c
        LEFT JOIN installed_skills i ON i.id = c.installed_id
        WHERE c.search_text LIKE ${pattern} ESCAPE '\\'
        GROUP BY 1, 2, 3, 4, 5, 6`,
  )) as CubeGroupRow[];
  // Claimed rows matching only through installed-side extras. CROSS
  // JOIN drives from the ~150 installed rows through the
  // installed_id index instead of scanning the catalog.
  const extraClaimed = (await db.all(
    sql`SELECT c.is_primary AS is_primary, 1 AS claimed, 'fit' AS fit,
          CASE WHEN c.category <> '' THEN c.category ELSE coalesce(i.category, '') END AS category,
          c.source_id AS source_id, i.source_type AS source_type, COUNT(*) AS n
        FROM installed_skills i
        CROSS JOIN catalog_entries c ON c.installed_id = i.id
        LEFT JOIN user_marks m1 ON m1.mark_key = lower(c.full_name)
        LEFT JOIN user_marks m2 ON m2.mark_key = lower(i.folder)
        WHERE c.search_text NOT LIKE ${pattern} ESCAPE '\\'
          AND (c.search_text
            || ' ' || coalesce(lower(i.intro), '')
            || ' ' || coalesce(lower(i.intro_zh), '')
            || ' ' || coalesce(lower(i.source_url), '')
            || ' ' || coalesce(lower(m1.note), lower(m2.note), '')
            || CASE WHEN i.source_origin = 'memory' THEN ' 来源 记忆 安装记录' ELSE '' END
            || ' muse适配适合') LIKE ${pattern} ESCAPE '\\'
        GROUP BY 1, 2, 3, 4, 5, 6`,
  )) as CubeGroupRow[];
  const extraNote: CubeGroupRow[] = [];
  for (let i = 0; i < noteKeys.length; i += 500) {
    const keys = noteKeys.slice(i, i + 500);
    const rows = (await db.all(
      sql`SELECT c.is_primary AS is_primary, 0 AS claimed, c.fit_level AS fit,
            c.category AS category, c.source_id AS source_id,
            NULL AS source_type, c.installed_id AS installed_id, COUNT(*) AS n
          FROM catalog_entries c
          LEFT JOIN user_marks m1 ON m1.mark_key = lower(c.full_name)
          WHERE lower(c.full_name) IN (${inParams(keys)})
            AND c.search_text NOT LIKE ${pattern} ESCAPE '\\'
            AND (c.search_text || '    ' || coalesce(lower(m1.note), ''))
              LIKE ${pattern} ESCAPE '\\'
          GROUP BY 1, 2, 3, 4, 5, 6, 7`,
    )) as (CubeGroupRow & { installed_id: number | null })[];
    // Claimed note rows already counted via extraClaimed.
    extraNote.push(...rows.filter((r) => r.installed_id === null));
  }
  const installed = (await db.all(
    sql`SELECT i.category AS category, i.source_type AS source_type, COUNT(*) AS n
        FROM installed_skills i
        LEFT JOIN user_marks m ON m.mark_key = lower(i.folder)
        WHERE NOT EXISTS (
            SELECT 1 FROM catalog_entries c2 WHERE c2.installed_id = i.id
          )
          AND (lower(i.folder || ' ' || i.name || ' ' || i.category || ' ' || i.intro
              || ' ' || i.intro_zh || ' ' || i.source_url)
            || ' ' || coalesce(lower(m.note), '')
            || CASE WHEN i.source_origin = 'memory' THEN ' 来源 记忆 安装记录' ELSE '' END
            || ' muse适配适合') LIKE ${pattern} ESCAPE '\\'
        GROUP BY 1, 2`,
  )) as { category: string; source_type: string; n: number }[];
  return [
    ...[...main, ...extraClaimed, ...extraNote].map((r) => ({
      primary: r.is_primary,
      claimed: r.claimed,
      isCatalog: 1,
      fit: r.fit,
      category: r.category,
      sourceId: r.source_id,
      sourceType: r.source_type,
      want: 0,
      n: r.n,
    })),
    ...installed.map((r) => ({
      primary: 1,
      claimed: 1,
      isCatalog: 0,
      fit: "fit",
      category: r.category,
      sourceId: null,
      sourceType: r.source_type,
      want: 0,
      n: r.n,
    })),
  ];
}

async function getFacetGroups(
  ctx: Ctx,
  q: string,
  meta: Record<string, string>,
  importing: boolean,
): Promise<FacetGroup[]> {
  const marks = await loadMarks(ctx);
  const wantKeys = marks
    .filter((m) => m.wantInstall === 1 || m.starred === 1)
    .map((m) => m.markKey);
  if (!q) {
    const groups = await getCubeGroups(
      ctx,
      meta["catalog_version"] ?? "0",
      importing,
    );
    return applyWantOverlay(groups, await wantOverlayRows(ctx, wantKeys, null));
  }
  const noteKeys = marks.filter((m) => m.note !== "").map((m) => m.markKey);
  const groups = await computeSearchGroups(ctx, q, noteKeys);
  return applyWantOverlay(
    groups,
    await wantOverlayRows(ctx, wantKeys, `%${escapeLike(q)}%`),
  );
}

// Count-cache plumbing. The version stamp is data_version (moves on
// sync / inventory / refit / marks) plus search_version for search
// combos (moves when a translation appends to search_text). While a
// source import is landing rows the cache is bypassed entirely, so
// counts track the growing catalog like they did before caching.
async function countCacheContext(ctx: Ctx): Promise<{
  meta: Record<string, string>;
  importing: boolean;
  stamp: (q: string) => string;
}> {
  const meta = await getMetaKeys(ctx, [
    "data_version",
    "catalog_version",
    "search_version",
    "sync_progress",
    "bootstrap_progress",
  ]);
  const importing = !!(meta["sync_progress"] || meta["bootstrap_progress"]);
  return {
    meta,
    importing,
    stamp: (q: string) =>
      q
        ? `${meta["data_version"] ?? "0"}:${meta["search_version"] ?? "0"}`
        : (meta["data_version"] ?? "0"),
  };
}

async function countCacheGet<T>(
  ctx: Ctx,
  key: string,
  stamp: string,
): Promise<T | null> {
  const rows = await ctx
    .db<typeof schema>()
    .select()
    .from(schema.countCache)
    .where(eq(schema.countCache.cacheKey, key));
  const row = rows[0];
  if (!row || row.version !== stamp) return null;
  try {
    return JSON.parse(row.payload) as T;
  } catch {
    return null;
  }
}

async function countCachePut(
  ctx: Ctx,
  key: string,
  stamp: string,
  payload: unknown,
): Promise<void> {
  const values = {
    cacheKey: key,
    version: stamp,
    payload: JSON.stringify(payload),
    createdAt: new Date(),
  };
  await ctx
    .db<typeof schema>()
    .insert(schema.countCache)
    .values(values)
    .onConflictDoUpdate({
      target: schema.countCache.cacheKey,
      set: {
        version: values.version,
        payload: values.payload,
        createdAt: values.createdAt,
      },
    });
}

function inTab(tab: TabId, g: FacetGroup): boolean {
  if (tab === "installed") return g.claimed === 1;
  if (tab === "uninstalled") return g.isCatalog === 1 && g.claimed === 0;
  if (tab === "want") return g.want === 1;
  return true;
}

export async function filterCounts(
  ctx: Ctx,
  args: Pick<ItemQuery, "tab" | "q" | "category" | "source" | "fit">,
): Promise<FilterCounts> {
  const q = args.q.trim().toLowerCase();
  const { meta, importing, stamp } = await countCacheContext(ctx);
  const key = ["fc", args.tab, q, args.category, args.source, args.fit].join(
    "\u0000",
  );
  if (!importing) {
    const hit = await countCacheGet<FilterCounts>(ctx, key, stamp(q));
    if (hit) return hit;
  }
  const groups = await getFacetGroups(ctx, q, meta, importing);

  const sourceIdWanted =
    args.source && args.source !== "custom" && args.source !== "system"
      ? Number(args.source)
      : null;
  const matchSource = (g: FacetGroup) =>
    !args.source ||
    (args.source === "custom" || args.source === "system"
      ? g.sourceType === args.source
      : g.sourceId === sourceIdWanted);
  const matchCategory = (g: FacetGroup) =>
    !args.category || g.category === args.category;
  const matchFit = (g: FacetGroup) => !args.fit || g.fit === args.fit;

  const catCounts = new Map<string, number>();
  let categoryTotal = 0;
  const fit: Record<FitLevel, number> = { fit: 0, pending: 0, caution: 0, unfit: 0 };
  let fitTotal = 0;
  const sources = { total: 0, custom: 0, system: 0, byId: [] as { sourceId: number; count: number }[] };
  const byId = new Map<number, number>();
  // Dedup rule per facet, mirroring what picking the option shows:
  // category/fit options count representative rows, unless a single
  // source is selected (then that source's full table, duplicates
  // included); a source option counts that source's full table,
  // while 全部来源 / 已装自定义 / 系统自带 count representatives.
  const singleSource = sourceIdWanted !== null;
  for (const g of groups) {
    if (!inTab(args.tab, g)) continue;
    const representative = g.primary === 1;
    if (matchSource(g) && matchFit(g) && (singleSource || representative)) {
      categoryTotal += g.n;
      if (g.category) catCounts.set(g.category, (catCounts.get(g.category) ?? 0) + g.n);
    }
    if (matchSource(g) && matchCategory(g) && (singleSource || representative)) {
      fitTotal += g.n;
      if (isFitLevel(g.fit)) fit[g.fit] += g.n;
    }
    if (matchCategory(g) && matchFit(g)) {
      if (representative) {
        sources.total += g.n;
        if (g.sourceType === "custom") sources.custom += g.n;
        if (g.sourceType === "system") sources.system += g.n;
      }
      if (g.sourceId !== null) byId.set(g.sourceId, (byId.get(g.sourceId) ?? 0) + g.n);
    }
  }
  sources.byId = [...byId.entries()]
    .filter(([, n]) => n > 0)
    .map(([sourceId, count]) => ({ sourceId, count }));
  const result: FilterCounts = {
    categories: [...catCounts.entries()]
      .filter(([, n]) => n > 0)
      .map(([category, n]) => ({ category, label: categoryLabel(category), count: n }))
      .sort((a, b) => zhCollator.compare(a.label, b.label)),
    categoryTotal,
    fit,
    fitTotal,
    sources,
  };
  if (!importing) await countCachePut(ctx, key, stamp(q), result);
  return result;
}

// Faceted tab counts for queryItems, from the same groups and cache
// as the filter sheets: each tab's number reflects the current
// search/category/source/fit, exactly how many rows switching to
// that tab would show.
async function cachedTabCounts(
  ctx: Ctx,
  args: Pick<ItemQuery, "q" | "category" | "source" | "fit">,
): Promise<TabCounts> {
  const q = args.q.trim().toLowerCase();
  const { meta, importing, stamp } = await countCacheContext(ctx);
  const key = ["tc", q, args.category, args.source, args.fit].join("\u0000");
  if (!importing) {
    const hit = await countCacheGet<TabCounts>(ctx, key, stamp(q));
    if (hit) return hit;
  }
  const groups = await getFacetGroups(ctx, q, meta, importing);
  const sourceIdWanted =
    args.source && args.source !== "custom" && args.source !== "system"
      ? Number(args.source)
      : null;
  const counts: TabCounts = { all: 0, installed: 0, uninstalled: 0, want: 0 };
  for (const g of groups) {
    if (args.category && g.category !== args.category) continue;
    if (args.fit && g.fit !== args.fit) continue;
    if (args.source === "custom" || args.source === "system") {
      if (g.sourceType !== args.source || g.primary !== 1) continue;
    } else if (sourceIdWanted !== null) {
      // A single source shows its full table, duplicates included.
      if (g.sourceId !== sourceIdWanted) continue;
    } else if (g.primary !== 1) {
      continue;
    }
    counts.all += g.n;
    if (g.claimed === 1) counts.installed += g.n;
    if (g.isCatalog === 1 && g.claimed === 0) counts.uninstalled += g.n;
    if (g.want === 1) counts.want += g.n;
  }
  if (!importing) await countCachePut(ctx, key, stamp(q), counts);
  return counts;
}

// Precompute the common no-search combos after a sync / inventory /
// daily refresh lands, so the first sheet open and tab switch hit
// the cache instead of paying the cube scan. Best-effort: a warm
// failure must never fail the sync that triggered it.
export async function warmCountCache(ctx: Ctx): Promise<void> {
  try {
    for (const fit of ["", "fit"] as const) {
      await cachedTabCounts(ctx, { q: "", category: "", source: "", fit });
      for (const tab of ["all", "installed", "uninstalled", "want"] as TabId[]) {
        await filterCounts(ctx, { tab, q: "", category: "", source: "", fit });
      }
    }
    // Search combos are keyed by the user's own terms; drop entries
    // nobody has asked for in a week so the table stays small.
    await ctx
      .db<typeof schema>()
      .delete(schema.countCache)
      .where(
        sql`${schema.countCache.createdAt} < ${Date.now() - 7 * 24 * 60 * 60_000}`,
      );
  } catch {
    // Counts recompute lazily on first use.
  }
}

// Search-box suggestions: name / fullName / category-label matches,
// name-prefix first then by displayed stars, deduped by name.
export async function suggestItems(
  ctx: Ctx,
  rawQ: string,
): Promise<{ key: string; name: string; installed: boolean; catLabel: string }[]> {
  const q = rawQ.trim().toLowerCase();
  if (!q) return [];
  const db = ctx.db<typeof schema>();
  type Row = {
    item_key: string;
    name: string;
    category: string;
    cat_label: string;
    is_installed: number;
  };
  const rows = (await db.all(
    sql`SELECT item_key, name, category, cat_label, is_installed FROM (${itemsUnion({ blob: "suggest" })})
        WHERE suggest_blob LIKE ${`%${escapeLike(q)}%`} ESCAPE '\\'
        ORDER BY CASE WHEN lower(name) LIKE ${`${escapeLike(q)}%`} ESCAPE '\\' THEN 0 ELSE 1 END,
          rank_stars DESC, source_stars DESC, name COLLATE NOCASE ASC
        LIMIT 30`,
  )) as Row[];
  const seen = new Set<string>();
  const out: { key: string; name: string; installed: boolean; catLabel: string }[] = [];
  for (const r of rows) {
    const nameKey = r.name.toLowerCase();
    if (seen.has(nameKey)) continue;
    seen.add(nameKey);
    out.push({
      key: r.item_key,
      name: r.name,
      installed: r.is_installed === 1,
      catLabel: r.cat_label || (r.category ? categoryLabel(r.category) : ""),
    });
    if (out.length >= 6) break;
  }
  return out;
}
