/* 技能集市面板前端（代码版直接导入，不重新构建）。
   服务端分页：只拉当前页 60 条；搜索/筛选/排序/计数全走服务端。
   入库进度顶部常驻轮询；请求失败自动重试并提示可能正在入库；
   点想装只增量更新一张卡，不重置搜索/筛选/滚动。 */
"use strict";
const $ = (id) => document.getElementById(id);
const state = { tab: "all", q: "", category: "", source: "", fit: "",
                sort: "stars", offset: 0, total: 0, items: [] };
const FIT_LABEL = { good: "适合", caution: "谨慎", bad: "不适合" };
const RISK_LABEL = { safe: ["安全", "ok"], low: ["安全", "ok"],
  caution: ["谨慎", "warn"], medium: ["谨慎", "warn"],
  high: ["高风险", "bad"], critical: ["高风险", "bad"],
  offensive: ["攻击性风险", "bad"] };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
            "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");
const fmtStars = (n) => n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n);

async function api(path, opts) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(path, opts);
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } catch (e) {
      if (attempt === 3) throw e;
      toast("加载中，可能正在入库，自动重试…");
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
  }
}
let toastTimer;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
}
function query(extra = {}) {
  const p = new URLSearchParams({ tab: state.tab, q: state.q,
    category: state.category, source: state.source, fit: state.fit,
    sort: state.sort, ...extra });
  return p.toString();
}

/* ---------- 概览 + 入库进度 ----------
   概览文案写死三行，逐字照抄，不许加长、不许加第四行：
   第1行「已安装 N（自定义 X · 系统 Y）」
   第2行「目录 N（M 个源）· 盘点于 MM/DD HH:mm」
   第3行「未装适配：适合 a · 谨慎 b · 不适合 c」
   口径标注（只统计顶层 SKILL.md、hub 公开索引 ≥5 星、嵌套子技能未计入等）
   一律只放源管理抽屉，禁止塞进概览——加长概览是首屏不像原版的主因。 */
async function loadPanel() {
  const d = await api("/api/panel");
  $("ovInstalled").textContent =
    `已安装 ${fmt(d.installed_total)}（自定义 ${fmt(d.installed_custom)} · 系统 ${fmt(d.installed_system)}）`;
  const when = d.generated_at ? " · 盘点于 " + d.generated_at.slice(5, 16).replace("T", " ") : "";
  $("ovCatalog").textContent =
    `目录 ${fmt(d.catalog_total)}（${(d.sources || []).length} 个源）${when}`;
  $("ovFit").innerHTML = "未装适配：" +
    `<span class="fit-good">适合 ${fmt(d.uninstalled_fit.good)}</span> · ` +
    `<span class="fit-caution">谨慎 ${fmt(d.uninstalled_fit.caution)}</span> · ` +
    `<span class="fit-bad">不适合 ${fmt(d.uninstalled_fit.bad)}</span>`;
  $("cntAll").textContent = fmt(d.catalog_total);
  $("cntInstalled").textContent = fmt(d.installed_total);
  $("cntUninstalled").textContent = fmt(d.uninstalled_total);
  $("cntWant").textContent = fmt(d.want_total);
  $("btnSources").textContent = `源管理（${(d.sources || []).length}）`;
  const p = d.progress || {};
  if (p.state === "loading") {
    const pct = p.total ? Math.min(99, Math.floor(p.loaded / p.total * 100)) : 0;
    $("syncBar").hidden = false;
    $("syncText").textContent = `目录同步中 · 已入库 ${fmt(p.loaded)} / ${fmt(p.total)} 条`;
    $("syncPct").textContent = pct + "%";
    $("syncFill").style.width = pct + "%";
    $("syncSources").innerHTML = (p.sources || []).map((s) =>
      `<div>${esc(s.name)}：${esc(s.state || "")} ${s.count != null ? fmt(s.count) + " 条" : ""}</div>`).join("");
    setTimeout(async () => { await loadPanel(); await loadItems(true); }, 2500);
  } else {
    $("syncBar").hidden = true;
  }
}

