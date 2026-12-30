import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Panel = ApiResponse<typeof api, "getPanel">;
type ItemsData = ApiResponse<typeof api, "queryItems">;
type ItemDTO = ItemsData["items"][number];
type Installed = NonNullable<ItemDTO["installed"]>;
type Catalog = NonNullable<ItemDTO["catalog"]>;
type Mark = NonNullable<ItemDTO["mark"]>;

// Muse 适配初筛标记: fit 适合 / pending 待确认（独立仓库还没查
// SKILL.md，查完才判）/ caution 谨慎 / unfit 不适合. Computed
// server-side at store time (see catalog-index.ts) and shipped with
// each page row; reasons show in the card detail.
type FitLevel = "fit" | "pending" | "caution" | "unfit";

type Item = ItemDTO & { nameLower: string };

function buildItem(dto: ItemDTO): Item {
  return { ...dto, nameLower: dto.name.toLowerCase() };
}

type Tab = "all" | "installed" | "uninstalled" | "want";

const PAGE = 60;

// Shortcut for 星数查不到 rows: the same query the server's same-name
// lookup uses (`<name> in:name`, most-starred first), opened on
// GitHub so the user can spot the real repo themselves and paste it
// back into 存来源 in the detail view.
function githubRepoSearchUrl(term: string): string {
  return `https://github.com/search?q=${encodeURIComponent(`${term} in:name`)}&type=repositories&s=stars&o=desc`;
}

// Mirrors the server heuristic: mostly-English text needs a Chinese
// translation before it is shown as the intro. One char pass instead
// of two regex match arrays; this runs over every catalog row.
function needsZh(text: string): boolean {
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

function pickDescription(candidates: (string | undefined)[]): string {
  const present = candidates.filter((c): c is string => !!c);
  return present.find((c) => !needsZh(c)) ?? present[0] ?? "";
}

function safetyLabel(safety: string): string {
  const s = safety.trim().toUpperCase();
  if (s === "SAFE") return "安全";
  if (s === "CAUTION") return "谨慎";
  if (s.includes("CRITICAL")) return "高风险";
  if (s.includes("OFFENSIVE")) return "攻击性风险";
  if (s.includes("UNSAFE")) return "不安全";
  if (s.includes("REJECT")) return "高风险";
  return safety;
}

// Catalog counts reach tens of thousands once a big source lands;
// thousand separators keep them scannable.
function fmtCount(n: number): string {
  return n.toLocaleString("zh-CN");
}

// Sync / bootstrap / translation progress. On a phone a single row of
// [long repo name · counts] [bar] [hint] overflows and clips the hint
// off-screen, so this stacks: title + percent, full-width bar, then
// counts left / hint right. Same shape at every width.
function SyncProgressCard({
  title,
  percent,
  detail,
  hint,
  children,
}: {
  title: ReactNode;
  percent: number | null;
  detail: string;
  hint: string;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="mt-3 rounded-2xl bg-[var(--surface)] px-3.5 py-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 break-all text-[13px] font-medium leading-snug">
          {title}
        </span>
        {percent !== null && (
          <span className="mono shrink-0 text-[13px] font-semibold tabular-nums text-[var(--accent)]">
            {percent}%
          </span>
        )}
      </div>
      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
        <span
          className="block h-full rounded-full bg-[var(--accent)] transition-[width] duration-500"
          style={{ width: `${percent === null ? 8 : Math.min(100, percent)}%` }}
        />
      </span>
      <div className="mt-1.5 flex items-baseline justify-between gap-3 text-[11px] tabular-nums text-[var(--dim)]">
        <span className="min-w-0">{detail}</span>
        <span className="shrink-0">{hint}</span>
      </div>
      {children}
    </div>
  );
}

// A subdirectory entry's parent repo (…/tree/… links). Only when it
// is the list source's own repo do the source repo's stars label the
// card; a cross-repo subdirectory (Composio listing
// anthropics/skills/tree/…/docx) carries its parent repo's stars on
// the entry itself, still labeled 源仓库.
function parentRepoOf(url: string): string {
  const m = url.match(/github\.com\/([\w.-]+\/[\w.-]+?)\/tree\//i);
  return m?.[1] ?? "";
}

function isSameSourceSubdir(
  cat: Catalog | null,
  source: Source | undefined,
): boolean {
  if (!cat || !source) return false;
  const parent = parentRepoOf(cat.url);
  return !!parent && parent.toLowerCase() === source.ownerRepo.toLowerCase();
}

const FIT_LABEL: Record<FitLevel, string> = {
  fit: "适合",
  pending: "待确认",
  caution: "谨慎",
  unfit: "不适合",
};

function formatBytes(n: number): string {
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function formatTime(iso: string | null): string {
  if (!iso) return "未同步";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }
}

// ---------- Small inline icons (no icon package in this artifact) ----------

function IconSearch({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function IconChevronDown({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function IconX({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function IconCheck({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="m4.5 12.5 5 5 10-11" />
    </svg>
  );
}

function IconStar({ filled, className = "h-[18px] w-[18px]" }: { filled: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M12 3.6l2.5 5.2 5.7.7-4.2 4 1.1 5.6L12 16.4l-5.1 2.7L8 13.5 3.8 9.5l5.7-.7L12 3.6z" />
    </svg>
  );
}

// In-button busy indicator: a running action （同步中 / 盘点中 /
// 收录中） spins next to its label instead of just fading out, so
// "working" never looks like "dead".
function Spinner() {
  return <span aria-hidden className="btn-spinner" />;
}

// Card-shaped placeholder shown while a tab / filter / search / sort
// switch loads. Without it keepPreviousData leaves the old list (and
// the old tab counts) on screen with no sign the tap registered, so
// switching read as unresponsive and the counts looked wrong.
const SKELETON_TITLE_WIDTHS = ["w-2/5", "w-3/5", "w-1/3", "w-1/2", "w-2/5", "w-3/5"];

function SkeletonCard({ index }: { index: number }) {
  const titleWidth =
    SKELETON_TITLE_WIDTHS[index % SKELETON_TITLE_WIDTHS.length] ?? "w-2/5";
  return (
    <li
      aria-hidden
      className="relative overflow-hidden rounded-2xl bg-[var(--surface)] py-4 pl-5 pr-4"
    >
      <span className="skeleton-block absolute bottom-4 left-0 top-4 w-1 rounded-full" />
      <div className="flex items-center gap-2">
        <span className={`skeleton-block h-5 rounded-md ${titleWidth}`} />
        <span className="skeleton-block ml-auto h-4 w-12 shrink-0 rounded-md" />
      </div>
      <div className="mt-2.5 flex gap-2">
        <span className="skeleton-block h-6 w-16 rounded-full" />
        <span className="skeleton-block h-6 w-28 rounded-full" />
        <span className="skeleton-block h-6 w-20 rounded-full" />
      </div>
      <span className="skeleton-block mt-3 block h-4 w-full rounded-md" />
      <span className="skeleton-block mt-2 block h-4 w-3/4 rounded-md" />
      <div className="mt-3.5 flex gap-2">
        <span className="skeleton-block h-10 flex-1 rounded-xl" />
        <span className="skeleton-block h-10 w-24 shrink-0 rounded-xl" />
      </div>
    </li>
  );
}

function ListSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div role="status" aria-label="正在加载列表">
      <ul aria-hidden className="mt-3 grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {Array.from({ length: count }, (_, i) => (
          <SkeletonCard key={i} index={i} />
        ))}
      </ul>
    </div>
  );
}

// Bottom sheet replacing the native <select> popups, which render as
// a full-screen system list on phones and clash with the panel.
function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center lg:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="sheet-backdrop absolute inset-0 h-full w-full bg-black/45"
      />
      <div className="sheet-panel relative mx-auto flex max-h-[78dvh] w-full max-w-3xl flex-col rounded-t-2xl bg-[var(--surface)] text-[var(--text)] shadow-2xl lg:max-h-[82dvh] lg:max-w-xl lg:rounded-2xl">
        <div className="flex shrink-0 flex-col items-center px-4 pt-2">
          <span aria-hidden className="h-1 w-9 rounded-full bg-[var(--border)]" />
          <div className="flex w-full items-center justify-between pb-1 pt-2">
            <h2 className="text-base font-semibold">{title}</h2>
            <button
              type="button"
              aria-label={`关闭${title}`}
              onClick={onClose}
              className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)]"
            >
              <IconX />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function SheetOption({
  label,
  sub,
  count,
  selected,
  onSelect,
}: {
  label: string;
  sub?: string;
  count?: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`flex w-full items-center gap-3 px-4 py-3 text-left ${
        selected ? "bg-[var(--surface-alt)]" : ""
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[15px] ${selected ? "font-semibold" : ""}`}>
          {label}
        </span>
        {sub && <span className="mt-1 block truncate text-xs text-[var(--dim)]">{sub}</span>}
      </span>
      {count !== undefined && (
        <span className="mono shrink-0 text-xs tabular-nums text-[var(--dim)]">{fmtCount(count)}</span>
      )}
      <span className={`w-5 shrink-0 ${selected ? "text-[var(--accent)]" : "text-transparent"}`}>
        <IconCheck />
      </span>
    </button>
  );
}

type Source = Panel["sources"][number];

type SkillCardProps = {
  item: Item;
  isOpen: boolean;
  copied: boolean;
  skillMdChecking: boolean;
  skillMdCheckFailed: boolean;
  onRetrySkillMd: (catalogId: number) => void;
  starsLabel: string;
  sourceName: string;
  catSource: Source | undefined;
  noteValue: string;
  sourceValue: string;
  onToggleDetail: (key: string) => void;
  onOpenDetail: (key: string) => void;
  onCopy: (item: Item) => void;
  onToggleWant: (item: Item, want: boolean) => void;
  onNoteChange: (key: string, value: string) => void;
  onSaveNote: (item: Item, note: string) => void;
  onSourceChange: (key: string, value: string) => void;
  onSaveSource: (item: Item, url: string) => void;
};

