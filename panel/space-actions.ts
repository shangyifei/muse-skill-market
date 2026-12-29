/* 技能集市 Space 动作版服务端（直接复制，不重新设计）。
 *
 * 为什么有这个文件：Muse 的 Space（面板）跑不了 panel/server.py
 * 那种普通 Python 服务端，接口必须落成 Space 自己的动作 + 数据库。
 * 以前构建者要把 server.py 逐个接口翻译一遍，慢且容易走样。
 * 现在翻译好的版本就在这里：动作名、参数、返回形状、SQL、排序规则
 * 与 server.py 一一对应，构建者只需把下面 Store 接口接到 Space 的
 * 数据库上（query/execute 两个函数），其余代码逐字复制，禁止改逻辑。
 *
 * 前端 panel/index.html、styles.css、app.js 同样逐字复制（校验和见
 * panel/CHECKSUMS.sha256）；app.js 里的 fetch('/api/...') 由
 * panel/space-transport.js 垫片转到这里的动作，前端文件不用改。
 *
 * 星数与中文简介是交付门禁，不是可选项：当前页每条必须有星数
 * （独立仓库查自身、子目录查源仓库并标 source-repo、系统自带除外）
 * 或明确的「星数查不到 · 去搜」；简介必须中文主显示，英文原文进详情。
 * ensureStarsForPage / ensureZhForPage 在 queryItems 返回前补齐当前页，
 * 结果写回数据库缓存，同步源/重新盘点不冲掉。
 */

export interface Store {
  query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  execute(sql: string, params?: unknown[]): Promise<void>;
}

/** 构建者注入：查 GitHub 星数。repo 形如 "owner/name"，查不到返回 null，不许估算。 */
export type StarsResolver = (repo: string) => Promise<number | null>;
/** 构建者注入：英译中一批简介。返回与输入等长的译文数组。 */
export type Translator = (texts: string[]) => Promise<string[]>;

export interface Entry {
  name: string;
  description: string;
  description_zh: string;
  category: string;
  category_zh: string;
  source: string;
  url: string;
  license: string;
  risk: string;
  stars: number | null;
  stars_kind: string; // "repo" 独立仓库 / "source-repo" 源仓库星 / "" 未查
  source_repo: string;
  source_origin: string;
  github_search_url: string;
  installed: boolean;
  installed_kind: string; // "custom" / "system" / ""
  fit: string; // good / caution / bad
  fit_label: string;
  fit_reason: string;
  want: boolean;
  note: string;
}

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS entries(
  name TEXT PRIMARY KEY, description TEXT, description_zh TEXT,
  category TEXT, category_zh TEXT, source TEXT, url TEXT,
  license TEXT, risk TEXT, stars REAL, stars_kind TEXT,
  source_repo TEXT, source_origin TEXT, github_search_url TEXT,
  installed INTEGER, installed_kind TEXT, fit TEXT, fit_label TEXT,
  fit_reason TEXT, search_text TEXT);
