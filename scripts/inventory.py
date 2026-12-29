#!/usr/bin/env python3
"""技能集市 muse-skill-market 盘点脚本（只读，零第三方依赖，渐进式）。

渐进式流程（先出已装+缓存目录，再后台补全；这只是 catalog 生成，不是面板构建，面板由大模型复制 space/ 源码构建）：
1. 第一阶段（秒级，无网络）：扫描本机已安装技能 + 读取本地缓存里上次拉到的
   目录，立刻写出 catalog.json / catalog.md，summary.complete=false。
   这份 catalog 用于生成面板种子和汇报数字，不等于面板已建好。
2. 第二阶段（后台补全）：五个目录源并行拉取（线程池 + gzip + ETag 条件
   请求），哪个源先回来就先合并哪个、原子重写 catalog，并打印一行进度
   JSON；全部回来后 summary.complete=true。
3. 缓存：每源一份，默认 ~/.cache/muse-skill-market/<源id>.json，24 小时
   内新鲜缓存直接用、不发请求；过期缓存先展示旧数据再后台刷新（stale）。

用法：
  python3 scripts/inventory.py              # 渐进式全流程（默认）
  python3 scripts/inventory.py --fast       # 只出第一阶段：已装+缓存，零网络
  python3 scripts/inventory.py --refresh    # 忽略缓存新鲜度，强制并行刷新五源
  python3 scripts/inventory.py --no-fetch   # 只盘点已安装（兼容旧用法）

只读盘点，不修改任何技能文件；源里没有的数据（星数/许可/评级）留空，
绝不编造。拉取失败的源在 summary.sources 里标明 error，并保留其缓存数据。
"""

import argparse
import csv
import gzip
import io
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

REF_DIR = Path(__file__).resolve().parent.parent / "references"
DEFAULT_DIRS = ["/opt/muse/skills", "~/workspace/custom-skills"]
DEFAULT_CACHE_DIR = "~/.cache/muse-skill-market"
START = time.monotonic()


def elapsed_ms():
    return int((time.monotonic() - START) * 1000)


_EMIT_LOCK = threading.Lock()


def emit(event):
    """进度事件：一行一个 JSON，面板/调用方按行读，边跑边渲染。
    并行拉取时多线程共用，加锁防行交错。"""
    event["elapsed_ms"] = elapsed_ms()
    with _EMIT_LOCK:
        print(json.dumps(event, ensure_ascii=False), flush=True)