// Memoized: with stable callbacks and Item identity reuse, a parent
// re-render (typing, toast, translation patch) only re-renders the
// cards whose own props actually changed.
const SkillCard = memo(function SkillCard({
  item,
  isOpen,
  copied,
  skillMdChecking,
  skillMdCheckFailed,
  onRetrySkillMd,
  starsLabel,
  sourceName,
  catSource,
  noteValue,
  sourceValue,
  onToggleDetail,
  onOpenDetail,
  onCopy,
  onToggleWant,
  onNoteChange,
  onSaveNote,
  onSourceChange,
  onSaveSource,
}: SkillCardProps) {
  const cat = item.catalog;
  const isSubdir = !!cat?.url.includes("/tree/");
  // Search by the dead repo's own name when we have one (it may have
  // been renamed), otherwise by the skill / repo name on the card.
  const starsSearchUrl = githubRepoSearchUrl(
    item.installed?.starsRepo?.split("/").pop() || item.name,
  );
  const health = item.installed?.health ?? "";
  const want = !item.installed && !!(item.mark?.wantInstall || item.mark?.starred);
  // One left rail per card: the only status color on the card.
  const railColor = item.installed
    ? health === "yellow"
      ? "var(--amber)"
      : health === "orange" || health === "red"
        ? "var(--red)"
        : "var(--green)"
    : want
      ? "var(--accent)"
      : "var(--border)";
  return (
    <li
      onClick={() => onToggleDetail(item.key)}
      className="skill-card relative cursor-pointer overflow-hidden rounded-2xl bg-[var(--surface)] py-4 pl-5 pr-4"
    >
      <span
        aria-hidden
        className="absolute bottom-4 left-0 top-4 w-1 rounded-full"
        style={{ backgroundColor: railColor }}
      />
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-label={`${isOpen ? "收起" : "展开"} ${item.name} 详情`}
          aria-expanded={isOpen}
          onClick={(e) => {
            e.stopPropagation();
            onToggleDetail(item.key);
          }}
          className="mono min-h-0 min-w-0 flex-1 break-all text-left text-[15px] font-bold leading-snug"
        >
          {item.name}
        </button>
        {starsLabel === "星数查不到" ? (
          <a
            href={starsSearchUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`星数查不到，在 GitHub 搜索 ${item.name} 的仓库`}
            onClick={(e) => e.stopPropagation()}
            className="mono -my-1.5 shrink-0 whitespace-nowrap px-1 py-2.5 text-xs font-medium tabular-nums text-[var(--accent)] underline decoration-dotted underline-offset-2"
          >
            星数查不到 · 去搜 ↗
          </a>
        ) : (
          starsLabel && (
            <span className="mono shrink-0 pt-1 text-xs tabular-nums text-[var(--dim)]">
              {starsLabel}
            </span>
          )
        )}
        <span
          aria-hidden
          className={`shrink-0 pt-1 text-[var(--dim)] transition-transform ${isOpen ? "rotate-180" : ""}`}
        >
          <IconChevronDown className="h-4 w-4" />
        </span>
      </div>

      {/* Tags: status + Muse 适配 carry color; category and safety
          stay neutral. */}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
        {item.installed ? (
          <span className="inline-flex h-6 items-center rounded-full bg-[var(--green-bg)] px-2 font-medium leading-none text-[var(--green)]">
            已安装 · {item.installed.sourceType === "custom" ? "自定义" : "系统自带"}
          </span>
        ) : (
          <span className="inline-flex h-6 items-center rounded-full bg-[var(--surface-alt)] px-2 font-medium leading-none text-[var(--dim)]">
            未安装
          </span>
        )}
        <button
          type="button"
          aria-label={`${item.name} Muse 适配${FIT_LABEL[item.fit]}，查看标记依据`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenDetail(item.key);
          }}
          className={`inline-flex h-6 min-h-0 items-center rounded-full px-2 font-medium leading-none ${
            item.fit === "fit"
              ? "bg-[var(--green-bg)] text-[var(--green)]"
              : item.fit === "pending"
                ? "bg-[var(--surface-alt)] text-[var(--dim)]"
                : item.fit === "caution"
                  ? "bg-[var(--amber-bg)] text-[var(--amber)]"
                  : "bg-[var(--red-bg)] text-[var(--red)]"
          }`}
        >
          Muse适配：{FIT_LABEL[item.fit]}
        </button>
        {item.category && (
          <span className="inline-flex h-6 items-center rounded-full bg-[var(--surface-alt)] px-2 leading-none text-[var(--dim)]">
            {item.catLabel}
          </span>
        )}
        {item.catalog?.safety && (
          <button
            type="button"
            aria-label={`${item.name} 安全评级 ${safetyLabel(item.catalog.safety)}，查看评级说明`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetail(item.key);
            }}
            className="inline-flex h-6 min-h-0 items-center rounded-full bg-[var(--surface-alt)] px-2 leading-none text-[var(--dim)] underline decoration-dotted underline-offset-2"
          >
            安全评级：{safetyLabel(item.catalog.safety)}
          </button>
        )}
      </div>

      {item.description && (
        <p className={`mt-2 text-sm leading-relaxed text-[var(--dim)] ${isOpen ? "" : "clamp2"}`}>
          {item.description}
        </p>
      )}
      {item.mark?.note && !isOpen && (
        <p className="mt-1 text-xs text-[var(--dim)]">备注：{item.mark.note}</p>
      )}

      {isOpen && (
        <div
          className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--dim)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="rounded-xl bg-[var(--surface-alt)] p-3">
            <p className="font-medium text-[var(--text)]">
              Muse 适配：{FIT_LABEL[item.fit]}
            </p>
            <p className="mt-1">
              依据：{item.fitReasons.join("；")}。
              {item.installed
                ? ""
                : item.fit === "pending"
                  ? "还没查完这个仓库有没有 SKILL.md，所以先标待确认，不提前判谨慎；查完再改适合或谨慎。装之前 Muse 会先审计依赖和许可再确认。"
                  : cat?.skillMdCheckedAt
                    ? "SKILL.md 已现查仓库确认；其余按简介、分类和安全评级初筛，不是逐个实测；装之前 Muse 会先审计依赖和许可再确认。"
                    : "这是按简介、分类和安全评级做的初筛，不是逐个实测；装之前 Muse 会先审计依赖和许可再确认。"}
            </p>
            {skillMdChecking && (
              <p className="mt-1">正在查仓库有没有 SKILL.md…</p>
            )}
            {!skillMdChecking && skillMdCheckFailed && cat && (
              <p className="mt-1">
                这次没查成（网络或 GitHub 限流），所以还停在待确认。{" "}
                <button
                  type="button"
                  aria-label={`重新查 ${item.name} 仓库有没有 SKILL.md`}
                  onClick={() => onRetrySkillMd(cat.id)}
                  className="min-h-0 font-medium text-[var(--accent)] underline decoration-dotted underline-offset-2"
                >
                  重新查
                </button>
              </p>
            )}
            {!skillMdChecking && cat?.skillMdCheckedAt && (
              <p className="mt-1">
                {cat.skillMdPath
                  ? `仓库核查（${formatTime(cat.skillMdCheckedAt)}）：带 SKILL.md${cat.skillMdPath !== "SKILL.md" ? `（${cat.skillMdPath}）` : ""}。`
                  : `仓库核查（${formatTime(cat.skillMdCheckedAt)}）：根目录等常见位置没找到 SKILL.md。`}
              </p>
            )}
          </div>
          {item.catalog?.safety && (
            <div className="rounded-xl bg-[var(--surface-alt)] p-3">
              <p className="font-medium text-[var(--text)]">
                安全评级：{safetyLabel(item.catalog.safety)}
              </p>
              <p className="mt-1">
                {item.catalog.safety === "SAFE"
                  ? "收录源给出的评级为安全。集市只转述源的评级，没有逐项审查理由；安装时 Muse 仍会先审计再装。"
                  : "收录源对这个 skill 给了谨慎/风险评级，集市没有更细的逐项理由。安装前让 Muse 先审计脚本与外联，确认后再装。"}
              </p>
              {item.catalog.safetyUrl && (
                <a
                  href={item.catalog.safetyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-block font-medium text-[var(--accent)]"
                >
                  查看评级详情 ↗
                </a>
              )}
            </div>
          )}
          {item.fullName !== item.name && (
            <p className="mono break-all">{item.fullName}</p>
          )}
          {item.url && (
            <p>
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[var(--accent)]"
              >
                在 GitHub 打开 ↗
              </a>
            </p>
          )}
          {cat && isSubdir && !item.installed?.starsText && (
            <p>
              这个 skill 在源仓库 {parentRepoOf(cat.url) || catSource?.ownerRepo || ""}{" "}
              的子目录里，没有独立的仓库星数
              {cat.starsText
                ? `；源仓库共 ★ ${cat.starsNum.toLocaleString()}（${formatTime(cat.starsCheckedAt)} 查）`
                : isSameSourceSubdir(cat, catSource) && catSource?.starsText
                  ? `；源仓库共 ★ ${catSource.starsNum.toLocaleString()}（${formatTime(catSource.starsCheckedAt)} 查）`
                  : "，源仓库星数正在查"}
              。
            </p>
          )}
          {cat && !isSubdir && cat.starsCheckedAt && cat.starsText && !item.installed?.starsText && (
            <p>
              GitHub 星数 ★ {cat.starsNum.toLocaleString()}（
              {formatTime(cat.starsCheckedAt)} 查）。
            </p>
          )}
          {cat && !isSubdir && !cat.starsCheckedAt && cat.starsText && !item.installed?.starsText && (
            <p>
              星数 ★ {cat.starsNum.toLocaleString()}{" "}
              来自收录源的目录快照，可能和 GitHub 当前值有出入；查看时会核对更新。
            </p>
          )}
          {cat && !isSubdir && cat.starsCheckedAt && !cat.starsText && !item.installed?.starsText && (
            <p>
              GitHub 上查不到这个仓库的星数（可能已改名或删除）。{" "}
              <a
                href={starsSearchUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`在 GitHub 搜索 ${item.name} 的同名仓库`}
                className="font-medium text-[var(--accent)]"
              >
                去 GitHub 搜同名仓库 ↗
              </a>
            </p>
          )}
          {item.installed?.sourceType === "custom" && item.installed.starsText && (
            <p>
              {item.installed.sourceOrigin === "memory" ||
              item.installed.starsOrigin === "memory"
                ? item.installed.starsKind === "source"
                  ? `来源：记忆/安装记录——这个 skill 在 ${item.installed.starsRepo} 仓库里（合集子目录或改过名，GitHub 同名搜索认不准），没有独立星数；源仓库共 ★ ${item.installed.starsNum.toLocaleString()}（${formatTime(item.installed.starsCheckedAt)} 查）。不对的话在下面改来源链接。`
                  : `来源：记忆/安装记录——来源仓库 ${item.installed.starsRepo}，GitHub 星数 ★ ${item.installed.starsNum.toLocaleString()}（${formatTime(item.installed.starsCheckedAt)} 查）。不对的话在下面改来源链接。`
                : item.installed.starsKind === "source"
                  ? `这个 skill 在 ${item.installed.starsRepo} 仓库的子目录里，没有独立星数；源仓库共 ★ ${item.installed.starsNum.toLocaleString()}（${formatTime(item.installed.starsCheckedAt)} 查）。`
                  : item.installed.starsOrigin === "search"
                    ? `本地盘点没记来源，按 GitHub 同名仓库匹配到 ${item.installed.starsRepo}，★ ${item.installed.starsNum.toLocaleString()}（${formatTime(item.installed.starsCheckedAt)} 查）。匹配不对的话，在下面改来源链接。`
                    : item.installed.starsOrigin === "catalog"
                      ? `星数来自收录目录里匹配到的仓库 ${item.installed.starsRepo}：★ ${item.installed.starsNum.toLocaleString()}（${formatTime(item.installed.starsCheckedAt)} 查）。`
                      : `来源仓库 ${item.installed.starsRepo}，GitHub 星数 ★ ${item.installed.starsNum.toLocaleString()}（${formatTime(item.installed.starsCheckedAt)} 查）。`}
            </p>
          )}
          {item.installed?.sourceType === "custom" &&
            item.installed.sourceOrigin === "memory" &&
            item.installed.sourceUrl &&
            !item.installed.starsText &&
            !item.installed.starsCheckedAt &&
            !cat && (
              <p>
                来源：记忆/安装记录——来源仓库{" "}
                {item.installed.sourceUrl.replace(/^https?:\/\/github\.com\//i, "")}
                ，星数查询中。不对的话在下面改来源链接。
              </p>
            )}
          {item.installed?.sourceType === "custom" &&
            !item.installed.starsText &&
            item.installed.starsCheckedAt &&
            (!cat || (!isSubdir && !cat.starsCheckedAt)) && (
              <p>
                {item.installed.starsRepo
                  ? item.installed.sourceOrigin === "memory"
                    ? `来源：记忆/安装记录里记的仓库 ${item.installed.starsRepo} 在 GitHub 上查不到了（可能已改名或删除），所以暂时没星数。`
                    : `来源仓库 ${item.installed.starsRepo} 在 GitHub 上查不到了（可能已改名或删除），所以暂时没星数。`
                  : "本地盘点没记这个 skill 的来源仓库，GitHub 同名搜索和记忆/安装记录里也没法确定是哪个（可能是自己写的、改过名，或在某个合集仓库的子目录里），所以暂时没星数。"}{" "}
                <a
                  href={starsSearchUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`在 GitHub 搜索 ${item.name} 的同名仓库`}
                  className="font-medium text-[var(--accent)]"
                >
                  去 GitHub 搜同名仓库 ↗
                </a>
                ，找到后把仓库链接贴到下面就能显示。
              </p>
            )}
          {item.catalog && (
            <p>
              收录源：{sourceName}
              {item.alsoIn.length > 0
                ? ` · 另被 ${item.alsoIn.join("、")} 收录（重复已合并成这一张卡）`
                : ""}
              {item.catalog.description &&
              item.catalog.description !== item.description
                ? ` · 原文描述：${item.catalog.description}`
                : ""}
            </p>
          )}
          {item.installed && (
            <>
              {item.installed.intro &&
                item.installed.intro !== item.description && (
                  <p className="break-words">原文介绍：{item.installed.intro}</p>
                )}
              <p>
                说明文件 {formatBytes(item.installed.skillMdBytes)}
                {item.installed.hasScripts ? " · 含脚本" : ""}
                {item.installed.hasReferences ? " · 含参考资料" : ""}
                {item.installed.hasTemplates ? " · 含模板" : ""}
                {item.installed.mentionsKey ? " · 提及 API Key / 付费" : ""}
                {" · 使用记录未知"}
              </p>
              {item.installed.healthReasons.length > 0 && (
                <p>健康提示：{item.installed.healthReasons.join("；")}</p>
              )}
              <p className="mono break-all text-[var(--text)]">
                {item.installed.callExample}
              </p>
            </>
          )}
          {item.installed?.sourceType === "custom" && (
            <div className="flex gap-2 pt-1">
              <input
                {...FIELDS.setInstalledSource.url}
                aria-label={`给 ${item.name} 填 GitHub 来源仓库链接`}
                placeholder="来源仓库链接：https://github.com/owner/repo"
                value={sourceValue}
                onChange={(e) => onSourceChange(item.key, e.target.value)}
                className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)]"
              />
              <button
                type="button"
                aria-label={`保存 ${item.name} 的来源仓库链接`}
                onClick={() => onSaveSource(item, sourceValue)}
                className="flex h-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] px-3 text-sm font-medium text-[var(--text)]"
              >
                存来源
              </button>
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <input
              {...FIELDS.setMark.note}
              aria-label={`给 ${item.name} 写备注`}
              placeholder="写个备注，比如：抖音简笔画升级候选"
              value={noteValue}
              onChange={(e) => onNoteChange(item.key, e.target.value)}
              className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)]"
            />
            <button
              type="button"
              aria-label={`保存 ${item.name} 的备注`}
              onClick={() => onSaveNote(item, noteValue)}
              className="flex h-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] px-3 text-sm font-medium text-[var(--text)]"
            >
              存备注
            </button>
          </div>
        </div>
      )}

      {/* Fixed grid: same two columns on every card.
          Primary is always orange; want is a clear two-state. */}
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_96px] gap-2">
        <button
          type="button"
          aria-label={
            item.installed
              ? `复制 ${item.name} 的调用示例`
              : `复制 ${item.name} 的安装请求`
          }
          onClick={(e) => {
            e.stopPropagation();
            onCopy(item);
          }}
          className={`btn flex h-10 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 text-[13px] font-medium ${
            copied
              ? "bg-[var(--green)] text-white"
              : "bg-[var(--accent)] text-[var(--on-accent)]"
          }`}
        >
          {copied && <IconCheck className="h-4 w-4" />}
          {copied
            ? "已复制，去粘贴"
            : item.installed
              ? "复制调用示例"
              : "复制安装请求"}
        </button>
        {item.installed ? (
          <span
            aria-label={`${item.name} 已安装`}
            className="flex h-10 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[13px] font-medium text-[var(--dim)]"
          >
            ✓ 已安装
          </span>
        ) : (
          <button
            type="button"
            aria-label={`${want ? "取消想装" : "标记想装"} ${item.name}`}
            aria-pressed={want}
            onClick={(e) => {
              e.stopPropagation();
              onToggleWant(item, want);
            }}
            className={`btn flex h-10 items-center justify-center whitespace-nowrap rounded-xl border text-[13px] font-medium ${
              want
                ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
            }`}
          >
            {want ? "✓ 已想装" : "＋ 想装"}
          </button>
        )}
      </div>
    </li>
  );
});