/* ---------- 列表（服务端分页，显示更多扩页） ---------- */
function starsHtml(e) {
  if (e.stars != null)
    return `<span class="stars">${e.stars_kind === "source-repo" ? "源仓库 " : ""}★ ${fmtStars(e.stars)}</span>`;
  if (e.installed && e.installed_kind === "system") return ""; // 系统自带不显示星数
  if (e.github_search_url)
    return `<span class="stars"><a href="${esc(e.github_search_url)}" target="_blank" rel="noopener" data-stop>星数查不到 · 去搜 ↗</a></span>`;
  return `<span class="stars">★ 查询中</span>`; // 星数必须有：未查到不许空着，服务端当前页补齐
}
function cardHtml(e) {
  const risk = RISK_LABEL[e.risk];
  return `<article class="card${e.installed ? " installed" : ""}${e.want ? " want" : ""}" data-name="${esc(e.name)}">
    <div class="card-head"><span class="card-name">${esc(e.name)}</span>${starsHtml(e)}</div>
    <div class="tags">
      <span class="tag ${e.installed ? "ok" : ""}">${e.installed ? "已安装" : "未安装"}</span>
      <span class="tag ${e.fit === "good" ? "ok" : e.fit === "caution" ? "warn" : "bad"}">Muse适配：${esc(e.fit_label || FIT_LABEL[e.fit] || "")}</span>
      <span class="tag">${esc(e.category_zh || "未分类")}</span>
      ${risk ? `<span class="tag ${risk[1]}">${risk[0]}</span>` : ""}
    </div>
    <p class="desc">${esc(e.description_zh || (e.description && e.description !== e.name ? "简介翻译中…" : "简介待补…"))}</p>
    <div class="card-actions">
      <button type="button" class="btn-main" data-copy>${e.installed ? "复制调用示例" : "复制安装请求"}</button>
      <button type="button" class="btn-want${e.want ? " on" : ""}" data-want>${e.want ? "✓ 想装" : "+ 想装"}</button>
    </div></article>`;
}
async function loadItems(keepOffset = false) {
  if (!keepOffset) state.offset = 0;
  const d = await api("/api/items?" + query({ limit: 60, offset: state.offset }));
  state.total = d.total;
  state.items = state.offset === 0 ? d.items : state.items.concat(d.items);
  $("list").innerHTML = state.items.map(cardHtml).join("");
  $("resultCount").textContent = `筛出 ${fmt(d.total)} 条`;
  $("empty").hidden = d.total !== 0;
  $("more").hidden = state.items.length >= d.total;
  renderChips();
}
function renderChips() {
  const chips = [];
  if (state.category) chips.push(["category", "分类：" + state.category]);
  if (state.source) chips.push(["source", "来源：" + state.source]);
  if (state.fit) chips.push(["fit", "Muse适配：" + FIT_LABEL[state.fit]]);
  $("chips").innerHTML = chips.map(([k, label]) =>
    `<button type="button" class="chip" data-clear="${k}">${esc(label)} ✕</button>`).join("");
  $("clearAll").hidden = chips.length === 0;
  document.querySelectorAll(".filter-btn").forEach((b) => {
    const k = b.dataset.filter;
    const val = k === "sort" ? (state.sort === "name" ? "名称" : "星数")
      : k === "fit" ? (state.fit ? FIT_LABEL[state.fit] : "适配")
      : state[k] || ({ category: "分类", source: "来源" })[k];
    b.querySelector("span").textContent = val;
    b.classList.toggle("selected", k !== "sort" && Boolean(state[k]));
  });
}