def load_json(name, default):
    try:
        return json.loads((REF_DIR / name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


CATEGORY_ZH = load_json("category-zh.json", {})


def category_zh(cat):
    if not cat:
        return "未分类"
    return CATEGORY_ZH.get(str(cat).strip().lower(), str(cat).strip())


# ---------- 已安装盘点（本地，毫秒级） ----------

def parse_frontmatter(text):
    """解析 SKILL.md 头部 --- 包裹的简单 YAML（只取 name/description）。"""
    meta = {}
    if not text.startswith("---"):
        return meta
    end = text.find("\n---", 3)
    if end < 0:
        return meta
    for line in text[3:end].splitlines():
        m = re.match(r"^(name|description)\s*:\s*(.+)$", line.strip())
        if m:
            meta[m.group(1)] = m.group(2).strip().strip("\"'")
    return meta


def scan_installed(dirs):
    installed = []
    for d in dirs:
        root = Path(d).expanduser()
        if not root.is_dir():
            continue
        kind = "system" if str(root).startswith("/opt/") else "custom"
        for child in sorted(root.iterdir()):
            skill_md = child / "SKILL.md"
            if not child.is_dir() or not skill_md.is_file():
                continue
            try:
                text = skill_md.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            meta = parse_frontmatter(text)
            name = meta.get("name") or child.name
            desc = meta.get("description", "")
            if not desc:  # 无 frontmatter 时用首段正文兜底
                for line in text.splitlines():
                    line = line.strip().lstrip("#").strip()
                    if line and not line.startswith("---"):
                        desc = line
                        break
            gh = re.search(r"github\.com/([\w.-]+/[\w.-]+)", text)
            installed.append({
                "source_repo": gh.group(1).removesuffix(".git") if gh else "",
                "source_origin": "skill-file" if gh else "",
                "stars": None, "stars_kind": "",
                "github_search_url": "https://github.com/search?q=%s+in:name&type=repositories&s=stars&o=desc" % name,
                "name": name,
                "description": desc,
                "category": "",
                "source": "已安装 · " + ("系统" if kind == "system" else "自定义"),
                "url": "",
                "installed": True,
                "installed_kind": kind,
            })
    return installed


# ---------- 目录源解析 ----------

def parse_source(src, text):
    entries = []
    if src["type"] == "hub-index":
        # 官方公开索引（≥5星）：JSON 数组或 {skills/items/results:[...]}
        data = json.loads(text)
        rows = data if isinstance(data, list) else next(
            (data[k] for k in ("skills", "items", "results", "entries")
             if isinstance(data.get(k), list)), [])
        for r in rows:
            name = r.get("name") or r.get("id") or r.get("repo", "").split("/")[-1]
            if not name:
                continue
            repo = r.get("repo") or r.get("full_name") or ""
            entries.append({
                "name": name, "description": r.get("description", ""),
                "category": r.get("category", ""), "source": src["name"],
                "url": r.get("url") or ("https://github.com/" + repo if repo else ""),
                "license": r.get("license", ""),
                "risk": str(r.get("risk") or r.get("safety") or "").lower(),
                "stars": r.get("stars", r.get("stargazers_count")),
                "stars_kind": "repo" if repo else "",
                "source_repo": repo,
            })
    elif src["type"] == "csv":
        for r in csv.DictReader(io.StringIO(text)):
            r = {(k or "").strip(): (v or "").strip() for k, v in r.items()}
            if not r.get("name"):
                continue
            entries.append({
                "name": r["name"], "description": r.get("description", ""),
                "category": r.get("category", ""), "source": src["name"],
                "url": "https://github.com/%s/tree/main/%s" % (src["repo"], r.get("path", "")),
                "license": r.get("license", ""), "risk": "",
                "stars": r.get("stars") or None, "stars_kind": "source-repo",
                "source_repo": src["repo"],
            })
    elif src["type"] == "json":
        data = json.loads(text)
        rows = data if isinstance(data, list) else data.get("skills", [])
        for r in rows:
            name = r.get("name") or r.get("id")
            if not name:
                continue
            entries.append({
                "name": name, "description": r.get("description", ""),
                "category": r.get("category", ""), "source": src["name"],
                "url": "https://github.com/%s/tree/main/%s" % (src["repo"], r.get("path", "")),
                "license": r.get("license", ""),
                "risk": str(r.get("risk", "")).lower(),
                "stars": r.get("stars", r.get("stargazers_count")),
                "stars_kind": "source-repo", "source_repo": src["repo"],
            })
    else:  # readme：解析 GitHub 仓库链接
        seen = set()
        for label, repo in re.findall(
                r"\[([^\]]+)\]\(https://github\.com/([\w.-]+/[\w.-]+)\)", text):
            repo = repo.removesuffix(".git")
            if repo in seen or repo == src["repo"]:
                continue
            seen.add(repo)
            entries.append({
                "name": label.strip() or repo, "description": repo,
                "category": "video", "source": src["name"],
                "url": "https://github.com/" + repo, "license": "", "risk": "",
                "stars": None, "stars_kind": "repo", "source_repo": repo,
            })
    return entries


# ---------- 缓存（每源一份，带 ETag / Last-Modified） ----------

def cache_path(cache_dir, src):
    return Path(cache_dir).expanduser() / (src["id"] + ".json")


def read_cache(cache_dir, src):
    try:
        data = json.loads(cache_path(cache_dir, src).read_text(encoding="utf-8"))
        if isinstance(data.get("entries"), list):
            return data
    except (OSError, ValueError):
        pass
    return None


def write_cache(cache_dir, src, entries, etag, last_modified):
    path = cache_path(cache_dir, src)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({
            "source_id": src["id"], "repo": src["repo"],
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "fetched_at_ts": time.time(),
            "etag": etag or "", "last_modified": last_modified or "",
            "entries": entries,
        }, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)  # 原子替换，读方不会读到半截文件
    except OSError:
        pass  # 缓存写失败不影响主流程


def cache_fresh(cache, ttl_hours):
    return bool(cache) and (time.time() - cache.get("fetched_at_ts", 0)
                             < ttl_hours * 3600)


# ---------- 并行拉取（gzip + 条件请求） ----------

def fetch_source(src, cache, on_progress=None):
    """返回 (entries, state, etag, last_modified, error)。
    state: fetched（新数据）/ not_modified（304，缓存仍有效）/ failed。
    on_progress(percent, downloaded_bytes, total_bytes)：下载进度回调，
    percent 为 0-100 整数（服务器没给总长时为 None），节流到每变 5% 报一次。"""
    if not src.get("url"):
        return None, "failed", "", "", "公开索引由面板服务端渠道入库，脚本不抓取"
    headers = {"User-Agent": "muse-skill-market",
               "Accept-Encoding": "gzip"}
    if cache:
        if cache.get("etag"):
            headers["If-None-Match"] = cache["etag"]
        if cache.get("last_modified"):
            headers["If-Modified-Since"] = cache["last_modified"]
    req = urllib.request.Request(src["url"], headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            total = int(resp.headers.get("Content-Length") or 0) or None
            chunks, downloaded, last_pct = [], 0, -5
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                chunks.append(chunk)
                downloaded += len(chunk)
                if on_progress:
                    pct = int(downloaded * 100 / total) if total else None
                    if pct is None or pct >= last_pct + 5:
                        last_pct = pct if pct is not None else last_pct
                        on_progress(pct, downloaded, total)
            if on_progress:
                on_progress(100, downloaded, total or downloaded)
            raw = b"".join(chunks)
            if resp.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
            text = raw.decode("utf-8", errors="replace")
            entries = parse_source(src, text)
            return (entries, "fetched", resp.headers.get("ETag", ""),
                    resp.headers.get("Last-Modified", ""), "")
    except urllib.error.HTTPError as exc:
        if exc.code == 304 and cache:  # 没变，继续用缓存，只刷新时间戳
            return cache["entries"], "not_modified", cache.get("etag", ""), \
                cache.get("last_modified", ""), ""
        return None, "failed", "", "", "HTTP %d" % exc.code
    except Exception as exc:  # 网络/解析失败标明，不静默丢弃
        return None, "failed", "", "", str(exc)


# ---------- 适配标记（规则见 references/fit-rules.md） ----------

BAD_RE = re.compile(
    r"\bgpu\b|cuda|desktop app|electron|paid api|api key required|"
    r"ios simulator|android emulator", re.I)


def fit_of(entry):
    if entry.get("installed"):
        return "good", "已安装"
    risk = str(entry.get("risk", "")).lower()
    if re.search(r"high|offensive|critical", risk):
        return "bad", "安全评级高风险"
    text = "%s %s %s" % (entry["name"], entry.get("description", ""),
                          entry.get("category", ""))
    if BAD_RE.search(text):
        return "bad", "依赖 GPU / 付费接口 / 桌面或真机"
    lic = str(entry.get("license", "")).strip().lower()
    if lic in ("unknown", "unlicensed", "none", "noassertion"):
        return "caution", "许可未标注，商用前先核"
    if risk in ("caution", "medium", "none", "unknown"):
        return "caution", "安全评级谨慎"
    return "good", "说明书型，云端可跑"


FIT_LABEL = {"good": "适合", "caution": "谨慎", "bad": "不适合"}


# ---------- 合并 + 写出（每一阶段都可调用，原子写） ----------

def build_and_write(installed, source_entries, source_report, complete,
                    json_path, md_path):
    installed_names = {e["name"] for e in installed}
    by_name = {}
    for entries in source_entries.values():
        for e in entries:
            e = dict(e)  # 不改缓存里的原条目
            e["installed"] = e["name"] in installed_names
            by_name.setdefault(e["name"], e)
    for e in installed:
        cur = by_name.get(e["name"])
        if cur is not None:  # 目录同名条目：已装优先，借其星数与来源仓库
            merged = dict(cur)
            merged.update({k: v for k, v in e.items() if v not in ("", None)})
            if not merged.get("source_repo"):
                merged["source_repo"] = cur.get("source_repo", "")
            if merged.get("stars") is None:
                merged["stars"] = cur.get("stars")
                merged["stars_kind"] = cur.get("stars_kind", "")
            merged["installed"] = True
            by_name[e["name"]] = merged
        else:
            by_name[e["name"]] = dict(e)
    entries = list(by_name.values())
    for e in entries:
        e["category_zh"] = category_zh(e.get("category"))
        e["fit"], e["fit_reason"] = fit_of(e)
        e["fit_label"] = FIT_LABEL[e["fit"]]
    entries.sort(key=lambda e: (not e["installed"], e["name"].lower()))

    uninstalled = [e for e in entries if not e["installed"]]
    dist = {k: sum(1 for e in uninstalled if e["fit"] == k)
            for k in ("good", "caution", "bad")}
    summary = {
        "name": "muse-skill-market",
        "name_zh": "技能集市",
        "complete": complete,  # false=渐进式第一阶段，目录还在补全
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "installed_total": len(installed),
        "installed_custom": sum(1 for e in installed
                                 if e["installed_kind"] == "custom"),
        "installed_system": sum(1 for e in installed
                                 if e["installed_kind"] == "system"),
        "catalog_total": len(entries),
        "uninstalled_total": len(uninstalled),
        "uninstalled_fit": dist,
        "sources": source_report,
    }

    for path, content in (
            (json_path, json.dumps({"summary": summary, "entries": entries},
                                   ensure_ascii=False)),  # 紧凑格式，写盘快
            (md_path, render_md(summary, entries))):
        p = Path(path)
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(content, encoding="utf-8")
        os.replace(tmp, p)
    return summary


def render_md(summary, entries):
    lines = [
        "# 技能集市目录摘要", "",
        "- 状态：%s" % ("完整" if summary["complete"]
                        else "渐进式第一阶段（已装+缓存，目录补全中）"),
        "- 已安装 %d（自定义 %d · 系统 %d）" % (
            summary["installed_total"], summary["installed_custom"],
            summary["installed_system"]),
        "- 目录收录 %d，未安装 %d" % (summary["catalog_total"],
                                     summary["uninstalled_total"]),
        "- 未装适配：适合 %d / 谨慎 %d / 不适合 %d" % (
            summary["uninstalled_fit"]["good"],
            summary["uninstalled_fit"]["caution"],
            summary["uninstalled_fit"]["bad"]),
        "", "## 源", "",
    ]
    for s in summary["sources"]:
        state_zh = {"fetched": "已拉取", "cached": "缓存（新鲜）",
                    "stale": "缓存（过期，刷新中）", "not_modified": "未变化",
                    "pending": "待拉取", "failed": "拉取失败",
                    "skipped": "未拉取"}.get(s["state"], s["state"])
        lines.append("- %s（%s）：%s，%d 条%s" % (
            s["name"], s["repo"], state_zh, s["count"],
            ("（" + s["error"] + "）") if s["error"] else ""))
    lines += ["", "## 已安装", ""]
    lines += ["- %s —— %s" % (e["name"], e["description"][:80])
              for e in entries if e["installed"]]
    return "\n".join(lines) + "\n"


# ---------- 主流程：渐进式 ----------

def main():
    ap = argparse.ArgumentParser(
        description="技能集市 muse-skill-market 盘点（只读，渐进式）")
    ap.add_argument("--json", default="catalog.json", help="结构化输出路径")
    ap.add_argument("--md", default="catalog.md", help="Markdown 摘要路径")
    ap.add_argument("--dir", action="append", default=[],
                    help="额外已安装技能目录（可多次）")
    ap.add_argument("--fast", action="store_true",
                    help="只出第一阶段（已装+缓存），零网络，秒级返回")
    ap.add_argument("--refresh", action="store_true",
                    help="忽略缓存新鲜度，强制并行刷新全部源")
    ap.add_argument("--no-fetch", action="store_true",
                    help="不拉取目录源，只盘点已安装")
    ap.add_argument("--cache-dir", default=DEFAULT_CACHE_DIR,
                    help="缓存目录（默认 ~/.cache/muse-skill-market）")
    ap.add_argument("--memory-sources", default="",
                    help="记忆/安装记录来源映射 JSON（{skill名: owner/repo}），"
                         "只回填无来源的已装 skill，标 source_origin=memory")
    ap.add_argument("--ttl-hours", type=float, default=24,
                    help="缓存新鲜期小时数（默认 24）")
    args = ap.parse_args()

    installed = scan_installed(DEFAULT_DIRS + args.dir)
    if args.memory_sources:  # 记忆来源回填：只填空缺，不覆盖已有/手填来源
        try:
            mapping = json.loads(Path(args.memory_sources).expanduser()
                                 .read_text(encoding="utf-8"))
        except (OSError, ValueError):
            mapping = {}
        for e in installed:
            repo = mapping.get(e["name"], "")
            if repo and not e.get("source_repo"):
                e["source_repo"] = repo
                e["source_origin"] = "memory"  # 详情标「来源：记忆/安装记录」，可改
    sources = [] if args.no_fetch else load_json("sources.json", [])
    caches = {src["id"]: read_cache(args.cache_dir, src) for src in sources}

    # 第一阶段：已装 + 已有缓存，立刻写出，面板先渲染
    source_entries, source_report, to_fetch = {}, [], []
    for src in sources:
        cache = caches[src["id"]]
        fresh = cache_fresh(cache, args.ttl_hours) and not args.refresh
        if cache:
            source_entries[src["id"]] = cache["entries"]
        if args.fast:
            state = "cached" if cache and fresh else \
                ("stale" if cache else "pending")
        elif fresh:
            state = "cached"  # 新鲜缓存不发请求
        else:
            state = "stale" if cache else "pending"
            to_fetch.append(src)
        source_report.append({
            "id": src["id"], "name": src["name"], "repo": src["repo"],
            "count": len(source_entries.get(src["id"], [])),
            "state": state, "error": "",
            "cached_at": cache.get("fetched_at", "") if cache else "",
        })
    report_by_id = {s["id"]: s for s in source_report}

    summary = build_and_write(
        installed, source_entries, source_report,
        complete=all(s["state"] == "cached" for s in source_report),
        json_path=args.json, md_path=args.md)
    def sources_snapshot():
        return [{"id": s["id"], "name": s["name"], "repo": s["repo"],
                 "state": s["state"], "count": s["count"],
                 "percent": 100 if s["state"] in
                 ("cached", "fetched", "not_modified") else 0}
                for s in source_report]

    emit({"phase": "initial", "complete": summary["complete"],
          "installed_total": summary["installed_total"],
          "catalog_total": summary["catalog_total"],
          "progress_percent": int(100 * sum(
              1 for s in source_report if s["state"] == "cached")
              / len(source_report)) if source_report else 100,
          "sources": sources_snapshot(),
          "sources_pending": [s["id"] for s in source_report
                              if s["state"] in ("pending", "stale")]})

    if not to_fetch:  # --fast / --no-fetch / 缓存全新鲜：到此结束
        return 0

    # 第二阶段：五源并行拉取，谁先回来谁先合并写出；逐源报下载百分比
    done = 0
    fractions = {src["id"]: 0 for src in to_fetch}  # 每源 0-100
    fractions_lock = threading.Lock()

    def overall_percent():
        with fractions_lock:
            pct = int(sum(fractions.values()) / len(to_fetch))
        # 下载完不等于合并完：全部 source_done 前总进度封顶 99
        return pct if done == len(to_fetch) else min(pct, 99)

    def make_progress_cb(src):
        def cb(percent, downloaded, total_bytes):
            with fractions_lock:
                if percent is not None:
                    fractions[src["id"]] = max(fractions[src["id"]], percent)
            emit({"phase": "source_progress", "source": src["id"],
                  "source_name": src["name"], "repo": src["repo"],
                  "percent": percent,
                  "downloaded_bytes": downloaded,
                  "total_bytes": total_bytes,
                  "progress_percent": overall_percent()})
        return cb

    with ThreadPoolExecutor(max_workers=len(to_fetch)) as pool:
        futures = {pool.submit(fetch_source, src, caches[src["id"]],
                               make_progress_cb(src)): src
                   for src in to_fetch}
        for fut in as_completed(futures):
            src = futures[fut]
            entries, state, etag, last_mod, error = fut.result()
            report = report_by_id[src["id"]]
            if entries is not None:
                source_entries[src["id"]] = entries
                write_cache(args.cache_dir, src, entries, etag, last_mod)
                report["state"] = state
                report["count"] = len(entries)
                report["cached_at"] = datetime.now(timezone.utc).isoformat()
            else:  # 失败保留缓存旧数据，没有缓存则该源为空并标明
                report["state"] = "failed"
                report["error"] = error
            done += 1
            with fractions_lock:
                fractions[src["id"]] = 100
            summary = build_and_write(
                installed, source_entries, source_report,
                complete=done == len(to_fetch),
                json_path=args.json, md_path=args.md)
            emit({"phase": "source_done", "source": src["id"],
                  "source_name": src["name"], "repo": src["repo"],
                  "state": report["state"], "error": error,
                  "count": report["count"], "percent": 100,
                  "done": done, "total": len(to_fetch),
                  "progress_percent": overall_percent(),
                  "sources": sources_snapshot(),
                  "catalog_total": summary["catalog_total"],
                  "complete": summary["complete"]})

    emit({"phase": "complete", "complete": True, "progress_percent": 100,
          "sources": sources_snapshot(),
          "installed_total": summary["installed_total"],
          "catalog_total": summary["catalog_total"],
          "uninstalled_total": summary["uninstalled_total"],
          "uninstalled_fit": summary["uninstalled_fit"]})
    return 0


if __name__ == "__main__":
    sys.exit(main())
