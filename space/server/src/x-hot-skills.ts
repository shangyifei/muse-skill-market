// Local default source: X热门Skill — skills hot on X that the
// GitHub list sources miss, curated 2026-12-30 from X hot/list
// posts (mirror sites + X originals re-checked via muse-xkit;
// full provenance in DATA-PLAN.md). Embedded in the panel
// instead of fetched: syncing this source re-stores this list.
// Not install-tested one by one; star counts are looked up on
// view like every standalone repo. Mirrors
// muse-skill-market/references/x-hot-skills.json — edit there
// first, then regenerate this file.

export const X_HOT_SOURCE = {
  url: "local://x-hot-skills",
  ownerRepo: "X热门Skill（本地）",
  name: "X热门Skill（本地默认源）",
} as const;

export type XHotItem = {
  repo: string;
  name: string;
  category: string;
  descriptionZh: string;
  signal: string;
  caution: string;
};

export const X_HOT_ITEMS: XHotItem[] = [
  {"repo": "Jonnyhlkw/muse-xkit", "name": "muse-xkit", "category": "X/信息获取", "descriptionZh": "免登录读X、搜帖、看评论", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "escape9th/x-post-reader", "name": "x-post-reader", "category": "X/信息获取", "descriptionZh": "读X帖文与评论", "signal": "X清单收录", "caution": ""},
  {"repo": "nyanshiba/muse-tan", "name": "muse-tan", "category": "X/信息获取", "descriptionZh": "读X串文长文", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "kazzzzzak/fxtwitter-post-reader", "name": "fxtwitter-post-reader", "category": "X/信息获取", "descriptionZh": "FxTwitter读帖", "signal": "X清单收录", "caution": ""},
  {"repo": "kgmkm/muse-grok-x-search", "name": "muse-grok-x-search", "category": "X/信息获取", "descriptionZh": "Grok搜X实时讨论", "signal": "多份X清单重复出现", "caution": "可能需Grok额度"},
  {"repo": "runesleo/x-reader", "name": "x-reader", "category": "X/信息获取", "descriptionZh": "X阅读", "signal": "X清单收录", "caution": ""},
  {"repo": "Panniantong/Agent-Reach", "name": "Agent Reach", "category": "X/信息获取", "descriptionZh": "多渠道全网信息获取", "signal": "多份X清单重复出现", "caution": "登录/cookie渠道需谨慎"},
  {"repo": "lwssfxhj/telegram-resource-search", "name": "telegram-resource-search", "category": "X/信息获取", "descriptionZh": "Telegram资源搜索", "signal": "X清单收录", "caution": ""},
  {"repo": "shuo4476-ship-it/muse-active-learning", "name": "muse-active-learning", "category": "学习/管理", "descriptionZh": "主动学习、自我进化", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "HUANG-J-J/muse-skill-scout", "name": "muse-skill-scout", "category": "学习/管理", "descriptionZh": "装前侦察/审计新skill", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "zhenbai123/muse-skill-manager", "name": "muse-skill-manager", "category": "学习/管理", "descriptionZh": "已装技能盘点与面板", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "rinke-zk/muse-doctor", "name": "muse-doctor", "category": "学习/管理", "descriptionZh": "Muse体检诊断", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "erick-hj010/muse-self-guide", "name": "muse-self-guide", "category": "学习/管理", "descriptionZh": "Muse零代码说明书", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "museaigen/awesome-muse-prompts", "name": "awesome-muse-prompts", "category": "学习/管理", "descriptionZh": "视觉/视频提示词库", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "Anil-matcha/awesome-muse-connectors", "name": "awesome-muse-connectors", "category": "学习/管理", "descriptionZh": "Muse连接器目录", "signal": "多份X清单重复出现", "caution": "目录类"},
  {"repo": "iamaanahmad/everything-muse", "name": "everything-muse", "category": "学习/管理", "descriptionZh": "Muse资源合集", "signal": "X清单收录", "caution": "目录类"},
  {"repo": "muse-skill-collection/muse-skills-collection", "name": "muse-skills-collection", "category": "学习/管理", "descriptionZh": "公开技能打包集合", "signal": "X清单收录", "caution": "目录类"},
  {"repo": "masonmosen/muse-video-prompt-skill", "name": "muse-video-prompt-skill", "category": "视频/短剧", "descriptionZh": "Muse视频提示词工作流", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "LuoJiangYong/muse-video-skill", "name": "muse-video-skill", "category": "视频/短剧", "descriptionZh": "视频前期策划/分镜", "signal": "X清单收录", "caution": ""},
  {"repo": "sonlovinbot-team/Muse-animated-short-film", "name": "Muse-animated-short-film", "category": "视频/短剧", "descriptionZh": "动画短片全流程", "signal": "X清单收录", "caution": ""},
  {"repo": "CryptoYuyyy02/stickman-video-director", "name": "stickman-video-director", "category": "视频/短剧", "descriptionZh": "火柴人短片导演", "signal": "X清单收录", "caution": "注意同名通用版仓库"},
  {"repo": "imagineVid/Awesome-muse-video-prompts-and-skills", "name": "Awesome-muse-video-prompts-and-skills", "category": "视频/短剧", "descriptionZh": "视频提示词与成片案例", "signal": "X清单收录", "caution": ""},
  {"repo": "Jasper1277/muse-video-replica", "name": "muse-video-replica", "category": "视频/短剧", "descriptionZh": "参考视频复刻", "signal": "X清单收录", "caution": ""},
  {"repo": "zhenbai123/GPT-code-video-skills", "name": "GPT-code-video-skills", "category": "视频/短剧", "descriptionZh": "代码视频技能包", "signal": "X清单收录", "caution": ""},
  {"repo": "eternityspring/shuohao-skills", "name": "shuohao-skills", "category": "视频/短剧", "descriptionZh": "短剧拆角色/大纲/分镜", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "zenstory-ai/drama-skills", "name": "drama-skills", "category": "视频/短剧", "descriptionZh": "短剧漫剧全流程", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "lixiaoxiao9888-create/manju-laoli-skill", "name": "manju-laoli-skill", "category": "视频/短剧", "descriptionZh": "漫剧导演/质检", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "A-cat-with-carrots/OnlyShot", "name": "OnlyShot", "category": "视频/短剧", "descriptionZh": "一句话创意到剧本分镜", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "lixiaoxiao9888-create/short-drama-factory", "name": "short-drama-factory", "category": "视频/短剧", "descriptionZh": "网文改短剧", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "suihe1/short-drama-production", "name": "short-drama-production", "category": "视频/短剧", "descriptionZh": "短剧生产统筹", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "liyue-aigc/seedance-2-5-video-director", "name": "seedance-2-5-video-director", "category": "视频/短剧", "descriptionZh": "Seedance视频提示词", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "DU8866-nice/awesome-ai-drama", "name": "awesome-ai-drama", "category": "视频/短剧", "descriptionZh": "AI短剧提示词案例库", "signal": "X短剧清单收录", "caution": ""},
  {"repo": "suoha888/muse-swap", "name": "muse-swap", "category": "视频/短剧", "descriptionZh": "换人物视频", "signal": "X帖收录", "caution": ""},
  {"repo": "Frio99/muse-ugc-skills", "name": "muse-ugc-skills", "category": "视频/短剧", "descriptionZh": "UGC带货视频", "signal": "X热帖收录", "caution": ""},
  {"repo": "tomatoparkdao/omniailab-ai-director", "name": "omniailab-ai-director", "category": "视频/短剧", "descriptionZh": "AI影视导演", "signal": "X热帖收录", "caution": ""},
  {"repo": "artemnovitckii/claude-animation-skills", "name": "claude-animation-skills", "category": "视频/短剧", "descriptionZh": "竖屏动画短片技能包", "signal": "X热帖收录", "caution": ""},
  {"repo": "towardsyoung/muse-digital-human", "name": "muse-digital-human", "category": "视频/短剧", "descriptionZh": "数字人口播视频", "signal": "X帖收录", "caution": ""},
  {"repo": "nextlevelbuilder/ui-ux-pro-max-skill", "name": "ui-ux-pro-max-skill", "category": "设计", "descriptionZh": "UI/UX设计智库", "signal": "X设计清单收录", "caution": ""},
  {"repo": "VoltAgent/awesome-design-md", "name": "awesome-design-md", "category": "设计", "descriptionZh": "大厂设计规范库", "signal": "X设计清单收录", "caution": ""},
  {"repo": "Leonxlnx/taste-skill", "name": "taste-skill", "category": "设计", "descriptionZh": "去模板味/版式审美", "signal": "X设计清单收录", "caution": ""},
  {"repo": "pbakaus/impeccable", "name": "impeccable", "category": "设计", "descriptionZh": "设计细节打磨", "signal": "X设计清单收录", "caution": ""},
  {"repo": "Nutlope/hallmark", "name": "hallmark", "category": "设计", "descriptionZh": "去AI塑料感", "signal": "X设计清单收录", "caution": ""},
  {"repo": "Jonnyhlkw/unslop", "name": "unslop", "category": "设计", "descriptionZh": "去AI味文案界面", "signal": "X设计清单收录", "caution": ""},
  {"repo": "LeoStehlik/no-slop-ui", "name": "no-slop-ui", "category": "设计", "descriptionZh": "后台UI整理", "signal": "X设计清单收录", "caution": ""},
  {"repo": "prathameshagrawal/design-anti-slop", "name": "design-anti-slop", "category": "设计", "descriptionZh": "结构去AI味审查", "signal": "X设计清单收录", "caution": ""},
  {"repo": "ibelick/skills", "name": "ibelick/skills", "category": "设计", "descriptionZh": "提取参考站审美等技能", "signal": "X设计清单收录", "caution": ""},
  {"repo": "anthropics/skills", "name": "anthropics/skills", "category": "设计", "descriptionZh": "Anthropic官方技能（含frontend-design）", "signal": "X设计清单收录", "caution": "官方源"},
  {"repo": "Jaksenc/icon-design", "name": "icon-design", "category": "设计", "descriptionZh": "图标设计", "signal": "X设计清单收录", "caution": ""},
  {"repo": "uizze/uizze", "name": "uizze", "category": "设计", "descriptionZh": "网页/iOS界面审美", "signal": "X设计清单收录", "caution": ""},
  {"repo": "obra/superpowers", "name": "superpowers", "category": "通用/开发", "descriptionZh": "规划/设计/拆步骤方法论", "signal": "X清单收录", "caution": ""},
  {"repo": "inuro/muse-chat-relay", "name": "muse-chat-relay", "category": "通用/开发", "descriptionZh": "长对话交接", "signal": "X清单收录", "caution": ""},
  {"repo": "x-half/voice-clone-tts", "name": "voice-clone-tts", "category": "通用/开发", "descriptionZh": "声音克隆TTS", "signal": "X清单收录", "caution": "只用本人/授权声音"},
  {"repo": "realyoking/Better-Muse-Video-Generate-Skill", "name": "Better-Muse-Video-Generate-Skill", "category": "视频/短剧", "descriptionZh": "分镜审批后逐段生成", "signal": "X清单收录", "caution": ""},
  {"repo": "alan8983/muse-mcp-bridge", "name": "muse-mcp-bridge", "category": "通用/开发", "descriptionZh": "MCP任务桥", "signal": "X清单收录", "caution": "需自部署/token"},
  {"repo": "alchaincyf/nuwa-skill", "name": "nuwa-skill", "category": "通用/开发", "descriptionZh": "蒸馏思维方式成技能", "signal": "X清单收录", "caution": ""},
  {"repo": "mvanhorn/last30days-skill", "name": "last30days-skill", "category": "通用/开发", "descriptionZh": "近30天社群讨论调研", "signal": "X清单收录", "caution": ""},
  {"repo": "ScrapeCreators/social-media-research-skills", "name": "social-media-research-skills", "category": "通用/开发", "descriptionZh": "社媒调研技能包", "signal": "X清单收录", "caution": ""},
  {"repo": "D4Vinci/Scrapling", "name": "Scrapling", "category": "通用/开发", "descriptionZh": "网页抓取转Markdown", "signal": "X清单收录", "caution": "工具类非纯skill"},
  {"repo": "jub0t/Concat", "name": "Concat", "category": "视频/短剧", "descriptionZh": "自动剪辑", "signal": "X清单收录", "caution": "工具类"},
  {"repo": "openai/skills", "name": "openai/skills", "category": "通用/开发", "descriptionZh": "OpenAI官方精选技能", "signal": "X清单收录", "caution": "官方源"},
  {"repo": "Aenvo/MuseLink", "name": "MuseLink", "category": "连接/高权限", "descriptionZh": "远程派活本机编码工具", "signal": "多份X清单重复出现", "caution": "高权限，装前审计"},
  {"repo": "andrew-babo/muse4ai", "name": "muse4ai", "category": "连接/高权限", "descriptionZh": "Windows桥接调用Muse", "signal": "多份X清单重复出现", "caution": "高权限/条款风险"},
  {"repo": "beyondworks/aigit", "name": "aigit", "category": "连接/高权限", "descriptionZh": "AI Git工具", "signal": "X清单收录", "caution": ""},
  {"repo": "notef-neighbor/musedive-android", "name": "musedive-android", "category": "连接/高权限", "descriptionZh": "Android端扩展", "signal": "X清单收录", "caution": "高权限"},
  {"repo": "trrrrrryg/muse-computeruse", "name": "muse-computeruse", "category": "连接/高权限", "descriptionZh": "电脑操作扩展", "signal": "X清单收录", "caution": "高权限"},
  {"repo": "samirlindskog538-web/muse-wechat-ilink-skill", "name": "muse-wechat-ilink-skill", "category": "连接/高权限", "descriptionZh": "微信iLink技能", "signal": "X清单收录", "caution": "账号风险"},
  {"repo": "lonely-dance-lab/muse-real-person-skill", "name": "muse-real-person-skill", "category": "视频/短剧", "descriptionZh": "真人感人物视频配方", "signal": "X原帖627赞115k浏览(2026-12-26)", "caution": ""},
  {"repo": "reblox01/LearnMuse", "name": "LearnMuse", "category": "学习/管理", "descriptionZh": "每日复盘/记忆/自我改进11个Skill", "signal": "X清单收录", "caution": ""},
  {"repo": "obra/muse-skills", "name": "obra/muse-skills", "category": "学习/管理", "descriptionZh": "Muse自带技能目录每日备份对照", "signal": "X清单收录", "caution": "非官方"},
  {"repo": "larashero3-dotcom/lieflat-less-ai-tone", "name": "lieflat-less-ai-tone", "category": "通用/开发", "descriptionZh": "520万字语料去AI味", "signal": "多份X清单重复出现", "caution": "商业许可待核"},
  {"repo": "vercel-labs/skills", "name": "find-skills", "category": "学习/管理", "descriptionZh": "缺能力自己搜Skill(skills.sh)", "signal": "多份X清单重复出现", "caution": ""},
  {"repo": "remotion-dev/remotion", "name": "remotion", "category": "视频/短剧", "descriptionZh": "React代码做视频", "signal": "多份X清单重复出现", "caution": "工具类"},
  {"repo": "coreyhaines31/marketingskills", "name": "marketingskills", "category": "通用/开发", "descriptionZh": "营销文案/SEO/CRO/邮件/社媒", "signal": "X 25个Skill清单收录", "caution": ""},
  {"repo": "AdityaRaj2434/awesome-muse-ai-skills", "name": "awesome-muse-ai-skills", "category": "学习/管理", "descriptionZh": "58个技能合集带安装教程", "signal": "X清单收录", "caution": "目录类"},
  {"repo": "MuseAiBot/Top-MuseAi-Projects", "name": "Top-MuseAi-Projects", "category": "学习/管理", "descriptionZh": "237个Muse仓库可搜索目录", "signal": "X清单收录", "caution": "目录类"},
  {"repo": "lcx040210-create/muse-skills-catalog", "name": "muse-skills-catalog", "category": "学习/管理", "descriptionZh": "908个Muse技能中文注释目录", "signal": "X原帖收录(2026-12-29)", "caution": "目录类,新仓"},
  {"repo": "bungrahman/muse-video-skills", "name": "muse-video-skills", "category": "视频/短剧", "descriptionZh": "11个竖屏视频技能", "signal": "X清单收录", "caution": ""},
  {"repo": "Pluviobyte/saas-growth-agents", "name": "saas-growth-agents", "category": "通用/开发", "descriptionZh": "独立站增长/竞品/外链", "signal": "X清单收录", "caution": ""},
  {"repo": "WenyuChiou/academic-writing-skills", "name": "academic-writing-skills", "category": "通用/开发", "descriptionZh": "论文写作/引用核对防编造", "signal": "X清单收录", "caution": ""},
  {"repo": "Chisiki1/muse-agent-operations-kit", "name": "muse-agent-operations-kit", "category": "学习/管理", "descriptionZh": "复杂任务防跑偏/进度/验证", "signal": "X清单收录", "caution": "含脚本,装前审计"},
  {"repo": "tradermonty/claude-trading-skills", "name": "claude-trading-skills", "category": "通用/开发", "descriptionZh": "70+金融行情/选股/策略技能", "signal": "X清单收录", "caution": "只分析不下单"},
  {"repo": "oaze-aigc/wechat-official-account-ops-skill", "name": "wechat-official-account-ops-skill", "category": "通用/开发", "descriptionZh": "公众号热点选题写稿排版草稿", "signal": "X原帖40赞(2026-12-25)", "caution": "账号登录/发布,高权限"},
];
