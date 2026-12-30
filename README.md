# 技能集市（muse-skill-market）

[中文](README.md) | [English](README.en.md)

给 Muse 装了上百个 Skill，又想看看全网还有什么能装？这个技能把**已安装**和**未安装**放在同一张面板上：装了什么、没装什么、哪些适合 Muse、哪些想装，一目了然。

**带线上原版源码，安装时由大模型逐字节复制并构建**：`space/` 就是线上技能集市面板的原版源码（React 客户端 + Space 服务端 23 个动作 + 数据库迁移），带哈希校验清单。安装不是把现成面板一键导入：首次使用时，Muse（大模型）会读取 `space/` 源码、逐字节复制（白名单三处除外，见 SKILL.md），再通过 Muse 平台构建成 Space。**这一步需要时间，通常要几分钟（以实际构建为准），不是秒开。**这样做的好处是每个用户装出来和原版完全一致，差异只剩各自的已装清单和目录数字。

**面板先交付、首次只自动入库三源**：构建建好 Space 就先交付，面板打开即可用。十一个默认源里，首次只自动入库三个——本地 X热门Skill（80 条，内嵌清单不用联网）、awesome-muse-skills、awesome-claude-video-skills，后台**并行拉取、串行入库、先入完的先上架**（`ensureDefaultSources`，构建交付后系统触发；若打开时还没开始，打开面板会自动触发一次），顶部显示入库进度和每源拉取中/入库中状态。其余八个默认源只在源管理里列出、不自动入库，想用时手动点「同步」才入库（手动同步后每日刷新会带上它）。这样首次进入快得多，不用等约七万条全部入完。拉取失败的源如实标注，可在源管理里点同步重试；用户移除过的默认源不会被自动加回，源管理里有「恢复默认源」按钮。源管理按钮状态分明：未入库是橙色「同步入库」，同步中显示「同步中…」并锁定其他源的同步/移除（显示「等同步完成」），已入库可再点「同步」重新拉取更新；手机端同步进度是整行进度卡片，不挤压文字。

## 它能做什么

- 📦 **已装盘点**：只读扫描系统与自定义技能目录，解析每个 SKILL.md，已装未装分开
- 🌐 **十一源收录**：十一个默认源（本地 X热门Skill 80 条 + 十个公开目录源：原五源 + 五个质量源 anthropics/skills、github/awesome-copilot、anthropics/knowledge-work-plugins、hesreallyhim/awesome-claude-code、VoltAgent/awesome-agent-skills，跨源按名字/链接去重合并；含 Composio 清单与 agent-skills-hub 公开索引），全部手动同步后七万条量级，服务端分页不卡；首次只自动入库三源，其余八源在源管理手动同步；可贴 GitHub 链接添加新源
- 🚦 **Muse 适配标记**：适合（绿）/ 谨慎（黄）/ 不适合（红）/ 待确认（独立仓库还没查 SKILL.md 时先标待确认，不提前判谨慎），按有没有说明书、云端能不能跑、许可能不能商用、安全评级初筛，点开看判定依据；独立仓库未确认带 SKILL.md 时先标待确认，展开详情会现查仓库（根目录/常见位置），查到带说明书且无其他拦截改适合、查不到改谨慎，并缓存结果（30 天后复查）
- 🔎 **搜索筛选**：名字/用途/分类搜索带联想，分类/来源/适配/星数筛选，全部/已安装/未安装/想装四页签，分类和徽标全中文
- ⭐ **想装清单**：未装的标记想装、写备注，一键复制安装请求发给 Muse；已装的复制调用示例
- 🔄 **持续更新**：重新盘点 + 同步源，想装和备注不被冲掉；增量更新不卡顿
- ⚡ **后台渐进入库**：面板先交付可用，首次只自动入库三源（本地 X热门Skill、awesome-muse-skills、awesome-claude-video-skills）后台并行拉取、串行入库、先入完先上架，顶部显示进度；其余八源手动同步，不用等约七万条入完

## 安装、构建与入库（实际流程）