/* ---------- 抽屉：筛选计数按已选条件算，0 条不显示 ---------- */
function openDrawer(title, bodyHtml, hint = false, searchable = false) {
  $("drawerTitle").textContent = title;
  $("drawerBody").innerHTML = bodyHtml;
  $("drawerHint").hidden = !hint;
  $("drawerSearch").hidden = !searchable;
  $("drawerSearch").value = "";
  $("drawerMask").hidden = false;
}
function closeDrawer() { $("drawerMask").hidden = true; }
async function openFilter(kind) {
  if (kind === "sort") {
    openDrawer("排序", [["stars", "星数（高到低）"], ["name", "名称"]].map(
      ([v, label]) => `<button type="button" class="option${state.sort === v ? " selected" : ""}" data-sort="${v}"><span>${label}</span></button>`).join(""));
    return;
  }
  const counts = await api("/api/filter-counts?" + query());
  const titles = { category: "选择分类", source: "选择来源", fit: "选择适配" };
  const rows = (counts[kind] || []).filter((r) => r.count > 0);
  const label = (v) => kind === "fit" ? FIT_LABEL[v] || v : v;
  openDrawer(titles[kind],
    `<button type="button" class="option${!state[kind] ? " selected" : ""}" data-value=""><span>全部</span></button>` +
    rows.map((r) => `<button type="button" class="option${state[kind] === r.value ? " selected" : ""}" data-value="${esc(r.value)}"><span>${esc(label(r.value))}</span><span class="count">${fmt(r.count)}</span></button>`).join(""),
    true, kind === "category");
  if (kind === "category")
    $("drawerSearch").placeholder = `搜分类（共 ${rows.length} 个）`;
  $("drawerBody").dataset.kind = kind;
}
function openDetail(e) {
  const risk = RISK_LABEL[e.risk];
  openDrawer(e.name, `<div class="detail">
    <div><div class="label">干什么的</div><p>${esc(e.description_zh || "简介翻译中…")}</p>
    ${e.description && e.description !== e.name ? `<div class="label">原文描述</div><p>${esc(e.description)}</p>` : ""}</div>
    <div><div class="label">Muse 适配</div><p>${esc(e.fit_label || "")} — ${esc(e.fit_reason || "")}（初筛，装前审计）</p></div>
    <div><div class="label">星数 / 安全 / 许可</div><p>${e.stars != null ? (e.stars_kind === "source-repo" ? "源仓库 ★ " : "★ ") + fmt(e.stars) : "星数未知"}${risk ? " · " + risk[0] : ""}${e.license ? " · " + esc(e.license) : ""}</p>
    ${e.source_origin === "memory" ? "<p>来源：记忆/安装记录</p>" : ""}
    ${e.github_search_url && e.stars == null ? `<p><a href="${esc(e.github_search_url)}" target="_blank" rel="noopener">去 GitHub 搜同名仓库 ↗</a></p>` : ""}</div>
    <div><div class="label">来源</div><p>${esc(e.source || "")}${e.url ? ` · <a href="${esc(e.url)}" target="_blank" rel="noopener">源链接 ↗</a>` : ""}</p></div>
    <button type="button" class="btn-main" data-copy-detail>${e.installed ? "复制调用示例" : "复制安装请求"}</button>
  </div>`);
  $("drawerBody").dataset.detail = e.name;
}
async function openSources() {
  const d = await api("/api/sources");
  openDrawer("源管理", (d.sources || []).map((s) =>
    `<div class="option"><span>${esc(s.name)}<br><small>${esc(s.repo || "")}</small></span><span class="count">${s.count != null ? fmt(s.count) + " 条" : esc(s.state || "")}</span></div>`).join("") +
    `<p class="drawer-hint">添加源：把 GitHub 仓库链接发给 Muse，整表收录后同步到面板；想装和备注不被冲掉。</p>` +
    `<p class="drawer-hint">口径：已安装只统计顶层有 SKILL.md 的技能，嵌套子技能未计入；agent-skills-hub 只收官方公开索引（≥5 星），全量目录不授权转载、不抓取；子目录 skill 显示的是源仓库星数，标「源仓库 ★」。</p>`);
}

/* ---------- 事件 ---------- */
$("tabs").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-tab]"); if (!b) return;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === b));
  state.tab = b.dataset.tab; loadItems();
});
document.querySelectorAll(".filter-btn").forEach((b) =>
  b.addEventListener("click", () => openFilter(b.dataset.filter)));
