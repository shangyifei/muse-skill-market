# space/ —— 线上原版源码

这是线上技能集市面板的原版源码，不是仿版。安装 = 把本目录逐字节复制成 Muse 空间（Space）后构建，禁止按规格重新生成、禁止改样式文案动作。

只许三处不同（白名单）：`server/src/seed.ts` 换成安装者本人的已装盘点（仓库里是空种子）、`server/src/actions.ts` 的 `MEMORY_SOURCES` 只从安装者本人记录回填（仓库里为空）、`space.json` 的 slug 与 `package.json` 的 name 可按新空间调整。图标固定用 `icon.webp`（橙色购物袋装星星与技能卡片）。

校验：`sha256sum -c CHECKSUMS.sha256`（白名单文件除外，逐项声明）。服务端动作共 23 个（含 checkSkillMd：展开详情时现查独立仓库是否带 SKILL.md，查到改判适配并缓存，现查位置含 `plugin/skills/<repo>/SKILL.md` 等插件布局，迁移 0014 清掉旧位置的「没找到」判定待复查；含 ensureDefaultSources：面板先交付，十一个默认源里首次只自动入库三源——本地 X热门Skill、awesome-muse-skills、awesome-claude-video-skills——后台并行拉取、串行入库、先入完先上架，其余八源只列在源管理、手动同步才入库；queryItems 一并返回按当前筛选统计的四页签数字 tabCounts，切换列表有骨架屏 loading；筛选抽屉与页签计数走预聚合缓存——分面计数立方体 + `count_cache` 表持久化每种筛选组合的结果（迁移 0015），同步/盘点后预热常用组合，抽屉打开即显示、不再现算七万行），少一个即不合格。验收清单见仓库根目录 SKILL.md 末尾。