```
首次使用「打开技能集市」
  └─ 第一步：构建面板（需要时间，通常几分钟）
       大模型读取 space/ 原版源码 → 逐字节复制（白名单三处除外）
       → 通过 Muse 平台构建 Space → 建好后才能打开
       这不是一键导入现成面板，也不是秒开；构建期间请等它建完
  └─ 第二步：面板先交付，首次只自动入库三源（ensureDefaultSources）
       本地 X热门Skill + awesome-muse-skills + awesome-claude-video-skills
       后台并行拉取、串行入库、先入完的先上架；其余八个默认源只列在源管理
       打开面板即可用，顶部显示入库进度和每源拉取中/入库中状态
       入库期间不重置搜索/滚动/想装标记；失败源标注，可在源管理同步重试
  └─ 完成：三源上架后撤掉入库进度；其余八源想用时在源管理手动点同步
```

之后再打开已建好的面板，不再重复首次构建和首次入库，直接显示已入库条目；只有日常同步/过期源刷新才在后台更新（从未手动同步过的默认源不会被每日刷新自动入库）。

- 缓存每源一份，默认 `~/.cache/muse-skill-market/`，24 小时内新鲜缓存直接用、不发请求；过期先展示旧数据再后台刷新。
- 某个源拉取失败时保留它的缓存旧数据并标明失败，不会把目录误报成空。

## 面板长什么样

装上后说一句「打开技能集市」：首次先构建面板（需要时间），建好先交付可用，首次只自动入库三源、其余八源在源管理手动同步，手机电脑都能看：

![技能集市面板截图（电脑端）](assets/screenshot.png)

<img src="assets/screenshot-mobile.png" width="360" alt="技能集市面板截图（移动端）">

> 截图为线上原版面板（已脱敏：不含姓名、账号、已装清单和个人备注；图中的汇总数字是截图时点的示例，每个用户装出来按自己的已装清单和同步时点显示）。

- 顶部概览：已安装、目录收录、未安装、想装、未装适配分布
- 每张卡：skill 名、星数、已装/未装、中文分类、适配标记、安全评级、中文简介
- 详情抽屉：干什么的、判定依据、星数/安全/许可、源链接、安装按钮、备注

> **图标说明**：目前 Muse 不支持自定义 Space 图标，安装后显示的图标由 Muse 自动生成，可能与仓库里的 `icon.webp` 不一致。`icon.webp` 先保留在仓库中，等 Muse 支持自定义图标后再启用。

## 默认源