$("drawerClose").addEventListener("click", closeDrawer);
$("drawerMask").addEventListener("click", (ev) => {
  if (ev.target === $("drawerMask")) closeDrawer();
});
$("drawerSearch").addEventListener("input", (ev) => {
  const kw = ev.target.value.trim();
  document.querySelectorAll("#drawerBody .option").forEach((o) =>
    o.style.display = !kw || o.textContent.includes(kw) ? "" : "none");
});
$("drawerBody").addEventListener("click", async (ev) => {
  const sortBtn = ev.target.closest("[data-sort]");
  if (sortBtn) { state.sort = sortBtn.dataset.sort; closeDrawer(); loadItems(); return; }
  if (ev.target.closest("[data-copy-detail]")) {
    const e = state.items.find((x) => x.name === $("drawerBody").dataset.detail);
    if (e) copyFor(e); return;
  }
  const opt = ev.target.closest("[data-value]");
  if (opt && $("drawerBody").dataset.kind) {
    state[$("drawerBody").dataset.kind] = opt.dataset.value;
    closeDrawer(); loadItems();
  }
});
$("chips").addEventListener("click", (ev) => {
  const c = ev.target.closest("[data-clear]"); if (!c) return;
  state[c.dataset.clear] = ""; loadItems();
});
$("clearAll").addEventListener("click", () => {
  state.category = state.source = state.fit = ""; loadItems();
});
$("more").addEventListener("click", () => {
  state.offset = state.items.length; loadItems(true);
});
let searchTimer;
$("search").addEventListener("input", (ev) => {
  $("searchClear").hidden = !ev.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    state.q = ev.target.value.trim(); loadItems();
    if (state.q) {
      const d = await api("/api/suggest?q=" + encodeURIComponent(state.q));
      $("suggest").innerHTML = d.suggestions.map((s) =>
        `<button type="button" data-suggest="${esc(s)}">${esc(s)}</button>`).join("");
      $("suggest").hidden = d.suggestions.length === 0;
    } else $("suggest").hidden = true;
  }, 250);
});
$("suggest").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-suggest]"); if (!b) return;
  $("search").value = b.dataset.suggest; state.q = b.dataset.suggest;
  $("suggest").hidden = true; loadItems();
});
$("searchClear").addEventListener("click", () => {
  $("search").value = ""; state.q = ""; $("searchClear").hidden = true;
  $("suggest").hidden = true; loadItems();
});
function copyFor(e) {
  const text = e.installed
    ? `用 ${e.name} 这个 skill 帮我：`
    : `帮我审计并安装这个 skill：${e.name}${e.url ? "（" + e.url + "）" : ""}，先说清代码、许可、费用和权限，我确认再装。`;
  navigator.clipboard.writeText(text).then(
    () => toast("已复制，粘到和 Muse 的对话里发给我"));
}
$("list").addEventListener("click", async (ev) => {
  if (ev.target.closest("[data-stop]")) return;
  const card = ev.target.closest(".card"); if (!card) return;
  const e = state.items.find((x) => x.name === card.dataset.name);
  if (!e) return;
  if (ev.target.closest("[data-copy]")) { copyFor(e); return; }
  if (ev.target.closest("[data-want]")) {
    e.want = !e.want;  // 先本地翻转，失败回滚；只重绘这一张卡
    card.outerHTML = cardHtml(e);
    try {
      await api("/api/want", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: e.name, want: e.want, note: e.note || "" }) });
      loadPanel();
    } catch (_) {
      e.want = !e.want;
      document.querySelector(`.card[data-name="${CSS.escape(e.name)}"]`).outerHTML = cardHtml(e);
      toast("想装没保存上，再点一次");
    }
    return;
  }
  openDetail(e);
});
$("btnSources").addEventListener("click", openSources);
$("btnReinventory").addEventListener("click", () =>
  toast("重新盘点：对 Muse 说「刷新技能集市」，想装和备注保留"));

/* 首屏：先出概览和已入库当前页，不等源拉完 */
loadPanel().then(() => loadItems()).catch(() =>
  toast("目录没加载出来，可能正在入库，稍等自动重试"));
