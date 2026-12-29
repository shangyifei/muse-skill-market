#!/usr/bin/env python3
"""技能集市面板服务端（代码版，随 skill 直接导入，不重新构建）。

零第三方依赖：Python 标准库 http.server + sqlite3。仅本地单独运行用；
Muse Space 里用 panel/space-actions.ts（动作版，与本文件接口一一对应）。
- 数据：scripts/inventory.py 输出的 catalog.json，分块异步入库（每块 ≤2000 条），
  已入库条目立刻可查；入库进度经 /api/panel 返回，前端顶部常驻显示。
- 接口：/api/panel（计数+概览+入库进度）/api/items（服务端搜索/筛选/排序/分页，
  只回当前页）/api/filter-counts（按已选筛选重算，0 条不下发）
  /api/suggest（搜索联想）/api/want（想装开关，增量）/api/sources（源管理列表）
- 星数排序统一规则：独立仓库与已装按显示星数降序；未装子目录
  （stars_kind=source-repo）排独立仓库之后，彼此按源仓库星数降序；
  无星数沉底，不当 0 星混排。
用法：
  python3 panel/server.py --catalog catalog.json --port 8765
  # 打开 http://127.0.0.1:8765/
想装/备注存 panel.db（--db 可改），重新入库不冲掉。
"""
import argparse, json, sqlite3, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

HERE = Path(__file__).resolve().parent
DB_PATH = HERE / "panel.db"
LOCK = threading.Lock()
PROGRESS = {"state": "idle", "loaded": 0, "total": 0, "sources": []}
SUMMARY = {}

SCHEMA = """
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
"""


def db():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def import_catalog(catalog_path):
    """分块异步入库：先入完先上架，进度写 PROGRESS 供前端轮询。"""
    global SUMMARY
    data = json.loads(Path(catalog_path).read_text(encoding="utf-8"))
    SUMMARY = data.get("summary", {})
    entries = data.get("entries", [])
    PROGRESS.update(state="loading", loaded=0, total=len(entries),
                    sources=SUMMARY.get("sources", []))
    conn = db()
    conn.executescript(SCHEMA)
    conn.execute("DELETE FROM entries")  # marks 表不动，想装/备注保留
    conn.commit()
    cols = ["name", "description", "description_zh", "category",
            "category_zh", "source", "url", "license", "risk", "stars",
            "stars_kind", "source_repo", "source_origin",
            "github_search_url", "installed", "installed_kind", "fit",
            "fit_label", "fit_reason", "search_text"]
    sql = "INSERT OR REPLACE INTO entries(%s) VALUES(%s)" % (
        ",".join(cols), ",".join("?" * len(cols)))
    for i in range(0, len(entries), 2000):  # 每块 ≤2000 条
        rows = []
        for e in entries[i:i + 2000]:
            stars = e.get("stars")
            try:
                stars = float(stars) if stars not in (None, "") else None
            except (TypeError, ValueError):
                stars = None
            rows.append((
                e.get("name", ""), e.get("description", ""),
                e.get("description_zh", ""), e.get("category", ""),
                e.get("category_zh") or "未分类", e.get("source", ""),
                e.get("url", ""), e.get("license", ""),
                str(e.get("risk", "")).lower(), stars,
                e.get("stars_kind", ""), e.get("source_repo", ""),
                e.get("source_origin", ""), e.get("github_search_url", ""),
                1 if e.get("installed") else 0,
                e.get("installed_kind", ""), e.get("fit", "good"),
                e.get("fit_label", "适合"), e.get("fit_reason", ""),
                " ".join(str(e.get(k, "")) for k in
                         ("name", "description", "description_zh",
                          "category", "category_zh", "source")).lower()))
        with LOCK:
            conn.executemany(sql, rows)
            conn.commit()
        PROGRESS["loaded"] = min(i + 2000, len(entries))
        time.sleep(0)  # 让出空隙给查询，入库不堵面板
    conn.close()
    PROGRESS.update(state="done", loaded=len(entries))


def where_clause(q, skip=None):
    """页签/搜索/分类/来源/适配 → WHERE；skip 用于筛选计数时跳过自身维度。"""
    cond, args = [], []
    tab = q.get("tab", ["all"])[0]
    if tab == "installed":
        cond.append("e.installed=1")
    elif tab == "uninstalled":
        cond.append("e.installed=0")
    elif tab == "want":
        cond.append("COALESCE(m.want,0)=1")
    kw = q.get("q", [""])[0].strip().lower()
    if kw:
        cond.append("e.search_text LIKE ?")
        args.append("%" + kw + "%")
    for key, col in (("category", "e.category_zh"),
                     ("source", "e.source"), ("fit", "e.fit")):
        if skip == key:
            continue
        val = q.get(key, [""])[0]
        if val:
            cond.append(col + "=?")
            args.append(val)
    return (" WHERE " + " AND ".join(cond)) if cond else "", args


# 星数排序：未装子目录后置组内按源仓库星降序；其余按显示星降序；无星沉底
STAR_ORDER = """ORDER BY
  CASE WHEN e.stars IS NULL THEN 1 ELSE 0 END,
  CASE WHEN e.installed=0 AND e.stars_kind='source-repo' THEN 1 ELSE 0 END,
  e.stars DESC, e.name COLLATE NOCASE"""
NAME_ORDER = "ORDER BY e.name COLLATE NOCASE"
JOIN = " FROM entries e LEFT JOIN marks m ON m.name=e.name"