| 源 | 收录方式 |
|---|---|
| X热门Skill（本地默认源） | 内嵌清单 80 条（references/x-hot-skills），不用联网，**首次自动入库** |
| [zhuyansen/awesome-claude-video-skills](https://github.com/zhuyansen/awesome-claude-video-skills) | README 中文版整表解析，带星数与安全评级，**首次自动入库** |
| [aicodedecode/awesome-muse-skills](https://github.com/aicodedecode/awesome-muse-skills) | 解析 `catalog.csv` 整表收录，**首次自动入库** |
| [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) | 解析 `skills_index.json` 整表收录，带风险评级，手动同步 |
| [ComposioHQ/awesome-claude-skills](https://github.com/ComposioHQ/awesome-claude-skills) | README 清单解析收录，手动同步 |
| [zhuyansen/agent-skills-hub](https://github.com/zhuyansen/agent-skills-hub) | 官方公开索引 ≥5 星约 6.18 万条（全量不授权转载，不抓取），手动同步 |
| [anthropics/skills](https://github.com/anthropics/skills) | Anthropic 官方技能，手动同步 |
| [hesreallyhim/awesome-claude-code](https://github.com/hesreallyhim/awesome-claude-code) | 精选目录，只收 Skills 节，手动同步 |
| [github/awesome-copilot](https://github.com/github/awesome-copilot) | GitHub 官方技能目录，手动同步 |
| [anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins) | Anthropic 办公技能，手动同步 |
| [VoltAgent/awesome-agent-skills](https://github.com/VoltAgent/awesome-agent-skills) | 官方团队分组精选，手动同步 |

添加新源：面板源管理里贴 GitHub 仓库链接。带 `catalog.csv` 或 `skills_index.json` 的清单仓库整表收录，普通清单解析 README，单个 skill 仓库收录自身。

## 十一源与大目录（服务端分页）

十一个默认源：本地 X热门Skill（80 条，清单 references/x-hot-skills.md / .json 内嵌进面板 server/src/x-hot-skills.ts，未逐个安装实测，装前审计）、awesome-claude-video-skills、awesome-muse-skills、agentic-awesome-skills、ComposioHQ/awesome-claude-skills、zhuyansen/agent-skills-hub 公开索引，外加五个质量源 anthropics/skills、github/awesome-copilot、anthropics/knowledge-work-plugins、hesreallyhim/awesome-claude-code（只收其 Skills 节）、VoltAgent/awesome-agent-skills。首次只自动入库本地 X热门Skill、awesome-muse-skills、awesome-claude-video-skills 三源，其余八源只列在源管理、手动同步才入库；跨源重复按名字/链接去重合并，详情显示多个来源。全部同步后目录七万量级，**查询全走服务端**：搜索/筛选/排序/分页在服务端 SQL 完成，前端只拉当前页（60 条）；分类/适配/页签计数服务端预聚合缓存；源数据、星数都缓存服务端，过期后台刷新；中文简介只译当前页（翻页再译下一页），译完缓存，不后台续译全库。源再大前端负载不变。

- **agent-skills-hub 只收官方公开索引（≥5 星，约 6.18 万条）**，含星数/分类/安全评级/中文搜索词；其全量目录（约 26.7 万）在站点数据库，NOTICE 声明不授权转载，本项目不抓取全量，源名标注「公开索引 · ≥5星」。
- **后台入库带进度**：首次只自动入库三源，后台并行拉取、串行入库、先入完先上架，面板先交付可用；顶部显示入库进度、失败数和正在处理的源（拉取中/入库中，已入/总数），源管理里每源也有状态（未入库的默认源标明待手动同步）。入库期间加源/移除/同步暂时禁用，避免写冲突；面板走只读快路径（缓存计数 + 实时数量），不被入库堵死，加载失败自动重试并提示可能正在入库。加源/同步同样分块入库带进度。
- **筛选计数跟着已选条件走**：分类/来源/适配抽屉里每个选项的条数，都按当前页签、搜索词和另外两个已选筛选重新统计，显示多少点进去就筛出多少；0 条的选项不显示，分类总数也只算过滤后还有条目的。顶部四页签（全部/已安装/未安装/想装）的数字同样按当前搜索/分类/来源/适配筛选统计，当前页签数字与下方筛出总数一致。计数预聚合缓存（count_cache），筛选抽屉打开即显示，不再现算。
- **切换有 loading**：切页签/筛选/搜索时列表先显示骨架屏卡片，加载完再换成新列表；点「显示更多」时已加载卡片保留、底部长骨架屏，不会让人以为点了没反应。

## 已安装星数与来源回填

本地盘点的已装 skill 也显示 GitHub 星数，按顺序解析：已记录的来源链接 → 目录同名条目 → GitHub 同名仓库搜索（只认唯一同名或星数碾压其他同名的，认不准不硬猜）。住在合集仓库子目录里的标「源仓库 ★」并写来历与查询时间；系统自带不显示星数。星数排序严格按卡片显示的星数从高到低排：源仓库星数也计入排序，子目录 skill 不再后置——卡片上显示多少星，就按多少星排，不会出现 ★0 排在源仓库 ★82.5k 前面、顺序与显示数字对不上的情况；没星数的排最后。

- **记忆来源回填**：GitHub 查不到来源时，从 Muse 记忆/安装记录里找有证据的来源批量回填（脚本 `--memory-sources mapping.json`，`{skill名: owner/repo}`），详情标「来源：记忆/安装记录」；只填空缺，不覆盖手填来源，重新盘点不冲掉；无证据的不填、不猜。
- **查不到可跳 GitHub 搜**：卡片显示「星数查不到 · 去搜 ↗」，详情有「去 GitHub 搜同名仓库 ↗」（按名字搜、星数高排前）；搜到真仓库把链接贴回详情「存来源」立刻显示星数，匹配错了也能改。

## 安全原则

- 全程只读盘点，不修改、不移动、不删除原有技能文件
- 不擅自安装：想装只是清单，安装前先审计代码/许可/费用，经你确认才装
- 适配标记是初筛不是实测，判定依据写在详情里，装前仍要审计
- 星数/许可/评级以源数据为准，没有就留空，绝不编造
- 不展示密码、Token、API Key，只标注是否需要 Key / 付费

## 安装

把本仓库克隆到 Muse 自定义技能目录：

```bash
git clone https://github.com/shangyifei/muse-skill-market ~/workspace/custom-skills/muse-skill-market
```

或用 skills CLI：

```bash
npx skills add shangyifei/muse-skill-market
```

## 使用

对 Muse 说：

- 「打开技能集市」——首次先由大模型复制源码构建面板（需要时间），建好先交付可用，首次只自动入库三源、其余八源手动同步
- 「看看有什么 skill 能装」——按适配标记和用途推荐
- 「把这个源加上：<GitHub 链接>」——添加新源整表收录
- 「刷新面板」——重新盘点 + 同步源，对比变化

也可以单独跑盘点脚本（零第三方依赖，只用 Python 标准库）：

```bash
python3 scripts/inventory.py              # 盘点脚本：先写已装+缓存，再五源并行补全 catalog（不是构建面板）
python3 scripts/inventory.py --fast       # 只盘点已装+缓存，零网络快速返回
python3 scripts/inventory.py --refresh    # 忽略缓存新鲜度，强制并行刷新五源
python3 scripts/inventory.py --no-fetch   # 只盘点已安装，不拉源
```

脚本 stdout 每行输出一个进度 JSON 事件（`initial` → `source_progress` 逐源百分比 → `source_done` 每源条数 → `complete`，含总进度 `progress_percent`），`catalog.json` 的 `summary.complete` 标明目录是否补全完毕。

## 目录结构

```
muse-skill-market/
├── SKILL.md                    # 技能说明书（触发词、工作流程、铁律）
├── README.md                   # 中文 README（本文件）
├── README.en.md                # 英文 README
├── LICENSE                     # MIT
├── icon.webp                   # 预留图标：橙色购物袋装星星与技能卡片（Muse 暂不支持自定义，先保留）
├── assets/
│   ├── screenshot.png          # 面板截图·电脑端（线上原版，已脱敏）
│   └── screenshot-mobile.png   # 面板截图·移动端（线上原版，已脱敏）
├── space/                      # 线上原版源码：安装时大模型逐字节复制并构建 Space（首次需要时间）
│   ├── client/                 # React 前端（App.tsx / theme.css）
│   ├── server/src/             # Space 服务端动作（23 个）+ 空种子 seed.ts
│   ├── drizzle/                # 数据库迁移 0001-0015
│   ├── CHECKSUMS.sha256        # 逐字节校验清单
│   └── README.md               # 导入说明
├── scripts/
│   └── inventory.py            # 盘点脚本：已装+缓存先行，五源并行补全 catalog，零依赖
└── references/
    ├── sources.json            # 盘点脚本默认五源（面板十一个默认源见上）
    ├── x-hot-skills.md         # X 热门 skill 本地清单（80 条，链接清单）
    ├── x-hot-skills.json       # 同上，结构化清单
    ├── category-zh.json        # 分类中文映射
    └── fit-rules.md            # 适配标记判定规则
```

## 反馈

用着有问题、想要新功能、发现某个源或条目不对，都欢迎到 [GitHub Issues](https://github.com/shangyifei/muse-skill-market/issues) 提一条（[直接新建](https://github.com/shangyifei/muse-skill-market/issues/new)）。提的时候带上截图和你点了什么，处理起来快很多。

## 隐私

本仓库不含任何个人数据：没有已安装清单、没有收藏备注、没有账号信息。你的想装和备注只存在你自己的 Muse 面板里。

## 许可

MIT。目录数据来自各源仓库，版权归原作者；本项目只做收录与标记，安装任何 skill 前请自行核对原仓库许可。
