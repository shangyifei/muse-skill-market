# 面板代码（直接导入，不重新构建）

本目录是技能集市面板的**现成代码**，样式与交互已经写死。安装本 skill 时
直接导入这套代码生成面板，**不要**按规格重新生成 UI——重新构建容易慢
（等五源拉完才出页面）和丑（自由发挥样式）。

## 文件

| 文件 | 作用 |
|---|---|
| `index.html` | 面板结构：概览文字行、搜索、四页签、四筛选、卡片列表、抽屉 |
| `styles.css` | 设计令牌与布局数值（照 `references/panel-spec.md` 硬规格，勿改） |
| `app.js` | 前端：服务端分页、筛选计数、入库进度轮询、想装增量、复制提示 |
| `space-transport.js` | 传输垫片：把 app.js 的 fetch('/api/...') 转到 Space 动作，前端不用改 |
| `space-actions.ts` | Space 动作版服务端：与 server.py 接口/SQL/排序一一对应，直接复制，只接 Store 两函数 |
| `CHECKSUMS.sha256` | 前端五文件校验和，复制后逐字节校验一致 |
| `server.py` | 本地单独运行用服务端（标准库 + SQLite）；Space 里跑不了，不要拿它逐接口翻译 |

## 在 Muse 里导入

对 Muse 说「打开技能集市」时，构建者必须：

1. 前端五文件（`index.html` / `styles.css` / `app.js` /
   `space-transport.js` / `space-actions.ts`）逐字节直接复制，复制后按
   `CHECKSUMS.sha256` 校验哈希；不改颜色、圆角、列宽、间距、文案，
   不加统计大卡片，不按规格重新生成 UI。
2. 服务端直接复制 `space-actions.ts`（Space 跑不了 `server.py`，禁止自己
   逐接口翻译）：只把 Store 的 query/execute 接到 Space 数据库、注入查
   星数与翻译函数，再把动作挂到 `window.__SKILL_MARKET_ACTIONS__`，
   垫片自动把 app.js 的 fetch 转成动作调用。目录七万量级禁止整表下发。
3. 概览写死三行不许加长，口径标注只放源管理；当前页星数与中文简介
   必须补齐，空着不许交付（细则见 SKILL.md「完全一致硬要求」）。
4. 数据先行：先跑 `scripts/inventory.py --fast` 秒级出已装+缓存，
   面板先显示；五源后台并行拉取、分块入库，顶部常驻总进度+每源进度，
   先入完先上架，不等全量、不全屏转圈。
5. 交付前按 `references/panel-spec.md` 验收清单逐项自检并汇报 ✅/❌。

## 本地单独运行（可选）

```bash
python3 scripts/inventory.py --json catalog.json --md catalog.md
python3 panel/server.py --catalog catalog.json --port 8765
# 打开 http://127.0.0.1:8765/
```

想装/备注存在 `panel/panel.db`，重新盘点、重新入库不冲掉。
本目录不含任何个人数据：没有已安装清单、没有想装备注、没有账号信息。