export function App() {
  const queryClient = useQueryClient();
  const panel = useQuery({
    queryKey: ["panel"],
    queryFn: () => api.getPanel({}),
    // The shell payload is sources + pre-aggregated counts + meta —
    // no catalog rows (those page through queryItems below), so it
    // stays tiny at any catalog size. It only changes through this
    // page's own actions, a source sync, an inventory rescan, or the
    // daily refresh — don't refetch on every focus/remount, and only
    // poll while a rescan is actually running.
    staleTime: 5 * 60_000,
    // Opening during a big source import can make the shell query
    // hang or fail until the import lands; keep retrying with
    // backoff instead of dead-ending on the error screen.
    retry: 20,
    retryDelay: (attempt) => Math.min(1500 + attempt * 500, 5000),
    refetchInterval: (query) => {
      // Poll while a catalog sync / the default-source bootstrap is
      // importing (progress bar) or an inventory rescan is running;
      // otherwise stay quiet.
      if (query.state.data?.meta.syncProgress) return 2500;
      if (query.state.data?.meta.bootstrap) return 2500;
      return query.state.data?.meta.inventoryStatus === "running" ? 8000 : false;
    },
  });
  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["panel"] }),
    [queryClient],
  );
  // Source add/sync/remove changes the catalog itself: the shell,
  // the current page (which carries the faceted tab counts) and the
  // filter-sheet counts all move together.
  const invalidateAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["panel"] });
    queryClient.invalidateQueries({ queryKey: ["panel-items"] });
    queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
  }, [queryClient]);
  // If the first load drags (big catalog, or a source still
  // importing), say so instead of leaving a silent spinner.
  const [panelSlow, setPanelSlow] = useState(false);
  useEffect(() => {
    if (!panel.isPending) {
      setPanelSlow(false);
      return;
    }
    const timer = setTimeout(() => setPanelSlow(true), 6000);
    return () => clearTimeout(timer);
  }, [panel.isPending]);

  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [fitFilter, setFitFilter] = useState<"" | FitLevel>("");
  const [sort, setSort] = useState<"stars" | "name">("stars");
  const [searchFocused, setSearchFocused] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  }, []);
  const [shown, setShown] = useState(PAGE);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [showSources, setShowSources] = useState(false);
  const [newSourceUrl, setNewSourceUrl] = useState("");
  const [newSourceName, setNewSourceName] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const [sheet, setSheet] = useState<null | "category" | "source" | "sort" | "fit">(null);
  const [sheetSearch, setSheetSearch] = useState("");
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [sourceDraft, setSourceDraft] = useState<Record<string, string>>({});

  // Typing stays instant; the server search runs on the deferred
  // value. The list query carries tab/search/category/source/fit/
  // sort to the server and only ever receives the current page
  // (limit grows with 显示更多）, so a 267k-entry source costs the
  // same as an 8k one.
  const deferredSearch = useDeferredValue(search);
  const itemsQuery = useQuery({
    queryKey: [
      "panel-items",
      tab,
      deferredSearch.trim(),
      category,
      sourceFilter,
      fitFilter,
      sort,
      shown,
    ],
    queryFn: () =>
      api.queryItems({
        tab,
        q: deferredSearch.trim(),
        category,
        source: sourceFilter,
        fit: fitFilter,
        sort,
        offset: 0,
        limit: shown,
      }),
    placeholderData: keepPreviousData,
    // Session cache: revisiting a tab/filter/search combo renders
    // instantly from cache (stale entries refetch in the background
    // past 5 minutes, matching the shell). Every mutation that moves
    // the list invalidates panel-items, so a long staleTime cannot
    // strand the user on pre-change rows.
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 12,
    retryDelay: (attempt) => Math.min(1500 + attempt * 500, 5000),
  });
  // Switching tab/search/category/source/fit/sort keeps the previous
  // page as placeholder data — including its faceted tab counts and
  // 筛出 total, which describe the OLD combo. Until the new page
  // lands, show skeleton cards and pending counts instead of stale
  // numbers that look like the filter didn't apply. 显示更多 only
  // grows `shown` (same combo), so it keeps the list and appends
  // skeleton cards at the bottom instead.
  const listCombo = [
    tab,
    deferredSearch.trim(),
    category,
    sourceFilter,
    fitFilter,
    sort,
  ].join("\u0000");
  const settledComboRef = useRef<string | null>(null);
  useEffect(() => {
    if (!itemsQuery.isPlaceholderData && itemsQuery.data) {
      settledComboRef.current = listCombo;
    }
  }, [itemsQuery.isPlaceholderData, itemsQuery.data, listCombo]);
  const listSwitching =
    itemsQuery.isPlaceholderData &&
    !itemsQuery.error &&
    settledComboRef.current !== null &&
    settledComboRef.current !== listCombo;
  const listLoadingMore =
    itemsQuery.isPlaceholderData && !itemsQuery.error && !listSwitching;
  const listLoading = itemsQuery.isPending || listSwitching;
  // Filter-sheet counts for the current combo, prefetched while idle
  // and on filter-button hover/press, so opening a sheet renders
  // from cache instead of sitting on the 正在统计 skeleton. The
  // server answers from its persistent count cache; this keeps the
  // round trip off the tap path entirely. React Query dedupes
  // same-key prefetches and the sheet query itself, so rapid filter
  // switching never queues duplicate count requests.
  const prefetchFilterCounts = useCallback(() => {
    void queryClient.prefetchQuery({
      queryKey: [
        "filter-counts",
        tab,
        deferredSearch.trim(),
        category,
        sourceFilter,
        fitFilter,
      ],
      queryFn: () =>
        api.getFilterCounts({
          tab,
          q: deferredSearch.trim(),
          category,
          source: sourceFilter,
          fit: fitFilter,
        }),
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
    });
  }, [queryClient, tab, deferredSearch, category, sourceFilter, fitFilter]);
  // Warm the other tabs' first pages while idle, so switching tabs
  // renders from cache instead of waiting on the server round trip
  // (the list query over a 70k catalog is the slow part). Filters
  // (search/category/source/fit) all carry across a tab switch —
  // the tab counts are faceted on them, so the number on a tab is
  // exactly what switching to it shows — and the prefetched key
  // carries the same combo a switch will request.
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const t of ["all", "installed", "uninstalled", "want"] as Tab[]) {
        if (t === tab) continue;
        void queryClient.prefetchQuery({
          queryKey: [
            "panel-items",
            t,
            deferredSearch.trim(),
            category,
            sourceFilter,
            fitFilter,
            sort,
            PAGE,
          ],
          queryFn: () =>
            api.queryItems({
              tab: t,
              q: deferredSearch.trim(),
              category,
              source: sourceFilter,
              fit: fitFilter,
              sort,
              offset: 0,
              limit: PAGE,
            }),
          staleTime: 5 * 60_000,
          gcTime: 30 * 60_000,
        });
      }
      // Same idle beat warms the filter-sheet counts for the combo
      // on screen (all three sheets share one counts payload).
      prefetchFilterCounts();
    }, 600);
    return () => clearTimeout(timer);
  }, [
    tab,
    deferredSearch,
    category,
    sourceFilter,
    fitFilter,
    sort,
    queryClient,
    prefetchFilterCounts,
  ]);
  const suggestQuery = useQuery({
    queryKey: ["panel-suggest", deferredSearch.trim()],
    queryFn: () => api.suggestItems({ q: deferredSearch.trim() }),
    enabled: deferredSearch.trim().length > 0,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
  // Filter-sheet counts are faceted server-side: each option's number
  // reflects the current tab/search/other filters, zero options are
  // omitted. Keyed by the exact filter combo so a sheet never shows
  // another combo's numbers; prefetched while idle and on button
  // hover/press (above), so the sheet normally opens on cached
  // numbers with no skeleton. Sort and paging are not in the key —
  // they don't move counts, so they never refetch them.
  const filterCountsQuery = useQuery({
    queryKey: [
      "filter-counts",
      tab,
      deferredSearch.trim(),
      category,
      sourceFilter,
      fitFilter,
    ],
    queryFn: () =>
      api.getFilterCounts({
        tab,
        q: deferredSearch.trim(),
        category,
        source: sourceFilter,
        fit: fitFilter,
      }),
    enabled: sheet === "category" || sheet === "source" || sheet === "fit",
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });

  // Patch cached data in place for high-frequency updates （想装/备注、
  // 翻译、星数） instead of refetching: the shell (sources/counts/
  // meta) and every cached items page. Only the current page is ever
  // in memory, so these patches are trivially cheap now.
  const patchPanel = useCallback(
    (updater: (p: Panel) => Panel) => {
      queryClient.setQueryData<Panel>(["panel"], (old) => (old ? updater(old) : old));
    },
    [queryClient],
  );
  const patchItems = useCallback(
    (updater: (d: ItemsData) => ItemsData) => {
      queryClient.setQueriesData<ItemsData>({ queryKey: ["panel-items"] }, (old) =>
        old ? updater(old) : old,
      );
    },
    [queryClient],
  );
  const patchMark = useCallback(
    (
      key: string,
      partial: { starred?: boolean; wantInstall?: boolean; note?: string } | null,
    ) => {
      patchItems((d) => ({
        ...d,
        items: d.items.map((item) => {
          if (item.key !== key) return item;
          if (partial === null) return { ...item, mark: null };
          return {
            ...item,
            mark: {
              key,
              starred: partial.starred ?? item.mark?.starred ?? false,
              wantInstall: partial.wantInstall ?? item.mark?.wantInstall ?? false,
              note: partial.note ?? item.mark?.note ?? "",
            },
          };
        }),
      }));
    },
    [patchItems],
  );
  const patchTranslations = useCallback(
    (translations: { original: string; zh: string }[]) => {
      if (!translations.length) return;
      const map = new Map(translations.map((t) => [t.original, t.zh]));
      if (map.size) {
        patchItems((d) => ({
          ...d,
          items: d.items.map((item) => {
            const catalog =
              item.catalog && !item.catalog.descriptionZh
                ? (() => {
                    const zh = map.get(item.catalog.description);
                    return zh ? { ...item.catalog, descriptionZh: zh } : item.catalog;
                  })()
                : item.catalog;
            const installed = item.installed
              ? (() => {
                  const zh = !item.installed.introZh
                    ? map.get(item.installed.intro)
                    : map.get(item.installed.introZh);
                  return zh ? { ...item.installed, introZh: zh } : item.installed;
                })()
              : item.installed;
            if (catalog === item.catalog && installed === item.installed) return item;
            return {
              ...item,
              catalog,
              installed,
              description: pickDescription([
                catalog?.descriptionZh,
                installed?.introZh,
                catalog?.description,
                installed?.intro,
              ]),
            };
          }),
        }));
      }
    },
    [patchItems],
  );
  const patchStars = useCallback(
    (
      entryUpdates: {
        id: number;
        starsText: string;
        starsNum: number;
        starsCheckedAt: string;
      }[],
      sourceUpdates: {
        id: number;
        starsNum: number;
        starsText: string;
        starsCheckedAt: string;
      }[],
    ) => {
      if (!entryUpdates.length && !sourceUpdates.length) return;
      const byEntry = new Map(entryUpdates.map((u) => [u.id, u]));
      const bySource = new Map(sourceUpdates.map((u) => [u.id, u]));
      patchItems((d) => ({
        ...d,
        items: d.items.map((item) => {
          if (!item.catalog) return item;
          const u = byEntry.get(item.catalog.id);
          const su = bySource.get(item.catalog.sourceId);
          if (!u && !su) return item;
          return {
            ...item,
            catalog: u
              ? {
                  ...item.catalog,
                  starsText: u.starsText,
                  starsNum: u.starsNum,
                  starsCheckedAt: u.starsCheckedAt,
                }
              : item.catalog,
            // Only a same-source subdirectory entry displays the
            // list source's stars; a cross-repo subdirectory entry
            // carries its parent repo's stars in catalog.starsText
            // and must not be overwritten with the list's.
            sourceStars:
              su &&
              item.catalog.url.includes("/tree/") &&
              !item.catalog.starsText
                ? su.starsNum
                : item.sourceStars,
          };
        }),
      }));
      if (bySource.size) {
        patchPanel((p) => ({
          ...p,
          sources: p.sources.map((src) => {
            const u = bySource.get(src.id);
            return u
              ? {
                  ...src,
                  starsNum: u.starsNum,
                  starsText: u.starsText,
                  starsCheckedAt: u.starsCheckedAt,
                }
              : src;
          }),
        }));
      }
    },
    [patchItems, patchPanel],
  );

  const patchInstalledStars = useCallback(
    (
      updates: {
        folder: string;
        starsText: string;
        starsNum: number;
        starsRepo: string;
        starsKind: string;
        starsOrigin: string;
        starsCheckedAt: string;
      }[],
    ) => {
      if (!updates.length) return;
      const byFolder = new Map(updates.map((u) => [u.folder, u]));
      patchItems((d) => ({
        ...d,
        items: d.items.map((item) => {
          if (!item.installed) return item;
          const u = byFolder.get(item.installed.folder);
          return u
            ? {
                ...item,
                installed: {
                  ...item.installed,
                  starsText: u.starsText,
                  starsNum: u.starsNum,
                  starsRepo: u.starsRepo,
                  starsKind: u.starsKind,
                  starsOrigin: u.starsOrigin,
                  starsCheckedAt: u.starsCheckedAt,
                },
              }
            : item;
        }),
      }));
    },
    [patchItems],
  );

  const setMark = useMutation({
    mutationFn: (args: {
      key: string;
      starred?: boolean;
      wantInstall?: boolean;
      note?: string;
    }) => api.setMark(args),
    // Optimistic: the card updates on tap; the server write confirms
    // in the background. On settle only the shell counts and the
    // current page refetch (both tiny now), so 想装 tab membership
    // and counts land exactly.
    onMutate: (args) => {
      let prev: Mark | null = null;
      for (const [, d] of queryClient.getQueriesData<ItemsData>({
        queryKey: ["panel-items"],
      })) {
        const found = d?.items.find((i) => i.key === args.key);
        if (found) {
          prev = found.mark;
          break;
        }
      }
      patchMark(args.key, args);
      return { prev };
    },
    onError: (_error, args, context) => {
      patchMark(args.key, context?.prev ?? null);
      setNotice("保存失败，再试一次。");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["panel"] });
      queryClient.invalidateQueries({ queryKey: ["panel-items"] });
      queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
    },
  });
  const addSource = useMutation({
    mutationFn: () => api.addSource({ url: newSourceUrl.trim(), name: newSourceName.trim() }),
    onSuccess: (r) => {
      if (r.ok) {
        setNewSourceUrl("");
        setNewSourceName("");
        setSourceError("");
        setNotice(
          r.kind === "list"
            ? `源已添加，收录 ${r.count} 个 skill。`
            : "源已添加，收录了这个仓库。",
        );
      } else {
        setSourceError(r.error ?? "添加失败。");
      }
    },
    onError: () => setSourceError("添加失败，检查网络后再试。"),
    onSettled: invalidateAll,
  });
  const syncSource = useMutation({
    mutationFn: (id: number) => api.syncSource({ id }),
    onSuccess: (r) =>
      setNotice(r.ok ? `同步完成，目录共 ${r.count} 条。` : `同步失败：${r.error ?? ""}`),
    onError: () => setNotice("同步失败，旧目录已保留。"),
    onSettled: invalidateAll,
  });
  const removeSource = useMutation({
    mutationFn: (id: number) => api.removeSource({ id }),
    onSuccess: () => {
      setConfirmRemove(null);
      setNotice("源已移除，它收录的目录条目也一并清除了。");
    },
    onError: (e) =>
      setNotice(e instanceof Error && e.message ? e.message : "移除失败，再试一次。"),
    onSettled: invalidateAll,
  });
  // Default-source bootstrap: fired once on open when the first
  // import is still pending (fresh panel, or a killed post-submit
  // run), and by the 恢复缺失的默认源 button with force. The import
  // itself runs server-side with progress; this mutation just kicks
  // it off and refreshes counts when it settles.
  const bootstrapFiredRef = useRef(false);
  const ensureDefaultSources = useMutation({
    mutationFn: (force: boolean) => api.ensureDefaultSources({ force }),
    onSuccess: (r) => {
      if (r.alreadyRunning) return;
      const listedNote =
        r.listed > 0
          ? `其余 ${r.listed} 个默认源只列在源管理里，点「同步」才入库。`
          : "";
      if (r.failed > 0) {
        setNotice(
          `默认源入库完成：${r.done}/${r.total} 个自动入库源上架，${r.failed} 个失败，可在源管理里点同步重试。${listedNote}`,
        );
      } else if (r.total > 0) {
        setNotice(
          `默认源入库完成：${r.done}/${r.total} 个自动入库源已上架。${listedNote}`,
        );
      }
    },
    onError: () => {},
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["panel"] });
      queryClient.invalidateQueries({ queryKey: ["panel-items"] });
      queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
    },
  });
  const refreshInventory = useMutation({
    mutationFn: () => api.refreshInventory({}),
    onSuccess: (r) =>
      setNotice(
        r.ok
          ? "已让 Muse 重新盘点已安装的 skill，完成后这里会自动更新。"
          : "盘点任务没能启动，稍后再试。",
      ),
    onError: () => setNotice("盘点任务没能启动，稍后再试。"),
    onSettled: invalidate,
  });

  // English intros translate to Chinese for the current page only:
  // opening the panel / switching tab or filter / 显示更多 (next
  // page) translates the rows that just came on screen, and nothing
  // else — no background drain of the whole catalog. Translations
  // are stored server-side, so a page translated once stays Chinese.
  const attemptedRef = useRef<Set<string>>(new Set());
  const translateVisible = useMutation({
    mutationFn: (args: { catalogIds: number[]; installedFolders: string[] }) =>
      api.translateVisible(args),
    onSuccess: (r) => patchTranslations(r.translations),
    // A failed page translation un-marks its rows so the next page
    // change (or filter/tab switch back) retries them instead of
    // leaving them English for the whole session.
    onError: (_error, args) => {
      for (const id of args.catalogIds) attemptedRef.current.delete(`c${id}`);
      for (const folder of args.installedFolders) {
        attemptedRef.current.delete(`i${folder}`);
      }
    },
  });

  // Star counts for the rows on screen: sources that carry none get
  // looked up on GitHub when viewed （独立仓库查它自己的，子目录里的
  // 查源仓库的并标明）, instead of leaving the space blank.
  const [fetchingStarIds, setFetchingStarIds] = useState<Set<number>>(new Set());
  const [attemptedStarIds, setAttemptedStarIds] = useState<Set<number>>(new Set());
  const fetchStars = useMutation({
    mutationFn: (catalogIds: number[]) => api.fetchStarsVisible({ catalogIds }),
    onSuccess: (r) => {
      patchStars(r.entryUpdates, r.sourceUpdates);
      // Fresh star values can change the order: refetch the current
      // page so the server resort matches the displayed numbers.
      if (r.entryUpdates.length || r.sourceUpdates.length) {
        queryClient.invalidateQueries({ queryKey: ["panel-items"] });
        queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
      }
      if (r.rateLimited) {
        setNotice("GitHub 星数查询暂时被限流，已查到的先显示，剩下的稍后刷新页面再查。");
      }
    },
    onError: () => {},
    onSettled: (_data, _error, catalogIds) => {
      setFetchingStarIds((prev) => {
        const next = new Set(prev);
        for (const id of catalogIds) next.delete(id);
        return next;
      });
    },
  });

  // Standalone-repo entries screen 待确认 until someone confirms
  // the repo actually carries a SKILL.md. Opening the
  // detail live-checks the repo (server-side, cached 30 days) and
  // patches the card's fit in place — deliberately no items
  // refetch, so the card being read doesn't vanish from under a
  // fit filter or jump in the sort order.
  const [checkingSkillMdId, setCheckingSkillMdId] = useState<number | null>(null);
  // A failed probe (network / raw rate limit) used to be swallowed:
  // the card stayed 待确认 with no explanation and the attempted set
  // blocked any retry for the whole session. Surface it in the
  // detail with a 重新查 button instead.
  const [failedSkillMdId, setFailedSkillMdId] = useState<number | null>(null);
  const attemptedSkillMdRef = useRef<Set<number>>(new Set());
  const checkSkillMd = useMutation({
    mutationFn: (catalogId: number) => api.checkSkillMd({ catalogId }),
    onSuccess: (r) => {
      if (r.status === "error") {
        attemptedSkillMdRef.current.delete(r.catalogId);
        setFailedSkillMdId(r.catalogId);
        return;
      }
      setFailedSkillMdId((cur) => (cur === r.catalogId ? null : cur));
      patchItems((d) => ({
        ...d,
        items: d.items.map((item) =>
          item.key === r.key && item.catalog && !item.installed
            ? {
                ...item,
                fit: r.fit,
                fitReasons: r.fitReasons,
                catalog: {
                  ...item.catalog,
                  skillMdPath: r.skillMdPath,
                  skillMdCheckedAt: r.skillMdCheckedAt,
                },
              }
            : item,
        ),
      }));
      if (r.status === "found" || r.status === "missing") {
        // Shell fit counts moved; the list itself stays as read.
        queryClient.invalidateQueries({ queryKey: ["panel"] });
        queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
      }
    },
    onError: (_error, catalogId) => {
      attemptedSkillMdRef.current.delete(catalogId);
      setFailedSkillMdId(catalogId);
    },
    onSettled: () => setCheckingSkillMdId(null),
  });

  // Installed skills inventoried locally have no recorded source
  // repo, so their stars resolve on view (source link → catalog
  // match → strict same-name search; see server). Search quota is
  // tight, so the server caps each call and returns the rest as
  // pending; retry those after a minute instead of hammering.
  const [fetchingInstalledFolders, setFetchingInstalledFolders] = useState<Set<string>>(
    new Set(),
  );
  const [attemptedInstalledFolders, setAttemptedInstalledFolders] = useState<Set<string>>(
    new Set(),
  );
  const [installedStarsBlocked, setInstalledStarsBlocked] = useState(false);
  const installedStarsRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const installedStarsRoundsRef = useRef(0);
  const installedStarsNoticeRef = useRef(false);
  const fetchInstalledStarsMutateRef = useRef<(folders: string[]) => void>(() => {});
  const fetchInstalledStars = useMutation({
    mutationFn: (folders: string[]) => api.fetchInstalledStars({ folders }),
    onSuccess: (r) => {
      if (!r.ok) {
        // Shared/guest view: stored counts show, no new lookups.
        setInstalledStarsBlocked(true);
        return;
      }
      patchInstalledStars(r.installedUpdates);
      patchStars([], r.sourceUpdates);
      if (r.installedUpdates.length || r.sourceUpdates.length) {
        queryClient.invalidateQueries({ queryKey: ["panel-items"] });
        queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
      }
      if (r.rateLimited && !installedStarsNoticeRef.current) {
        installedStarsNoticeRef.current = true;
        setNotice("GitHub 星数查询暂时被限流，已查到的先显示，剩下的会自动重试。");
      }
      if (r.pendingFolders.length && installedStarsRoundsRef.current < 30) {
        installedStarsRoundsRef.current += 1;
        const pending = r.pendingFolders;
        setAttemptedInstalledFolders((prev) => {
          const next = new Set(prev);
          for (const f of pending) next.delete(f);
          return next;
        });
        if (installedStarsRetryRef.current) clearTimeout(installedStarsRetryRef.current);
        installedStarsRetryRef.current = setTimeout(() => {
          setAttemptedInstalledFolders((prev) => new Set([...prev, ...pending]));
          setFetchingInstalledFolders((prev) => new Set([...prev, ...pending]));
          fetchInstalledStarsMutateRef.current(pending);
        }, 70_000);
      }
    },
    // Guests cannot trigger lookups (search quota); stored counts
    // still show, and the 查询中 label must not stick for them.
    onError: () => setInstalledStarsBlocked(true),
    onSettled: (_data, _error, folders) => {
      setFetchingInstalledFolders((prev) => {
        const next = new Set(prev);
        for (const f of folders) next.delete(f);
        return next;
      });
    },
  });
  fetchInstalledStarsMutateRef.current = fetchInstalledStars.mutate;

  const setInstalledSource = useMutation({
    mutationFn: (args: { folder: string; url: string }) =>
      api.setInstalledSource(args),
    onSuccess: (r) => {
      patchItems((d) => ({
        ...d,
        items: d.items.map((item) =>
          item.installed?.folder === r.folder
            ? {
                ...item,
                installed: {
                  ...item.installed,
                  sourceUrl: r.sourceUrl,
                  sourceOrigin: r.sourceOrigin,
                  starsText: "",
                  starsNum: 0,
                  starsRepo: "",
                  starsKind: "",
                  starsOrigin: "",
                  starsCheckedAt: null,
                },
              }
            : item,
        ),
      }));
      // The new link can change which catalog entry claims this
      // skill; refetch shell counts + current page to match.
      queryClient.invalidateQueries({ queryKey: ["panel"] });
      queryClient.invalidateQueries({ queryKey: ["panel-items"] });
      queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
      if (r.sourceUrl) {
        setInstalledStarsBlocked(false);
        setAttemptedInstalledFolders((prev) => new Set([...prev, r.folder]));
        setFetchingInstalledFolders((prev) => new Set([...prev, r.folder]));
        fetchInstalledStars.mutate([r.folder]);
        showToast("来源已保存，正在查这个仓库的星数。");
      } else {
        showToast("来源链接已清空。");
      }
    },
    onError: (error) =>
      setNotice(error instanceof Error ? error.message : "保存来源失败，再试一次。"),
  });

  const data = panel.data;
  // Current page only — search/filter/sort/pagination ran server-side.
  const items = useMemo(
    () => (itemsQuery.data?.items ?? []).map(buildItem),
    [itemsQuery.data],
  );
  const total = itemsQuery.data?.total ?? 0;
  const stats = data?.stats;
  const facet = filterCountsQuery.data;
  const categoryOptions = (facet?.categories ?? []).filter((c) => c.count > 0);
  const fitCounts = facet?.fit ?? { fit: 0, pending: 0, caution: 0, unfit: 0 };
  const sourceFacet = facet?.sources;
  const sourceCountById = new Map(
    (sourceFacet?.byId ?? []).map((s) => [s.sourceId, s.count]),
  );
  const facetLoading = filterCountsQuery.isPending;
  const facetError = filterCountsQuery.isError;
  // Any filter beyond the tab means sheet numbers are narrower than
  // the unfiltered totals; say so in the sheet so the numbers read
  // right. (Tab counts are faceted on the same filters, so they
  // narrow along with the sheets.)
  const hasNarrowingFilter = !!(
    deferredSearch.trim() ||
    category ||
    sourceFilter ||
    fitFilter
  );
  const facetHint = hasNarrowingFilter ? (
    <p className="px-4 pb-1 pt-1 text-xs leading-relaxed text-[var(--dim)]">
      数量已按当前筛选统计，没有结果的选项不显示。
    </p>
  ) : null;
  const facetStatus = facetLoading ? (
    <div role="status" aria-label="正在按当前筛选统计" className="px-4 py-3">
      <p className="pb-2 text-center text-sm text-[var(--dim)]">
        正在按当前筛选统计…
      </p>
      <div aria-hidden className="space-y-1">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 py-2.5">
            <span
              className={`skeleton-block h-5 rounded-md ${SKELETON_TITLE_WIDTHS[i % SKELETON_TITLE_WIDTHS.length] ?? "w-2/5"}`}
            />
            <span className="skeleton-block ml-auto h-4 w-10 shrink-0 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  ) : facetError ? (
    <div className="px-4 py-8 text-center text-sm text-[var(--dim)]">
      <p>数量没统计出来。</p>
      <button
        type="button"
        onClick={() => filterCountsQuery.refetch()}
        className="mt-2 font-medium text-[var(--accent)]"
      >
        重试
      </button>
    </div>
  ) : null;
  const selectedCatLabel = category
    ? (data?.tabs.all.categories.find((c) => c.category === category)?.label ??
      category)
    : "";
  const suggestions = suggestQuery.data?.suggestions ?? [];

  const resetList = () => setShown(PAGE);

  const visible = items;
  const visibleKey = visible.map((i) => i.key).join("|");
  // Current-page translation status for the header bar: of the rows
  // on screen whose intro is English, how many already have the
  // Chinese stored. Only shown while this page is translating —
  // there is no whole-catalog queue behind it anymore.
  let pageZhTotal = 0;
  let pageZhDone = 0;
  for (const item of visible) {
    if (item.catalog) {
      if (needsZh(item.catalog.description)) {
        pageZhTotal += 1;
        if (item.catalog.descriptionZh) pageZhDone += 1;
      }
    } else if (
      item.installed &&
      (needsZh(item.installed.intro) || needsZh(item.installed.introZh))
    ) {
      pageZhTotal += 1;
      if (item.installed.introZh && !needsZh(item.installed.introZh)) {
        pageZhDone += 1;
      }
    }
  }

  useEffect(() => {
    const catalogIds: number[] = [];
    const installedFolders: string[] = [];
    for (const item of visible) {
      if (
        item.catalog &&
        !item.catalog.descriptionZh &&
        needsZh(item.catalog.description) &&
        !attemptedRef.current.has(`c${item.catalog.id}`)
      ) {
        attemptedRef.current.add(`c${item.catalog.id}`);
        catalogIds.push(item.catalog.id);
      } else if (
        !item.catalog &&
        item.installed &&
        needsZh(item.description) &&
        !attemptedRef.current.has(`i${item.installed.folder}`)
      ) {
        attemptedRef.current.add(`i${item.installed.folder}`);
        installedFolders.push(item.installed.folder);
      }
    }
    if (!catalogIds.length && !installedFolders.length) return;
    translateVisible.mutate({ catalogIds, installedFolders });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);

  useEffect(() => {
    if (!data) return;
    const staleBefore = Date.now() - 24 * 60 * 60_000;
    const staleKnown = Date.now() - 7 * 24 * 60 * 60_000;
    const staleMissing = Date.now() - 30 * 24 * 60 * 60_000;
    const catalogIds: number[] = [];
    for (const item of visible) {
      const cat = item.catalog;
      if (!cat || attemptedStarIds.has(cat.id)) continue;
      // The card displays the installed skill's resolved stars, so
      // the catalog row's number is not on screen; don't spend quota
      // refreshing it.
      if (item.installed?.starsText) continue;
      const source = data.sources.find((s) => s.id === cat.sourceId);
      const checkedAt = cat.starsCheckedAt
        ? new Date(cat.starsCheckedAt).getTime()
        : null;
      // Never-checked rows refresh on view even when they carry
      // list-provided snapshot stars (hub index / README table):
      // those lag GitHub and read as wrong numbers on a fresh
      // account. Checked rows expire after 7 days （查不到 30).
      const needs = isSameSourceSubdir(cat, source)
        ? !source?.starsCheckedAt ||
          new Date(source.starsCheckedAt).getTime() < staleBefore
        : checkedAt === null ||
          (cat.starsText ? checkedAt < staleKnown : checkedAt < staleMissing);
      if (needs) catalogIds.push(cat.id);
    }
    if (!catalogIds.length) return;
    setAttemptedStarIds((prev) => new Set([...prev, ...catalogIds]));
    setFetchingStarIds((prev) => new Set([...prev, ...catalogIds]));
    fetchStars.mutate(catalogIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);

  useEffect(() => {
    if (!data || installedStarsBlocked) return;
    const staleKnown = Date.now() - 7 * 24 * 60 * 60_000;
    const staleUnresolved = Date.now() - 30 * 24 * 60 * 60_000;
    const folders: string[] = [];
    for (const item of visible) {
      const inst = item.installed;
      if (!inst || inst.sourceType !== "custom") continue;
      if (attemptedInstalledFolders.has(inst.folder)) continue;
      const checkedAt = inst.starsCheckedAt
        ? new Date(inst.starsCheckedAt).getTime()
        : null;
      const needs = inst.starsText
        ? checkedAt !== null && checkedAt < staleKnown
        : checkedAt === null || checkedAt < staleUnresolved;
      if (!needs) continue;
      // A catalog match that already yields a label (own stars, or
      // source-repo stars) needs no installed lookup; an unchecked
      // standalone entry is covered by the catalog lookup above.
      const cat = item.catalog;
      if (!inst.starsText && cat) {
        const source = data.sources.find((s) => s.id === cat.sourceId);
        const sameSourceSubdir = isSameSourceSubdir(cat, source);
        if (cat.starsText || (sameSourceSubdir && source?.starsText)) continue;
        if (!sameSourceSubdir && !cat.starsCheckedAt) continue;
        if (sameSourceSubdir && !source?.starsCheckedAt) continue;
      }
      folders.push(inst.folder);
    }
    if (!folders.length) return;
    setAttemptedInstalledFolders((prev) => new Set([...prev, ...folders]));
    setFetchingInstalledFolders((prev) => new Set([...prev, ...folders]));
    fetchInstalledStars.mutate(folders);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey, installedStarsBlocked]);

  // Detail open = live SKILL.md check for an uninstalled standalone
  // repo whose form is unconfirmed (or whose check is 30+ days old).
  // Subdirectory entries carry one by construction; installed skills
  // already screen 适合. One attempt per entry per panel session —
  // a failed probe surfaces in the detail with a 重新查 button (and
  // re-expanding retries), never a silent loop.
  const { mutate: checkSkillMdMutate } = checkSkillMd;
  useEffect(() => {
    if (!expanded) return;
    const item = visible.find((i) => i.key === expanded);
    const cat = item?.catalog;
    if (!item || item.installed || !cat) return;
    if (cat.url.includes("/tree/") || cat.url.includes("officialskills.sh/")) return;
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/i.test(cat.url)) return;
    const checkedAt = cat.skillMdCheckedAt
      ? new Date(cat.skillMdCheckedAt).getTime()
      : null;
    if (checkedAt !== null && checkedAt >= Date.now() - 30 * 24 * 60 * 60_000) {
      return;
    }
    if (attemptedSkillMdRef.current.has(cat.id)) return;
    attemptedSkillMdRef.current.add(cat.id);
    setCheckingSkillMdId(cat.id);
    checkSkillMdMutate(cat.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, visibleKey]);

  // A catalog sync imports progressively server-side; the shell poll
  // above drives the progress bar. When it finishes, refresh counts
  // and the current page so the new entries show without a reload.
  const syncActive = !!panel.data?.meta.syncProgress;
  const wasSyncActiveRef = useRef(false);
  const syncDoneBucketRef = useRef(0);
  const syncDone = panel.data?.meta.syncProgress?.done ?? 0;
  useEffect(() => {
    if (syncActive) {
      wasSyncActiveRef.current = true;
      // Rows land progressively and are queryable immediately;
      // refresh the visible page every ~5k rows so newly imported
      // entries show up while the rest still imports.
      const bucket = Math.floor(syncDone / 5000);
      if (bucket !== syncDoneBucketRef.current) {
        syncDoneBucketRef.current = bucket;
        queryClient.invalidateQueries({ queryKey: ["panel-items"] });
        queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
      }
    } else if (wasSyncActiveRef.current) {
      wasSyncActiveRef.current = false;
      syncDoneBucketRef.current = 0;
      queryClient.invalidateQueries({ queryKey: ["panel"] });
      queryClient.invalidateQueries({ queryKey: ["panel-items"] });
      queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
    }
  }, [syncActive, syncDone, queryClient]);

  // An inventory rescan rewrites the installed list server-side;
  // the shell poll above sees it finish. Refresh the page (and its
  // faceted tab counts) then, so 已安装/未安装 move with the shell
  // overview instead of lagging until the next filter change.
  const inventoryRunning = panel.data?.meta.inventoryStatus === "running";
  const wasInventoryRunningRef = useRef(false);
  useEffect(() => {
    if (inventoryRunning) {
      wasInventoryRunningRef.current = true;
    } else if (wasInventoryRunningRef.current) {
      wasInventoryRunningRef.current = false;
      queryClient.invalidateQueries({ queryKey: ["panel-items"] });
      queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
    }
  }, [inventoryRunning, queryClient]);

  // Default-source bootstrap: if the first import is still pending
  // when the panel opens (fresh panel before the post-submit run
  // lands, or that run died), kick it off once — the panel is
  // already usable, sources land behind it one by one. While it
  // runs, each source that hits the shelf refreshes the list.
  const bootstrap = panel.data?.meta.bootstrap ?? null;
  const bootstrapNeeded = panel.data?.meta.bootstrapNeeded ?? false;
  const { mutate: ensureDefaultSourcesMutate } = ensureDefaultSources;
  useEffect(() => {
    if (!bootstrapNeeded || bootstrap || syncActive) return;
    if (bootstrapFiredRef.current) return;
    bootstrapFiredRef.current = true;
    ensureDefaultSourcesMutate(false);
  }, [bootstrapNeeded, bootstrap, syncActive, ensureDefaultSourcesMutate]);
  const bootstrapDone = bootstrap?.done ?? 0;
  const wasBootstrapRef = useRef(false);
  const bootstrapDoneRef = useRef(0);
  useEffect(() => {
    if (bootstrap) {
      wasBootstrapRef.current = true;
      if (bootstrapDone !== bootstrapDoneRef.current) {
        bootstrapDoneRef.current = bootstrapDone;
        queryClient.invalidateQueries({ queryKey: ["panel-items"] });
        queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
      }
    } else if (wasBootstrapRef.current) {
      wasBootstrapRef.current = false;
      bootstrapDoneRef.current = 0;
      queryClient.invalidateQueries({ queryKey: ["panel"] });
      queryClient.invalidateQueries({ queryKey: ["panel-items"] });
      queryClient.invalidateQueries({ queryKey: ["filter-counts"] });
    }
  }, [bootstrap, bootstrapDone, queryClient]);

  const onCopy = useCallback(
    async (item: Item) => {
      const text = item.installed
        ? item.installed.callExample
        : `帮我装这个 skill：${item.url}（${item.fullName}${item.catalog?.starsText ? `，${item.catalog.starsText} 星` : ""}${item.catalog?.safety ? `，评级 ${safetyLabel(item.catalog.safety)}` : ""}，集市 Muse 适配初筛：${FIT_LABEL[item.fit]}）。只装文本、先审计再装，装完报数。`;
      const ok = await copyText(text);
      if (ok) {
        setCopiedKey(item.key);
        setTimeout(() => setCopiedKey((k) => (k === item.key ? null : k)), 2500);
        showToast(
          item.installed
            ? `已复制「${item.name}」的调用示例，粘到和 Muse 的对话里发送就能用。`
            : `已复制安装请求，粘到和 Muse 的对话里发送，Muse 会审计后帮你装「${item.name}」。`,
        );
      } else {
        setNotice("复制失败，长按选中文字手动复制。");
      }
    },
    [showToast],
  );

  // Stable card callbacks so memoized cards only re-render when their
  // own item/state changes, not on every parent render.
  const { mutate: setMarkMutate } = setMark;
  const onToggleDetail = useCallback((key: string) => {
    setExpanded((cur) => (cur === key ? null : key));
  }, []);
  const onOpenDetail = useCallback((key: string) => setExpanded(key), []);
  const onRetrySkillMd = useCallback(
    (catalogId: number) => {
      attemptedSkillMdRef.current.add(catalogId);
      setFailedSkillMdId(null);
      setCheckingSkillMdId(catalogId);
      checkSkillMdMutate(catalogId);
    },
    [checkSkillMdMutate],
  );
  const onToggleWant = useCallback(
    (item: Item, want: boolean) => {
      const delta = want ? -1 : 1;
      patchPanel((p) => ({
        ...p,
        stats: { ...p.stats, want: Math.max(0, p.stats.want + delta) },
        tabs: {
          ...p.tabs,
          want: { ...p.tabs.want, count: Math.max(0, p.tabs.want.count + delta) },
        },
      }));
      // The visible 想装 tab number is the faceted count carried by
      // the page query; move it now for every cached page under the
      // current filter combo (other combos keep their own numbers —
      // this item may not match their filters). The setMark settle
      // invalidation lands the exact server counts either way.
      for (const [key, d] of queryClient.getQueriesData<ItemsData>({
        queryKey: ["panel-items"],
      })) {
        if (!d) continue;
        if (
          key[2] !== deferredSearch.trim() ||
          key[3] !== category ||
          key[4] !== sourceFilter ||
          key[5] !== fitFilter
        ) {
          continue;
        }
        queryClient.setQueryData<ItemsData>(key, {
          ...d,
          tabCounts: {
            ...d.tabCounts,
            want: Math.max(0, d.tabCounts.want + delta),
          },
        });
      }
      setMarkMutate(
        { key: item.key, wantInstall: !want, starred: false },
        {
          onSuccess: () =>
            showToast(
              want
                ? `已把「${item.name}」移出想装清单。`
                : `已加入想装清单，顶部「想装」页签的数字已更新。`,
            ),
        },
      );
    },
    [
      setMarkMutate,
      showToast,
      patchPanel,
      queryClient,
      deferredSearch,
      category,
      sourceFilter,
      fitFilter,
    ],
  );
  const onNoteChange = useCallback((key: string, value: string) => {
    setNoteDraft((d) => ({ ...d, [key]: value }));
  }, []);
  const onSaveNote = useCallback(
    (item: Item, note: string) => {
      setMarkMutate({ key: item.key, note: note.trim() });
    },
    [setMarkMutate],
  );
  const onSourceChange = useCallback((key: string, value: string) => {
    setSourceDraft((d) => ({ ...d, [key]: value }));
  }, []);
  const { mutate: setInstalledSourceMutate } = setInstalledSource;
  const onSaveSource = useCallback(
    (item: Item, url: string) => {
      if (!item.installed) return;
      setInstalledSourceMutate({ folder: item.installed.folder, url: url.trim() });
    },
    [setInstalledSourceMutate],
  );

  const sourcesById = useMemo(
    () => new Map((data?.sources ?? []).map((s) => [s.id, s])),
    [data?.sources],
  );
  const overlapGroups = useMemo(() => {
    if (!data) return [];
    const installedNames = new Set(
      data.installedFolders.map((f) => f.toLowerCase()),
    );
    return data.meta.overlap
      .map((g) => ({
        topic: g.topic,
        skills: g.skills.filter((name) => installedNames.has(name.toLowerCase())),
      }))
      .filter((g) => g.skills.length >= 2);
  }, [data]);

  if (panel.isPending) {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--dim)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-10 lg:max-w-6xl lg:px-6">
          <p role="status" className="text-center">
            正在打开技能目录…
          </p>
          {panelSlow && (
            <p className="mx-auto mt-3 max-w-xs text-center text-sm leading-6">
              这次加载比平时慢，可能有源正在入库。正在自动重试，入完就会打开，不用退出重进。
            </p>
          )}
          <div className="mt-6">
            <ListSkeleton />
          </div>
        </main>
      </div>
    );
  }
  if (panel.error || !data) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 py-16 text-center">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="text-[var(--text)]">目录没能加载出来。</p>
        <button
          type="button"
          onClick={() => panel.refetch()}
          className="mt-4 inline-flex h-10 items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--on-accent)]"
        >
          重新加载
        </button>
      </div>
    );
  }

  const sourceFilterLabel =
    sourceFilter === "custom"
      ? "已装 · 自定义"
      : sourceFilter === "system"
        ? "已装 · 系统自带"
        : sourceFilter
          ? (data.sources.find((s) => String(s.id) === sourceFilter)?.ownerRepo ??
            "全部来源")
          : "全部来源";

  // Default sources beyond the three auto-import ones sit listed in
  // 源管理 until manually synced; the overview counts only sources
  // actually in the catalog, and names the rest as awaiting 同步.
  const importedSourceCount = data.sources.filter(
    (s) => s.entryCount > 0 || s.lastSyncedAt,
  ).length;
  const listedSourceCount = data.sources.filter(
    (s) => !s.autoImport && s.entryCount === 0 && !s.lastSyncedAt,
  ).length;

  // Tab counts are faceted on the current search/category/source/
  // fit filters (carried by the page query, so the current tab's
  // number always equals 筛出 N 条 and 全部 = 已安装 + 未安装）.
  // Before the first page lands, the shell's unfiltered totals
  // stand in.
  const tabCounts = itemsQuery.data?.tabCounts;
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "all", label: "全部", count: tabCounts?.all ?? data.tabs.all.count },
    {
      id: "installed",
      label: "已安装",
      count: tabCounts?.installed ?? data.stats.installed,
    },
    {
      id: "uninstalled",
      label: "未安装",
      count: tabCounts?.uninstalled ?? data.stats.uninstalled,
    },
    { id: "want", label: "想装", count: tabCounts?.want ?? data.stats.want },
  ];

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-16 lg:max-w-6xl lg:px-6">
        {/* Compact summary: the counts themselves live in the
            segmented tabs below, so no big stat cards up here. */}
        <section
          aria-label="概览"
          className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center"
        >
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--dim)]">
            <span className="block">
              已安装 <span className="mono font-semibold tabular-nums text-[var(--text)]">{data.stats.installed}</span>
              （自定义 {data.stats.custom} · 系统 {data.stats.system}）
            </span>
            <span className="mt-1 block">
              目录 <span className="mono font-semibold tabular-nums text-[var(--text)]">{fmtCount(data.stats.catalog)}</span>
              （{importedSourceCount} 个源已入库
              {listedSourceCount > 0
                ? ` · ${listedSourceCount} 个待手动同步`
                : ""}
              {data.stats.duplicatesMerged > 0
                ? ` · ${fmtCount(data.stats.duplicatesMerged)} 条重复已合并`
                : ""}
              ）· 盘点于 {formatTime(data.meta.lastInventoryAt)}
              {data.meta.inventoryStatus === "running" ? " · 重新盘点中…" : ""}
            </span>
            <span className="mt-1 block">
              未装的 Muse 适配初筛：适合{" "}
              <span className="mono font-semibold tabular-nums text-[var(--green)]">{fmtCount(data.stats.fitUninstalled.fit)}</span>
              {" · "}待确认{" "}
              <span className="mono font-semibold tabular-nums text-[var(--dim)]">{fmtCount(data.stats.fitUninstalled.pending)}</span>
              {" · "}谨慎{" "}
              <span className="mono font-semibold tabular-nums text-[var(--amber)]">{fmtCount(data.stats.fitUninstalled.caution)}</span>
              {" · "}不适合{" "}
              <span className="mono font-semibold tabular-nums text-[var(--red)]">{fmtCount(data.stats.fitUninstalled.unfit)}</span>
            </span>
          </p>
          <div className="flex gap-2 sm:shrink-0 sm:flex-col lg:flex-row">
            {(() => {
              const inventoryRunning =
                refreshInventory.isPending ||
                data.meta.inventoryStatus === "running";
              return (
                <button
                  type="button"
                  aria-label="重新盘点已安装的 skill"
                  aria-busy={inventoryRunning}
                  onClick={() => refreshInventory.mutate()}
                  disabled={inventoryRunning}
                  className={`btn flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-medium sm:h-9 sm:flex-none sm:text-xs ${
                    inventoryRunning
                      ? "bg-[var(--accent-bg)] text-[var(--accent)]"
                      : "bg-[var(--surface)] text-[var(--accent)]"
                  }`}
                >
                  {inventoryRunning && <Spinner />}
                  {refreshInventory.isPending
                    ? "启动盘点…"
                    : data.meta.inventoryStatus === "running"
                      ? "盘点中…"
                      : "重新盘点"}
                </button>
              );
            })()}
            <button
              type="button"
              aria-expanded={showSources}
              onClick={() => setShowSources((v) => !v)}
              className={`btn flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-medium sm:h-9 sm:flex-none sm:text-xs ${
                showSources
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface)] text-[var(--accent)]"
              }`}
            >
              {showSources
                ? "收起源管理"
                : listedSourceCount > 0
                  ? `源管理 · ${listedSourceCount} 个待同步`
                  : `源管理（${data.sources.length}）`}
            </button>
          </div>
        </section>

        {data.meta.bootstrap && (
          <SyncProgressCard
            title="默认源自动入库"
            percent={Math.round(
              ((data.meta.bootstrap.done + data.meta.bootstrap.failed) /
                Math.max(1, data.meta.bootstrap.total)) *
                100,
            )}
            detail={`已上架 ${data.meta.bootstrap.done}/${data.meta.bootstrap.total} 个源${
              data.meta.bootstrap.failed > 0
                ? ` · ${data.meta.bootstrap.failed} 个失败`
                : ""
            }`}
            hint="先入完的先上架，可以先逛"
          >
            {(() => {
              const active = data.meta.bootstrap.sources.filter(
                (s) => s.state === "fetching" || s.state === "storing",
              );
              if (!active.length) return null;
              const label = active
                .slice(0, 2)
                .map(
                  (s) =>
                    `${s.ownerRepo}（${s.phase}${
                      s.total > 0
                        ? ` ${fmtCount(s.done)}/${fmtCount(s.total)}`
                        : ""
                    }）`,
                )
                .join("、");
              return (
                <p className="mt-1.5 break-all text-[11px] leading-relaxed text-[var(--dim)]">
                  正在处理 {label}
                  {active.length > 2 ? ` 等 ${active.length} 个源` : ""}
                </p>
              );
            })()}
          </SyncProgressCard>
        )}

        {data.meta.syncProgress && !data.meta.bootstrap && (
          <SyncProgressCard
            title={
              <>
                正在同步{" "}
                <span className="mono">{data.meta.syncProgress.ownerRepo}</span>
              </>
            }
            percent={
              data.meta.syncProgress.total > 0
                ? Math.round(
                    (data.meta.syncProgress.done /
                      data.meta.syncProgress.total) *
                      100,
                  )
                : null
            }
            detail={
              data.meta.syncProgress.total > 0
                ? `${data.meta.syncProgress.phase} ${fmtCount(data.meta.syncProgress.done)} / ${fmtCount(data.meta.syncProgress.total)} 条`
                : `${data.meta.syncProgress.phase}…`
            }
            hint="可以先逛，条目陆续进来"
          />
        )}

        {translateVisible.isPending && pageZhTotal > pageZhDone && (
          <SyncProgressCard
            title="本页简介翻译"
            percent={Math.round((pageZhDone / Math.max(1, pageZhTotal)) * 100)}
            detail={`${pageZhDone} / ${pageZhTotal} 条`}
            hint="只译当前页"
          />
        )}

        {notice && (
          <p role="status" className="mt-3 rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm">
            {notice}
          </p>
        )}

        {/* Sources */}
        {showSources && (
          <section aria-label="源管理" className="mt-4 rounded-2xl bg-[var(--surface)] p-4">
            <h2 className="text-base font-semibold">收录源</h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              贴一个 GitHub 仓库链接即可收录；同步只拉目录信息，不会安装任何东西。
              默认只自动入库三个源，其他源点「同步」才入库。
            </p>
            <details className="mt-1">
              <summary className="flex cursor-pointer items-center text-xs font-medium text-[var(--accent)]">
                收录规则说明
              </summary>
              <p className="pb-1 text-xs leading-relaxed text-[var(--dim)]">
                带结构化目录（catalog.csv / skills_index.json）、技能索引表、
                插件市场清单或 awesome 清单的仓库会整表收录，单个 skill
                仓库就收录它自己。同一个 skill 被多个源收录时，列表里只显示
                一张卡（优先官方/精选源，详情里标注另被哪些源收录）；
                按单个源筛选时能看该源的全表。默认只自动入库三个源：
                本地源「X热门Skill」（X 热门/清单帖整理的清单，内嵌在集市里，
                同步即按内嵌清单重新入库，不联网拉取）、awesome-muse-skills
                和 awesome-claude-video-skills；其他默认源只列在这里，
                点「同步」才入库，入库后每日刷新会跟着更新。
              </p>
            </details>
            <form
              className="mt-3 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newSourceUrl.trim()) {
                  setSourceError("先贴一个 GitHub 仓库链接。");
                  return;
                }
                setSourceError("");
                addSource.mutate();
              }}
            >
              <input
                {...FIELDS.addSource.url}
                aria-label="新源的 GitHub 链接"
                placeholder="https://github.com/owner/repo"
                value={newSourceUrl}
                onChange={(e) => setNewSourceUrl(e.target.value)}
                className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-base sm:h-10 sm:text-sm"
              />
              <div className="flex gap-2">
                <input
                  {...FIELDS.addSource.name}
                  aria-label="源名称（可选）"
                  placeholder="源名称（可选）"
                  value={newSourceName}
                  onChange={(e) => setNewSourceName(e.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-base sm:h-10 sm:text-sm"
                />
                <button
                  type="submit"
                  aria-busy={addSource.isPending}
                  disabled={
                    addSource.isPending ||
                    !!data.meta.bootstrap ||
                    !!data.meta.syncProgress
                  }
                  className={`btn flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-5 text-sm font-medium sm:h-10 sm:px-4 ${
                    addSource.isPending
                      ? "bg-[var(--accent-bg)] text-[var(--accent)]"
                      : data.meta.bootstrap || data.meta.syncProgress
                        ? "bg-[var(--surface-alt)] text-[var(--dim)]"
                        : newSourceUrl.trim()
                          ? "bg-[var(--accent)] text-[var(--on-accent)]"
                          : "bg-[var(--surface-alt)] text-[var(--dim)]"
                  }`}
                >
                  {addSource.isPending && <Spinner />}
                  {addSource.isPending
                    ? "收录中…"
                    : data.meta.bootstrap
                      ? "等入库完成"
                      : data.meta.syncProgress
                        ? "等同步完成"
                        : "添加源"}
                </button>
              </div>
              {sourceError && <p className="text-sm text-[var(--red)]">{sourceError}</p>}
            </form>

            {data.meta.missingDefaultSources.length > 0 && !data.meta.bootstrap && (
              <div className="mt-3 flex flex-col gap-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span className="min-w-0 break-all text-xs leading-relaxed text-[var(--dim)]">
                  默认源还缺 {data.meta.missingDefaultSources.length} 个：
                  {data.meta.missingDefaultSources.join("、")}
                  （恢复后三个自动入库源直接入库，其余只列出、手动同步）
                </span>
                <button
                  type="button"
                  aria-busy={ensureDefaultSources.isPending}
                  onClick={() => ensureDefaultSources.mutate(true)}
                  disabled={
                    ensureDefaultSources.isPending || !!data.meta.syncProgress
                  }
                  className={`btn flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-medium sm:h-9 ${
                    ensureDefaultSources.isPending
                      ? "bg-[var(--accent-bg)] text-[var(--accent)]"
                      : data.meta.syncProgress
                        ? "bg-[var(--surface)] text-[var(--dim)]"
                        : "bg-[var(--accent)] text-[var(--on-accent)]"
                  }`}
                >
                  {ensureDefaultSources.isPending && <Spinner />}
                  {ensureDefaultSources.isPending
                    ? "入库中…"
                    : data.meta.syncProgress
                      ? "等同步完成"
                      : "恢复默认源"}
                </button>
              </div>
            )}

            {(data.meta.syncProgress || data.meta.bootstrap) && (
              <p role="status" className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                {data.meta.bootstrap
                  ? "默认源正在后台入库，入库完成前各源的同步和移除先锁住。"
                  : `正在同步 ${data.meta.syncProgress?.ownerRepo}，同步完成前其他源的同步和移除先锁住。`}
              </p>
            )}

            <ul className="mt-4 divide-y divide-[var(--border)]">
              {data.sources.map((s) => {
                const boot = data.meta.bootstrap?.sources.find(
                  (b) => b.ownerRepo === s.ownerRepo,
                );
                const bootLabel = !boot
                  ? ""
                  : boot.state === "waiting"
                    ? "等待入库"
                    : boot.state === "fetching"
                      ? `拉取中（${boot.phase}${
                          boot.total > 0
                            ? ` ${fmtCount(boot.done)}/${fmtCount(boot.total)}`
                            : ""
                        }）`
                      : boot.state === "storing"
                        ? `入库中（${fmtCount(boot.done)}/${fmtCount(boot.total)}）`
                        : boot.state === "failed"
                          ? "入库失败"
                          : "已上架";
                // Button states, one per situation so a grey button
                // always says why: this source syncing (spinner) /
                // queued in the bootstrap / locked while another
                // source syncs / never imported (primary 同步入库） /
                // last sync failed （重试） / imported （重新同步）.
                const notImported = s.entryCount === 0 && !s.lastSyncedAt;
                const syncingThis =
                  data.meta.syncProgress?.ownerRepo === s.ownerRepo ||
                  (syncSource.isPending && syncSource.variables === s.id) ||
                  boot?.state === "fetching" ||
                  boot?.state === "storing";
                const bootWaiting = boot?.state === "waiting";
                const lockedElsewhere =
                  !syncingThis &&
                  !bootWaiting &&
                  (syncSource.isPending ||
                    !!data.meta.syncProgress ||
                    !!data.meta.bootstrap ||
                    addSource.isPending);
                const removingThis =
                  removeSource.isPending && removeSource.variables === s.id;
                const removeLocked =
                  removingThis ||
                  removeSource.isPending ||
                  syncSource.isPending ||
                  !!data.meta.syncProgress ||
                  !!data.meta.bootstrap;
                const syncLabel = syncingThis
                  ? boot
                    ? "入库中…"
                    : "同步中…"
                  : bootWaiting
                    ? "等待入库"
                    : lockedElsewhere
                      ? data.meta.bootstrap
                        ? "等入库完成"
                        : "等同步完成"
                      : s.syncError
                        ? notImported
                          ? "重试入库"
                          : "重试同步"
                        : notImported
                          ? "同步入库"
                          : "重新同步";
                const syncClass = syncingThis
                  ? "bg-[var(--accent-bg)] text-[var(--accent)]"
                  : bootWaiting || lockedElsewhere
                    ? "bg-[var(--surface-alt)] text-[var(--dim)]"
                    : s.syncError
                      ? "bg-[var(--red-bg)] text-[var(--red)]"
                      : notImported
                        ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                        : "bg-[var(--surface-alt)] text-[var(--text)]";
                return (
                <li key={s.id} className="py-3">
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                    <div className="min-w-0">
                      {s.url.startsWith("local://") ? (
                        <span className="break-all text-sm font-semibold">
                          {s.ownerRepo}
                        </span>
                      ) : (
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          className="mono break-all text-sm font-semibold text-[var(--accent)]"
                        >
                          {s.ownerRepo}
                        </a>
                      )}
                      <div className="mt-1 break-all text-xs leading-relaxed text-[var(--dim)]">
                        {s.name} ·{" "}
                        {s.url.startsWith("local://")
                          ? "本地清单源"
                          : s.kind === "list"
                            ? "清单源"
                            : "单个仓库"}
                        {s.entryCount === 0 && !s.lastSyncedAt && !boot ? (
                          <span className="font-medium text-[var(--accent)]">
                            {" "}
                            · 未入库，点同步入库
                          </span>
                        ) : (
                          <>
                            {" "}
                            · 收录 {fmtCount(s.entryCount)} 条
                            {s.starsText ? ` · 源仓库 ★ ${s.starsText}` : ""} ·
                            同步于 {formatTime(s.lastSyncedAt)}
                          </>
                        )}
                        {bootLabel ? (
                          <span className="font-medium text-[var(--accent)]">
                            {" "}
                            · {bootLabel}
                          </span>
                        ) : (
                          ""
                        )}
                      </div>
                      {s.syncError && (
                        <div className="mt-1 text-xs text-[var(--red)]">
                          上次同步失败：{s.syncError}
                          {s.entryCount > 0 ? "（旧目录保留）" : ""}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2 sm:shrink-0 sm:gap-1">
                      {confirmRemove === s.id ? (
                        <>
                          <button
                            type="button"
                            aria-label={`取消移除源 ${s.ownerRepo}`}
                            onClick={() => setConfirmRemove(null)}
                            disabled={removingThis}
                            className="btn flex h-10 flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-[var(--surface-alt)] px-3 text-[13px] font-medium text-[var(--text)] sm:flex-none"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            aria-label={`确认移除源 ${s.ownerRepo}`}
                            aria-busy={removingThis}
                            onClick={() => removeSource.mutate(s.id)}
                            disabled={removeLocked}
                            className={`btn flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-medium sm:flex-none ${
                              removingThis
                                ? "bg-[var(--red-bg)] text-[var(--red)]"
                                : "bg-[var(--red)] text-white"
                            }`}
                          >
                            {removingThis && <Spinner />}
                            {removingThis ? "移除中…" : "确认移除"}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-label={`同步源 ${s.ownerRepo}`}
                            aria-busy={syncingThis}
                            onClick={() => syncSource.mutate(s.id)}
                            disabled={syncingThis || bootWaiting || lockedElsewhere}
                            className={`btn flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-medium sm:flex-none ${syncClass}`}
                          >
                            {syncingThis && <Spinner />}
                            {syncLabel}
                          </button>
                          <button
                            type="button"
                            aria-label={
                              removeLocked
                                ? `移除源 ${s.ownerRepo}（同步进行中，暂不可移除）`
                                : `移除源 ${s.ownerRepo}`
                            }
                            onClick={() => setConfirmRemove(s.id)}
                            disabled={removeLocked}
                            className={`btn flex h-10 w-24 shrink-0 items-center justify-center whitespace-nowrap rounded-xl bg-[var(--surface-alt)] px-3 text-[13px] font-medium sm:w-auto ${
                              removeLocked
                                ? "text-[var(--dim)]"
                                : "text-[var(--red)]"
                            }`}
                          >
                            移除
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
                );
              })}
              {data.sources.length === 0 && (
                <li className="py-3 text-sm text-[var(--dim)]">
                  还没有源，在上面贴一个 GitHub 清单仓库链接添加。
                </li>
              )}
            </ul>
          </section>
        )}

        {/* Search + tabs + filters: one sticky block, spacing only
            4/8/12/16/24, radius card16 / button12 / tag pill. */}
        <div className="sticky top-0 z-20 -mx-4 mt-3 bg-[var(--bg)]/95 px-4 pb-3 pt-2 backdrop-blur-md lg:-mx-6 lg:px-6">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]">
              <IconSearch className="h-[18px] w-[18px]" />
            </span>
            <input
              aria-label="搜索 skill"
              placeholder="搜 skill：名字 / 用途 / 分类"
              value={search}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
              onChange={(e) => {
                setSearch(e.target.value);
                resetList();
              }}
              className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-12 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
            />
            {search && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => {
                  setSearch("");
                  resetList();
                }}
                className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)]"
              >
                <IconX />
              </button>
            )}
            {searchFocused && search.trim() && suggestions.length > 0 && (
              <ul
                aria-label="搜索联想"
                className="absolute inset-x-0 top-full z-30 mt-2 divide-y divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl"
              >
                {suggestions.map((sg) => (
                  <li key={sg.key}>
                    <button
                      type="button"
                      aria-label={`搜索 ${sg.name}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setSearch(sg.name);
                        setSearchFocused(false);
                        resetList();
                      }}
                      className="flex w-full items-center gap-2 px-4 py-3 text-left"
                    >
                      <span className="mono min-w-0 flex-1 truncate text-sm font-medium">
                        {sg.name}
                      </span>
                      <span className="shrink-0 text-xs text-[var(--dim)]">
                        {sg.installed ? "已安装" : sg.catLabel}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="lg:mt-2 lg:grid lg:grid-cols-2 lg:gap-3">
          <div
            className="mt-2 grid grid-cols-4 gap-1 rounded-2xl bg-[var(--surface-alt)] p-1 lg:mt-0"
            role="tablist"
            aria-label="状态筛选"
            aria-busy={listSwitching}
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-label={
                  listSwitching ? `${t.label}，数量统计中` : `${t.label} ${t.count}`
                }
                onClick={() => {
                  // Filters carry across tabs (category included):
                  // the tab counts are faceted on them, so the
                  // number on the tab is what this switch shows.
                  // A combo with no rows reads 0 on the tab before
                  // the tap, and the chips below clear it in one tap.
                  setTab(t.id);
                  resetList();
                }}
                className={`flex h-11 w-full min-w-0 flex-col items-center justify-center gap-0 rounded-xl px-1 text-sm font-medium leading-tight transition-colors ${
                  tab === t.id
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "text-[var(--dim)]"
                }`}
              >
                <span className="truncate">{t.label}</span>
                {/* While a switch loads, the counts on hand describe
                    the previous filter combo — show pending dots
                    rather than numbers the new filter contradicts. */}
                <span className="mono shrink-0 text-[11px] tabular-nums opacity-75">
                  {listSwitching ? "···" : fmtCount(t.count)}
                </span>
              </button>
            ))}
          </div>

          {/* Four filters, equal width, one row. Category stays;
              selected buttons show just the value (the chips below
              spell out which filter it is) so four fit a phone row. */}
          <div className="mt-2 grid grid-cols-4 gap-2 lg:mt-0 lg:h-full lg:items-stretch">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`分类筛选，当前${category ? selectedCatLabel : "全部分类"}`}
              onPointerDown={prefetchFilterCounts}
              onMouseEnter={prefetchFilterCounts}
              onClick={() => {
                setSheetSearch("");
                setSheet("category");
              }}
              className={`flex h-11 w-full min-w-0 items-center justify-between gap-1 rounded-xl border px-2 text-[13px] lg:h-full lg:px-3 ${
                category
                  ? "border-[var(--accent)] bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <span className="truncate">
                {category ? selectedCatLabel : "分类"}
              </span>
              <IconChevronDown className="h-4 w-4 shrink-0 opacity-70" />
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`来源筛选，当前${sourceFilterLabel}`}
              onPointerDown={prefetchFilterCounts}
              onMouseEnter={prefetchFilterCounts}
              onClick={() => setSheet("source")}
              className={`flex h-11 w-full min-w-0 items-center justify-between gap-1 rounded-xl border px-2 text-[13px] lg:h-full lg:px-3 ${
                sourceFilter
                  ? "border-[var(--accent)] bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <span className="truncate">
                {sourceFilter ? sourceFilterLabel : "来源"}
              </span>
              <IconChevronDown className="h-4 w-4 shrink-0 opacity-70" />
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`Muse 适配筛选，当前${fitFilter ? FIT_LABEL[fitFilter] : "全部适配"}`}
              onPointerDown={prefetchFilterCounts}
              onMouseEnter={prefetchFilterCounts}
              onClick={() => setSheet("fit")}
              className={`flex h-11 w-full min-w-0 items-center justify-between gap-1 rounded-xl border px-2 text-[13px] lg:h-full lg:px-3 ${
                fitFilter
                  ? "border-[var(--accent)] bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <span className="truncate">
                {fitFilter ? FIT_LABEL[fitFilter] : "适配"}
              </span>
              <IconChevronDown className="h-4 w-4 shrink-0 opacity-70" />
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`排序方式，当前${sort === "stars" ? "星数优先" : "名称排序"}`}
              onClick={() => setSheet("sort")}
              className="flex h-11 w-full min-w-0 items-center justify-between gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 text-[13px] lg:h-full lg:px-3"
            >
              <span className="truncate">{sort === "stars" ? "星数" : "名称"}</span>
              <IconChevronDown className="h-4 w-4 shrink-0 opacity-70" />
            </button>
          </div>

          </div>

          {/* Result count + active filters, fully inside the sticky
              block so it is never clipped; one tap clears each/all. */}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
            {listLoading ? (
              <span role="status" className="flex items-center gap-1.5">
                <Spinner />
                正在筛选…
              </span>
            ) : (
              <span className="tabular-nums">筛出 {fmtCount(total)} 条</span>
            )}
            {search.trim() && (
              <button
                type="button"
                aria-label="清除搜索筛选"
                onClick={() => {
                  setSearch("");
                  resetList();
                }}
                className="flex h-7 min-h-0 items-center gap-1 rounded-full bg-[var(--surface-alt)] py-1 pl-3 pr-2 text-xs text-[var(--text)]"
              >
                搜索：{search.trim()}
                <IconX className="h-3 w-3 text-[var(--dim)]" />
              </button>
            )}
            {category && (
              <button
                type="button"
                aria-label={`清除分类筛选 ${selectedCatLabel}`}
                onClick={() => {
                  setCategory("");
                  resetList();
                }}
                className="flex h-7 min-h-0 items-center gap-1 rounded-full bg-[var(--surface-alt)] py-1 pl-3 pr-2 text-xs text-[var(--text)]"
              >
                分类：{selectedCatLabel}
                <IconX className="h-3 w-3 text-[var(--dim)]" />
              </button>
            )}
            {sourceFilter && (
              <button
                type="button"
                aria-label="清除来源筛选"
                onClick={() => {
                  setSourceFilter("");
                  resetList();
                }}
                className="flex h-7 min-h-0 items-center gap-1 rounded-full bg-[var(--surface-alt)] py-1 pl-3 pr-2 text-xs text-[var(--text)]"
              >
                来源：{sourceFilterLabel}
                <IconX className="h-3 w-3 text-[var(--dim)]" />
              </button>
            )}
            {fitFilter && (
              <button
                type="button"
                aria-label="清除适配筛选"
                onClick={() => {
                  setFitFilter("");
                  resetList();
                }}
                className="flex h-7 min-h-0 items-center gap-1 rounded-full bg-[var(--surface-alt)] py-1 pl-3 pr-2 text-xs text-[var(--text)]"
              >
                Muse适配：{FIT_LABEL[fitFilter]}
                <IconX className="h-3 w-3 text-[var(--dim)]" />
              </button>
            )}
            {(search.trim() || category || sourceFilter || fitFilter) && (
              <button
                type="button"
                aria-label="清除全部筛选"
                onClick={() => {
                  setSearch("");
                  setCategory("");
                  setSourceFilter("");
                  setFitFilter("");
                  resetList();
                }}
                className="flex h-7 min-h-0 items-center rounded-full px-2 text-xs font-medium text-[var(--accent)]"
              >
                清除全部
              </button>
            )}
          </div>
        </div>

        {/* List: skeleton cards while a switch (or the first page)
            loads, so the tap answers immediately instead of leaving
            the previous combo's cards sitting there. */}
        {listLoading ? (
          <ListSkeleton />
        ) : (
        <ul
          aria-busy={listLoadingMore}
          className="mt-3 grid grid-cols-1 items-start gap-3 lg:grid-cols-2"
        >
          {visible.map((item) => {
            const cat = item.catalog;
            const catSource = cat ? sourcesById.get(cat.sourceId) : undefined;
            const isSubdir = !!cat?.url.includes("/tree/");
            const inst = item.installed;
            // Installed skills show their resolved repo stars (own
            // repo plain, collection repo labeled 源仓库）; catalog
            // rows show own stars if the source list carried them or
            // we looked them up, subdirectory skills their source
            // repo's; otherwise 查询中/待查/查不到.
            const definiteLabel = inst?.starsText
              ? inst.starsKind === "source"
                ? `源仓库 ★ ${inst.starsText}`
                : `★ ${inst.starsText}`
              : cat?.starsText
                ? isSubdir
                  ? `源仓库 ★ ${cat.starsText}`
                  : `★ ${cat.starsText}`
                : isSameSourceSubdir(cat, catSource) && catSource?.starsText
                  ? `源仓库 ★ ${catSource.starsText}`
                  : (cat && cat.starsCheckedAt) ||
                      (inst?.sourceType === "custom" && inst.starsCheckedAt)
                    ? "星数查不到"
                    : "";
            const starsLabel =
              definiteLabel ||
              (cat
                ? fetchingStarIds.has(cat.id) ||
                  !attemptedStarIds.has(cat.id) ||
                  (inst && fetchingInstalledFolders.has(inst.folder))
                  ? "★ 查询中…"
                  : "★ 待查"
                : inst?.sourceType === "custom" && !installedStarsBlocked
                  ? fetchingInstalledFolders.has(inst.folder) ||
                    !attemptedInstalledFolders.has(inst.folder)
                    ? "★ 查询中…"
                    : "★ 待查"
                  : "");
            return (
              <SkillCard
                key={`${item.key}-${item.catalog?.id ?? "local"}`}
                item={item}
                isOpen={expanded === item.key}
                copied={copiedKey === item.key}
                skillMdChecking={!!cat && checkingSkillMdId === cat.id}
                skillMdCheckFailed={!!cat && failedSkillMdId === cat.id}
                onRetrySkillMd={onRetrySkillMd}
                starsLabel={starsLabel}
                sourceName={catSource?.name ?? ""}
                catSource={catSource}
                noteValue={noteDraft[item.key] ?? item.mark?.note ?? ""}
                sourceValue={
                  sourceDraft[item.key] ??
                  item.installed?.sourceUrl ??
                  (item.installed?.starsRepo
                    ? `https://github.com/${item.installed.starsRepo}`
                    : "")
                }
                onToggleDetail={onToggleDetail}
                onOpenDetail={onOpenDetail}
                onCopy={onCopy}
                onToggleWant={onToggleWant}
                onNoteChange={onNoteChange}
                onSaveNote={onSaveNote}
                onSourceChange={onSourceChange}
                onSaveSource={onSaveSource}
              />
            );
          })}
        </ul>
        )}

        {/* 显示更多 keeps the loaded cards and grows skeleton cards
            where the next page will land. */}
        {listLoadingMore && <ListSkeleton count={2} />}
        {itemsQuery.error && (
          <div className="mt-6 rounded-2xl bg-[var(--surface)] px-4 py-10 text-center">
            <p className="text-sm text-[var(--dim)]">这一页没能加载出来。</p>
            <button
              type="button"
              onClick={() => itemsQuery.refetch()}
              className="mt-3 inline-flex h-10 items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--on-accent)]"
            >
              重新加载
            </button>
          </div>
        )}

        {total === 0 && !listLoading && !itemsQuery.error && (
          <div className="mt-6 rounded-2xl bg-[var(--surface)] px-4 py-10 text-center">
            <p className="text-sm text-[var(--dim)]">
              {tab === "want"
                ? "想装清单还是空的。在未安装列表里点「想装」标记候选。"
                : data.meta.bootstrap
                  ? "默认源正在后台入库，先入完的先上架，稍等几秒这里就有条目。"
                  : data.sources.length === 0
                    ? "还没有收录源。打开上方源管理，贴一个 GitHub 清单仓库链接。"
                    : "没有符合条件的 skill，换个关键词或清掉筛选试试。"}
            </p>
            {(search || category || sourceFilter || fitFilter) && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setCategory("");
                  setSourceFilter("");
                  setFitFilter("");
                  resetList();
                }}
                className="mt-3 inline-flex h-10 items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--on-accent)]"
              >
                清除筛选
              </button>
            )}
          </div>
        )}

        {total > shown && !listLoading && (
          <button
            type="button"
            aria-busy={itemsQuery.isPlaceholderData}
            onClick={() => setShown((n) => n + PAGE)}
            disabled={itemsQuery.isPlaceholderData}
            className={`btn mt-4 flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl text-sm font-medium ${
              itemsQuery.isPlaceholderData
                ? "bg-[var(--accent-bg)] text-[var(--accent)]"
                : "bg-[var(--surface)] text-[var(--text)]"
            }`}
          >
            {itemsQuery.isPlaceholderData && <Spinner />}
            {itemsQuery.isPlaceholderData
              ? "加载中…"
              : `显示更多（还剩 ${total - shown} 条）`}
          </button>
        )}

        {/* Overlap + extras */}
        {(overlapGroups.length > 0 ||
          data.meta.extras.cronJobs.length > 0 ||
          data.meta.extras.globalRuleFiles.length > 0) && (
          <section aria-label="功能重叠与附带盘点" className="mt-8">
            {overlapGroups.length > 0 && (
              <>
                <h2 className="text-base font-semibold">功能重叠候选</h2>
                <p className="mt-1 text-xs text-[var(--dim)]">
                  同主题装了多个，留哪个你说了算，集市不会自动清理。
                </p>
                <ul className="mt-3 grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
                  {overlapGroups.map((g) => (
                    <li key={g.topic} className="rounded-2xl bg-[var(--surface)] px-4 py-4">
                      <div className="text-sm font-medium">
                        {g.topic} <span className="mono text-xs text-[var(--dim)]">{g.skills.length} 个</span>
                      </div>
                      <p className="mono mt-1 break-words text-xs leading-relaxed text-[var(--dim)]">
                        {g.skills.join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {(data.meta.extras.cronJobs.length > 0 ||
              data.meta.extras.globalRuleFiles.length > 0) && (
              <p className="mt-4 text-xs leading-relaxed text-[var(--dim)]">
                附带盘点：定时任务 {data.meta.extras.cronJobs.length} 个
                {data.meta.extras.cronJobs.length
                  ? `（${data.meta.extras.cronJobs.join("、")}）`
                  : ""}
                ；全局规则文件 {data.meta.extras.globalRuleFiles.join("、") || "无"}。
              </p>
            )}
          </section>
        )}
      </main>

      {toast && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-safe-offset-4 z-50 mx-auto flex max-w-3xl lg:max-w-xl items-center gap-3 rounded-2xl bg-[var(--text)] px-4 py-3 text-sm leading-relaxed text-[var(--bg)] shadow-2xl"
        >
          <span className="min-w-0 flex-1">{toast}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setToast("")}
            className="grid h-8 min-h-0 w-8 shrink-0 place-items-center rounded-full opacity-70"
          >
            <IconX />
          </button>
        </div>
      )}

      {/* Bottom sheets for category / source / fit / sort */}
      {sheet === "category" && (
        <Sheet title="选择分类" onClose={() => setSheet(null)}>
          <div className="shrink-0 px-4 pb-2 pt-1">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]">
                <IconSearch />
              </span>
              <input
                aria-label="搜索分类"
                placeholder={
                  facetLoading || facetError
                    ? "搜分类"
                    : `搜分类（共 ${categoryOptions.length} 个）`
                }
                value={sheetSearch}
                onChange={(e) => setSheetSearch(e.target.value)}
                className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
              />
            </div>
            {facetHint}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-safe">
            {facetStatus}
            <div className="divide-y divide-[var(--border)]/60">
              {!facetStatus && !sheetSearch.trim() && (
                <SheetOption
                  label="全部分类"
                  count={
                    facet && facet.categoryTotal > 0
                      ? facet.categoryTotal
                      : undefined
                  }
                  selected={!category}
                  onSelect={() => {
                    setCategory("");
                    resetList();
                    setSheet(null);
                  }}
                />
              )}
              {!facetStatus &&
                categoryOptions
                .filter((c) => {
                  const q = sheetSearch.trim().toLowerCase();
                  return (
                    !q ||
                    c.label.toLowerCase().includes(q) ||
                    c.category.toLowerCase().includes(q)
                  );
                })
                .map((c) => (
                  <SheetOption
                    key={c.category}
                    label={c.label}
                    count={c.count}
                    selected={category === c.category}
                    onSelect={() => {
                      setCategory(c.category);
                      resetList();
                      setSheet(null);
                    }}
                  />
                ))}
            </div>
            {!facetStatus &&
              sheetSearch.trim() &&
              !categoryOptions.some((c) => {
                const q = sheetSearch.trim().toLowerCase();
                return (
                  c.label.toLowerCase().includes(q) ||
                  c.category.toLowerCase().includes(q)
                );
              }) && (
                <p className="px-4 py-8 text-center text-sm text-[var(--dim)]">
                  当前筛选下没有这个分类，换个词试试。
                </p>
              )}
            {!facetStatus && !sheetSearch.trim() && categoryOptions.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-[var(--dim)]">
                当前筛选下没有带分类的结果，清掉其它筛选再看。
              </p>
            )}
          </div>
        </Sheet>
      )}

      {sheet === "source" && (
        <Sheet title="选择来源" onClose={() => setSheet(null)}>
          {facetHint}
          <div className="min-h-0 flex-1 overflow-y-auto pb-safe">
            {facetStatus}
            {!facetStatus && (
              <div className="divide-y divide-[var(--border)]/60">
                <SheetOption
                  label="全部来源"
                  count={
                    sourceFacet && sourceFacet.total > 0
                      ? sourceFacet.total
                      : undefined
                  }
                  selected={!sourceFilter}
                  onSelect={() => {
                    setSourceFilter("");
                    resetList();
                    setSheet(null);
                  }}
                />
                {sourceFacet && sourceFacet.custom > 0 && (
                  <SheetOption
                    label="已装 · 自定义"
                    count={sourceFacet.custom}
                    selected={sourceFilter === "custom"}
                    onSelect={() => {
                      setSourceFilter("custom");
                      resetList();
                      setSheet(null);
                    }}
                  />
                )}
                {sourceFacet && sourceFacet.system > 0 && (
                  <SheetOption
                    label="已装 · 系统自带"
                    count={sourceFacet.system}
                    selected={sourceFilter === "system"}
                    onSelect={() => {
                      setSourceFilter("system");
                      resetList();
                      setSheet(null);
                    }}
                  />
                )}
                {data.sources
                  .filter((s) => (sourceCountById.get(s.id) ?? 0) > 0)
                  .map((s) => (
                    <SheetOption
                      key={s.id}
                      label={s.ownerRepo}
                      sub={`${s.name}${s.starsText ? ` · 源仓库 ★ ${s.starsText}` : ""}`}
                      count={sourceCountById.get(s.id)}
                      selected={sourceFilter === String(s.id)}
                      onSelect={() => {
                        setSourceFilter(String(s.id));
                        resetList();
                        setSheet(null);
                      }}
                    />
                  ))}
              </div>
            )}
          </div>
        </Sheet>
      )}

      {sheet === "fit" && (
        <Sheet title="Muse 适配" onClose={() => setSheet(null)}>
          <div className="min-h-0 flex-1 overflow-y-auto pb-safe">
            <p className="px-4 pb-1 pt-1 text-xs leading-relaxed text-[var(--dim)]">
              按有没有 SKILL.md、底层依赖云端能不能跑（ffmpeg / 代码动画能，GPU /
              付费接口 / 桌面应用不能）、许可和安全评级做的初筛。独立仓库还没查有没有
              SKILL.md 时先标待确认，展开详情现查仓库，查到带说明书且没有其他拦截就改适合，查不到改谨慎。已安装的默认适合。
            </p>
            {facetHint}
            {facetStatus}
            {!facetStatus && (
            <div className="divide-y divide-[var(--border)]/60">
              <SheetOption
                label="全部适配"
                count={facet && facet.fitTotal > 0 ? facet.fitTotal : undefined}
                selected={!fitFilter}
                onSelect={() => {
                  setFitFilter("");
                  resetList();
                  setSheet(null);
                }}
              />
              {fitCounts.fit > 0 && (
              <SheetOption
                label="适合"
                sub="带 SKILL.md、云端能跑，装前审计即可"
                count={fitCounts.fit}
                selected={fitFilter === "fit"}
                onSelect={() => {
                  setFitFilter("fit");
                  resetList();
                  setSheet(null);
                }}
              />
              )}
              {fitCounts.pending > 0 && (
              <SheetOption
                label="待确认"
                sub="独立仓库还没查有没有 SKILL.md，展开详情现查，查完再判适合还是谨慎"
                count={fitCounts.pending}
                selected={fitFilter === "pending"}
                onSelect={() => {
                  setFitFilter("pending");
                  resetList();
                  setSheet(null);
                }}
              />
              )}
              {fitCounts.caution > 0 && (
              <SheetOption
                label="谨慎"
                sub="安全评级谨慎、要自备 Key、许可受限，或查过没找到 SKILL.md"
                count={fitCounts.caution}
                selected={fitFilter === "caution"}
                onSelect={() => {
                  setFitFilter("caution");
                  resetList();
                  setSheet(null);
                }}
              />
              )}
              {fitCounts.unfit > 0 && (
              <SheetOption
                label="不适合"
                sub="依赖 GPU / 付费接口 / 桌面应用 / 真机"
                count={fitCounts.unfit}
                selected={fitFilter === "unfit"}
                onSelect={() => {
                  setFitFilter("unfit");
                  resetList();
                  setSheet(null);
                }}
              />
              )}
            </div>
            )}
          </div>
        </Sheet>
      )}

      {sheet === "sort" && (
        <Sheet title="排序方式" onClose={() => setSheet(null)}>
          <div className="min-h-0 flex-1 overflow-y-auto pb-safe">
            <div className="divide-y divide-[var(--border)]/60">
              <SheetOption
                label="星数优先"
                sub="按卡片显示的星数从高到低，源仓库星数也算"
                selected={sort === "stars"}
                onSelect={() => {
                  setSort("stars");
                  setSheet(null);
                }}
              />
              <SheetOption
                label="名称排序"
                sub="按 skill 名字字母顺序"
                selected={sort === "name"}
                onSelect={() => {
                  setSort("name");
                  setSheet(null);
                }}
              />
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}
