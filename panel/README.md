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
| `server.py` | 服务端：零依赖（标准库 + SQLite），分块异步入库、搜索/筛选/排序/分页、想装存储 |

## 在 Muse 里导入

对 Muse 说「打开技能集市」时，构建者必须：

1. 原样使用本目录 `index.html` / `styles.css` / `app.js` 作为面板前端，
   不改颜色、圆角、列宽、间距，不加统计大卡片。
2. 服务端按 `server.py` 的接口实现（或直接运行它）：`getPanel` 计数概览、
   `queryItems` 当前页 60 条、`getFilterCounts` 按已选筛选计数 0 条隐藏、
   `suggestItems` 联想、想装增量写入。目录七万量级禁止整表下发前端。
3. 数据先行：先跑 `scripts/inventory.py --fast` 秒级出已装+缓存，
   面板先显示；五源后台并行拉取、分块入库，顶部常驻总进度+每源进度，
   先入完先上架，不等全量、不全屏转圈。
4. 交付前按 `references/panel-spec.md` 验收清单逐项自检并汇报 ✅/❌。

## 本地单独运行（可选）

```bash
python3 scripts/inventory.py --json catalog.json --md catalog.md
python3 panel/server.py --catalog catalog.json --port 8765
# 打开 http://127.0.0.1:8765/
```

想装/备注存在 `panel/panel.db`，重新盘点、重新入库不冲掉。
本目录不含任何个人数据：没有已安装清单、没有想装备注、没有账号信息。