def row_out(r):
    d = dict(r)
    d["installed"] = bool(d["installed"])
    d["want"] = bool(d.pop("want", 0))
    if d.get("stars") is not None and float(d["stars"]).is_integer():
        d["stars"] = int(d["stars"])
    return d


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if u.path == "/api/panel":
                self.api_panel()
            elif u.path == "/api/items":
                self.api_items(q)
            elif u.path == "/api/filter-counts":
                self.api_filter_counts(q)
            elif u.path == "/api/suggest":
                self.api_suggest(q)
            elif u.path == "/api/sources":
                self.send_json({"sources": SUMMARY.get("sources", []),
                                "progress": PROGRESS})
            else:
                self.serve_static(u.path)
        except Exception as exc:  # 前端自动重试并提示可能正在入库
            self.send_json({"error": str(exc)}, 500)

    def do_POST(self):
        u = urlparse(self.path)
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        if u.path == "/api/want":
            conn = db()
            conn.executescript(SCHEMA)
            conn.execute(
                "INSERT INTO marks(name,want,note) VALUES(?,?,?) "
                "ON CONFLICT(name) DO UPDATE SET want=excluded.want,"
                "note=excluded.note",
                (body["name"], 1 if body.get("want") else 0,
                 body.get("note", "")))
            conn.commit()
            conn.close()
            self.send_json({"ok": True, "name": body["name"],
                            "want": bool(body.get("want"))})
        else:
            self.send_json({"error": "not found"}, 404)

    def serve_static(self, path):
        name = {"/": "index.html", "/index.html": "index.html",
                "/styles.css": "styles.css", "/app.js": "app.js",
                "/space-transport.js": "space-transport.js"}.get(path)
        if not name:
            self.send_json({"error": "not found"}, 404)
            return
        f = HERE / name
        ctype = {"index.html": "text/html", "styles.css": "text/css",
                 "app.js": "text/javascript",
                 "space-transport.js": "text/javascript"}[name]
        body = f.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def api_panel(self):
        conn = db()
        conn.executescript(SCHEMA)
        one = lambda sql: conn.execute(sql).fetchone()[0]
        fit = {r[0]: r[1] for r in conn.execute(
            "SELECT fit,COUNT(*) FROM entries WHERE installed=0 GROUP BY fit")}
        out = {
            "installed_total": one("SELECT COUNT(*) FROM entries WHERE installed=1"),
            "installed_custom": one("SELECT COUNT(*) FROM entries WHERE installed_kind='custom'"),
            "installed_system": one("SELECT COUNT(*) FROM entries WHERE installed_kind='system'"),
            "catalog_total": one("SELECT COUNT(*) FROM entries"),
            "uninstalled_total": one("SELECT COUNT(*) FROM entries WHERE installed=0"),
            "want_total": one("SELECT COUNT(*) FROM marks WHERE want=1"),
            "uninstalled_fit": {k: fit.get(k, 0)
                                for k in ("good", "caution", "bad")},
            "sources": SUMMARY.get("sources", []),
            "generated_at": SUMMARY.get("generated_at", ""),
            "complete": SUMMARY.get("complete", True),
            "progress": PROGRESS,
        }
        conn.close()
        self.send_json(out)

    def api_items(self, q):
        where, args = where_clause(q)
        limit = min(int(q.get("limit", ["60"])[0]), 500)
        offset = int(q.get("offset", ["0"])[0])
        order = NAME_ORDER if q.get("sort", ["stars"])[0] == "name" else STAR_ORDER
        conn = db()
        conn.executescript(SCHEMA)
        total = conn.execute("SELECT COUNT(*)" + JOIN + where, args).fetchone()[0]
        rows = conn.execute(
            "SELECT e.*, COALESCE(m.want,0) AS want, COALESCE(m.note,'') AS note"
            + JOIN + where + " " + order + " LIMIT ? OFFSET ?",
            args + [limit, offset]).fetchall()
        conn.close()
        self.send_json({"total": total, "offset": offset,
                        "items": [row_out(r) for r in rows]})

    def api_filter_counts(self, q):
        # 每维度叠加页签/搜索/另外两个已选筛选重算；0 条不下发
        conn = db()
        conn.executescript(SCHEMA)
        out = {}
        for key, col in (("category", "e.category_zh"),
                         ("source", "e.source"), ("fit", "e.fit")):
            where, args = where_clause(q, skip=key)
            rows = conn.execute(
                "SELECT %s,COUNT(*)%s%s GROUP BY %s HAVING COUNT(*)>0 "
                "ORDER BY COUNT(*) DESC" % (col, JOIN, where, col),
                args).fetchall()
            out[key] = [{"value": r[0], "count": r[1]} for r in rows if r[0]]
        conn.close()
        self.send_json(out)

    def api_suggest(self, q):
        kw = q.get("q", [""])[0].strip().lower()
        conn = db()
        conn.executescript(SCHEMA)
        rows = conn.execute(
            "SELECT name FROM entries WHERE lower(name) LIKE ? "
            "ORDER BY installed DESC, stars DESC LIMIT 5",
            (kw + "%",)).fetchall() if kw else []
        conn.close()
        self.send_json({"suggestions": [r[0] for r in rows]})


def main():
    global DB_PATH
    ap = argparse.ArgumentParser(description="技能集市面板服务端")
    ap.add_argument("--catalog", default="catalog.json",
                    help="inventory.py 输出的 catalog.json")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--db", default=str(DB_PATH))
    args = ap.parse_args()
    DB_PATH = Path(args.db)
    # 先起服务出页面，入库后台跑：已入库先上架，进度顶部显示
    threading.Thread(target=import_catalog, args=(args.catalog,),
                     daemon=True).start()
    print("技能集市面板: http://127.0.0.1:%d/" % args.port)
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