CREATE INDEX IF NOT EXISTS idx_entries_installed ON entries(installed);
CREATE INDEX IF NOT EXISTS idx_entries_category ON entries(category_zh);
CREATE INDEX IF NOT EXISTS idx_entries_source ON entries(source);
CREATE INDEX IF NOT EXISTS idx_entries_fit ON entries(fit);
CREATE TABLE IF NOT EXISTS marks(
  name TEXT PRIMARY KEY, want INTEGER DEFAULT 0, note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS panel_meta(key TEXT PRIMARY KEY, value TEXT);
`;

// 星数排序统一规则（与 server.py 逐字一致）：未装子目录后置、组内按
// 源仓库星降序；其余按显示星降序；无星沉底，不当 0 星混排。
const STAR_ORDER = `ORDER BY
  CASE WHEN e.stars IS NULL THEN 1 ELSE 0 END,
  CASE WHEN e.installed=0 AND e.stars_kind='source-repo' THEN 1 ELSE 0 END,
  e.stars DESC, e.name COLLATE NOCASE`;
const NAME_ORDER = "ORDER BY e.name COLLATE NOCASE";
const JOIN = " FROM entries e LEFT JOIN marks m ON m.name=e.name";

export interface ListQuery {
  tab?: string; q?: string; category?: string; source?: string;
  fit?: string; sort?: string; limit?: number; offset?: number;
}

function whereClause(q: ListQuery, skip?: string): [string, unknown[]] {
  const cond: string[] = [];
  const args: unknown[] = [];
  if (q.tab === "installed") cond.push("e.installed=1");
  else if (q.tab === "uninstalled") cond.push("e.installed=0");
  else if (q.tab === "want") cond.push("COALESCE(m.want,0)=1");
  const kw = (q.q || "").trim().toLowerCase();
  if (kw) { cond.push("e.search_text LIKE ?"); args.push("%" + kw + "%"); }
  const dims: [string, string][] = [
    ["category", "e.category_zh"], ["source", "e.source"], ["fit", "e.fit"],
  ];
  for (const [key, col] of dims) {
    if (skip === key) continue;
    const val = (q as Record<string, string>)[key];
    if (val) { cond.push(col + "=?"); args.push(val); }
  }
  return [cond.length ? " WHERE " + cond.join(" AND ") : "", args];
}

function rowOut(r: Record<string, unknown>): Entry {
  const d = { ...r } as unknown as Entry & { want: number };
  d.installed = Boolean(r.installed);
  d.want = Boolean(r.want);
  d.stars = d.stars == null || (d.stars as unknown) === "" ? null : Number(d.stars);
  return d as Entry;
}

const COLS = ["name", "description", "description_zh", "category",
  "category_zh", "source", "url", "license", "risk", "stars",
  "stars_kind", "source_repo", "source_origin", "github_search_url",
  "installed", "installed_kind", "fit", "fit_label", "fit_reason",
  "search_text"] as const;

export function createActions(store: Store, opts: {
  resolveStars?: StarsResolver;
  translate?: Translator;
} = {}) {
  let progress = { state: "idle", loaded: 0, total: 0, sources: [] as unknown[] };
  let summary: Record<string, unknown> = {};

  async function ensureSchema() {
    for (const stmt of SCHEMA.split(";")) {
      if (stmt.trim()) await store.execute(stmt);
    }
  }

  /** 分块异步入库：每块 ≤2000 条，先入完先上架，进度供顶部常驻显示。
   *  marks 表不动，想装/备注/已译中文/已查星数不被冲掉（新数据缺
   *  description_zh 或 stars 时保留旧值）。 */
  async function importCatalog(catalog: {
    summary?: Record<string, unknown>;
    entries: Record<string, unknown>[];
  }) {
    await ensureSchema();
    summary = catalog.summary || {};
    const entries = catalog.entries || [];
    progress = { state: "loading", loaded: 0, total: entries.length,
                 sources: (summary.sources as unknown[]) || [] };
    const old = new Map<string, Record<string, unknown>>();
    for (const r of await store.query(
      "SELECT name, description_zh, stars, stars_kind, source_repo FROM entries")) {
      old.set(String(r.name), r);
    }
    await store.execute("DELETE FROM entries");
    const sql = `INSERT OR REPLACE INTO entries(${COLS.join(",")}) VALUES(${
      COLS.map(() => "?").join(",")})`;
    for (let i = 0; i < entries.length; i += 2000) {
      for (const e of entries.slice(i, i + 2000)) {
        const prev = old.get(String(e.name)) || {};
        const stars = e.stars != null && e.stars !== ""
          ? Number(e.stars) : (prev.stars ?? null);
        const row: Record<string, unknown> = {
          ...e,
          description_zh: e.description_zh || prev.description_zh || "",
          category_zh: e.category_zh || "未分类",
          risk: String(e.risk || "").toLowerCase(),
          stars: Number.isNaN(stars as number) ? null : stars,
          stars_kind: e.stars_kind || prev.stars_kind || "",
          source_repo: e.source_repo || prev.source_repo || "",
          installed: e.installed ? 1 : 0,
          fit: e.fit || "good",
          fit_label: e.fit_label || "适合",
          search_text: ["name", "description", "description_zh",
            "category", "category_zh", "source"]
            .map((k) => String(e[k] || "")).join(" ").toLowerCase(),
        };
        await store.execute(sql, COLS.map((c) => c === "stars" ? (row[c] ?? null) : (row[c] ?? "")));
      }
      progress.loaded = Math.min(i + 2000, entries.length);
      // 让出空隙给查询，入库不堵面板（对应 server.py 的 sleep(0)）
      await new Promise((res) => setTimeout(res, 0));
    }
    progress = { ...progress, state: "done", loaded: entries.length };
    return { ok: true, total: entries.length };
  }

  /** 当前页星数补齐（看哪页查哪页）：独立仓库查自身，子目录查源仓库
   *  并标 source-repo；系统自带不查不显示；查不到保持 null，前端显示
   *  「星数查不到 · 去搜」，绝不编造。结果写回缓存。 */
  async function ensureStarsForPage(items: Entry[]): Promise<Entry[]> {
    if (!opts.resolveStars) return items;
    for (const e of items) {
      if (e.stars != null) continue;
      if (e.installed && e.installed_kind === "system") continue;
      const repo = e.source_repo ||
        (e.url || "").replace(/^https?:\/\/github\.com\//, "")
          .split("/").slice(0, 2).join("/");
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) continue;
      const stars = await opts.resolveStars(repo).catch(() => null);
      if (stars == null) continue;
      e.stars = stars;
      if (!e.stars_kind) {
        e.stars_kind = e.source_repo ? "source-repo" : "repo";
      }
      await store.execute(
        "UPDATE entries SET stars=?, stars_kind=? WHERE name=?",
        [stars, e.stars_kind, e.name]);
    }
    return items;
  }

  /** 当前页中文简介补齐（当前页优先）：没有 description_zh 的批量翻译
   *  并写回缓存；简介与名字重复视为无简介，同样要译/要补，不许原样上屏。 */
  async function ensureZhForPage(items: Entry[]): Promise<Entry[]> {
    if (!opts.translate) return items;
    const need = items.filter((e) =>
      !e.description_zh && e.description && e.description !== e.name);
    if (!need.length) return items;
    const zh = await opts.translate(need.map((e) => e.description))
      .catch(() => [] as string[]);
    for (let i = 0; i < need.length; i++) {
      if (!zh[i]) continue;
      need[i].description_zh = zh[i];
      await store.execute(
        "UPDATE entries SET description_zh=? WHERE name=?",
        [zh[i], need[i].name]);
    }
    return items;
  }

  /** 概览计数。前端概览只显示写死的三行（见 panel-spec），这里不下发
   *  任何口径标注文案；口径只出现在 getSources（源管理）。 */
  async function getPanel() {
    await ensureSchema();
    const one = async (sql: string) =>
      Number((await store.query(sql))[0]?.n || 0);
    const fitRows = await store.query(
      "SELECT fit, COUNT(*) AS n FROM entries WHERE installed=0 GROUP BY fit");
    const fit: Record<string, number> = {};
    for (const r of fitRows) fit[String(r.fit)] = Number(r.n);
    return {
      installed_total: await one("SELECT COUNT(*) AS n FROM entries WHERE installed=1"),
      installed_custom: await one("SELECT COUNT(*) AS n FROM entries WHERE installed_kind='custom'"),
      installed_system: await one("SELECT COUNT(*) AS n FROM entries WHERE installed_kind='system'"),
      catalog_total: await one("SELECT COUNT(*) AS n FROM entries"),
      uninstalled_total: await one("SELECT COUNT(*) AS n FROM entries WHERE installed=0"),
      want_total: await one("SELECT COUNT(*) AS n FROM marks WHERE want=1"),
      uninstalled_fit: { good: fit.good || 0, caution: fit.caution || 0,
                         bad: fit.bad || 0 },
      sources: summary.sources || [],
      generated_at: summary.generated_at || "",
      complete: summary.complete ?? true,
      progress,
    };
  }

  async function queryItems(q: ListQuery = {}) {
    await ensureSchema();
    const [where, args] = whereClause(q);
    const limit = Math.min(q.limit || 60, 500);
    const offset = q.offset || 0;
    const order = q.sort === "name" ? NAME_ORDER : STAR_ORDER;
    const total = Number((await store.query(
      "SELECT COUNT(*) AS n" + JOIN + where, args))[0]?.n || 0);
    const rows = await store.query(
      "SELECT e.*, COALESCE(m.want,0) AS want, COALESCE(m.note,'') AS note"
      + JOIN + where + " " + order + " LIMIT ? OFFSET ?",
      [...args, limit, offset]);
    let items = rows.map(rowOut);
    // 交付门禁：当前页星数 + 中文简介返回前补齐，不许空着交付
    items = await ensureStarsForPage(items);
    items = await ensureZhForPage(items);
    if (q.sort !== "name") {
      // 刚补齐的星数立刻参与排序，显示数字必须从高到低（同 STAR_ORDER）
      const group = (e: Entry) =>
        e.stars == null ? 2
        : !e.installed && e.stars_kind === "source-repo" ? 1 : 0;
      items.sort((a, b) => group(a) - group(b)
        || (b.stars || 0) - (a.stars || 0)
        || a.name.localeCompare(b.name));
    }
    return { total, offset, items };
  }

  /** 筛选计数按已选条件算：每维度叠加页签/搜索/另外两个已选筛选，
   *  0 条不下发（前端不显示）。 */
  async function getFilterCounts(q: ListQuery = {}) {
    await ensureSchema();
    const out: Record<string, { value: string; count: number }[]> = {};
    const dims: [string, string][] = [
      ["category", "e.category_zh"], ["source", "e.source"], ["fit", "e.fit"],
    ];
    for (const [key, col] of dims) {
      const [where, args] = whereClause(q, key);
      const rows = await store.query(
        `SELECT ${col} AS value, COUNT(*) AS n${JOIN}${where} ` +
        `GROUP BY ${col} HAVING COUNT(*)>0 ORDER BY COUNT(*) DESC`, args);
      out[key] = rows.filter((r) => r.value)
        .map((r) => ({ value: String(r.value), count: Number(r.n) }));
    }
    return out;
  }

  async function suggestItems(q: { q?: string } = {}) {
    await ensureSchema();
    const kw = (q.q || "").trim().toLowerCase();
    if (!kw) return { suggestions: [] as string[] };
    const rows = await store.query(
      "SELECT name FROM entries WHERE lower(name) LIKE ? " +
      "ORDER BY installed DESC, stars DESC LIMIT 5", [kw + "%"]);
    return { suggestions: rows.map((r) => String(r.name)) };
  }

  async function setWant(body: { name: string; want: boolean; note?: string }) {
    await ensureSchema();
    await store.execute(
      "INSERT INTO marks(name,want,note) VALUES(?,?,?) " +
      "ON CONFLICT(name) DO UPDATE SET want=excluded.want, note=excluded.note",
      [body.name, body.want ? 1 : 0, body.note || ""]);
    return { ok: true, name: body.name, want: Boolean(body.want) };
  }

  /** 源管理：口径标注只放这里（如 hub 公开索引 ≥5 星、已装只统计
   *  顶层 SKILL.md），禁止塞进概览三行。 */
  async function getSources() {
    return { sources: summary.sources || [], progress };
  }

  return { importCatalog, getPanel, queryItems, getFilterCounts,
           suggestItems, setWant, getSources,
           ensureStarsForPage, ensureZhForPage };
}

export type SkillMarketActions = ReturnType<typeof createActions>;
