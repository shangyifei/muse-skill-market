# Muse Skill Market （技能集市）

[中文](README.md) | [English](README.en.md)

Installed a hundred Skills in Muse and want to see what else is out there? This skill puts your **installed** and **not-yet-installed** skills on a single panel: what you have, what you don't, what fits Muse, and what you want to install next — all at a glance.

**Ships with the original production source; on install, the model copies it byte for byte and builds it**: `space/` is the original source of the live Skill Market panel (React client + 23 Space server actions + database migrations), with a checksum manifest. Installing is not a one-click import of a ready-made panel: on first use, Muse (the model) reads the `space/` source, copies it byte for byte (except for three whitelisted items — see SKILL.md), and builds it into a Space through the Muse platform. **This takes time — usually a few minutes, depending on the actual build — it is not instant.** The upside is that every user gets exactly the same panel as the original; the only differences are each user's own installed list and catalog numbers.

**The panel is delivered first; only three sources auto-ingest on first entry**: once the Space is built it is delivered and usable right away. Of the eleven default sources, only three auto-ingest the first time — the local X热门Skill list (80 entries, embedded, no network needed), awesome-muse-skills, and awesome-claude-video-skills — **fetching in parallel, storing one at a time, and going live as each finishes** (`ensureDefaultSources`, triggered by the system after build delivery, or automatically once on panel open if it has not started yet), with ingestion progress plus per-source fetching/storing state at the top. The other eight default sources are only listed in source management and ingest when you tap Sync there (after a manual sync, the daily refresh includes them). First entry is much faster this way — no waiting for all ~70,000 entries. Failed sources are labeled and can be retried with Sync in source management; a default source you removed is never re-added automatically — use the "Restore default sources" button in source management. Source buttons show their state clearly: orange "Sync to ingest" before ingestion, "Syncing…" while running with other sources' sync/remove locked ("Wait for sync"), and "Sync" again after ingestion to re-fetch updates; on mobile the sync progress is a full-width progress card.

## What it does

- 📦 **Installed inventory**: read-only scan of system and custom skill directories, parsing every SKILL.md, with installed and not-installed kept separate
- 🌐 **Eleven-source catalog**: eleven default sources (the local X热门Skill list, 80 entries, plus ten public catalog sources: the original five plus five quality sources — anthropics/skills, github/awesome-copilot, anthropics/knowledge-work-plugins, hesreallyhim/awesome-claude-code, VoltAgent/awesome-agent-skills; cross-source duplicates merged by name/link; including the Composio list and the agent-skills-hub public index), ~70,000 entries once all are synced, server-side pagination so it stays fast; only three sources auto-ingest on first entry, the other eight sync manually in source management; paste a GitHub link to add a new source
- 🚦 **Muse fit badges**: Good fit (green) / Caution (yellow) / Not a fit (red) / Pending （待确认， for a standalone repo whose SKILL.md has not been checked yet — not pre-judged as Caution), screened by whether it has documentation, whether it can run in the cloud, whether its license allows commercial use, and its safety rating — open a card to see the reasoning; a standalone repo not yet confirmed to ship a SKILL.md starts as Pending, and expanding its detail checks the repo live (root / common locations): found with no other blocker becomes Good fit, not found becomes Caution, and the result is cached (re-checked after 30 days)
- 🔎 **Search and filters**: search by name/purpose/category with suggestions; filter by category/source/fit/stars; four tabs — All / Installed / Not installed / Want to install; categories and badges are in Chinese
- ⭐ **Want-to-install list**: mark not-installed skills as "want", add notes, and copy an install request to send to Muse in one click; for installed skills, copy a usage example
- 🔄 **Stays up to date**: re-inventory + source sync without wiping your want list or notes; incremental updates stay smooth
- ⚡ **Background progressive ingestion**: the panel is delivered and usable first; only three sources auto-ingest on first entry (local X热门Skill, awesome-muse-skills, awesome-claude-video-skills), fetching in parallel, storing serially, and going live as each finishes, with progress at the top; the other eight sync manually — no waiting for all ~70,000 entries

## Install, build, and ingestion (how it actually works)

```
First use: "打开技能集市" (Open the Skill Market)
  └─ Step 1: Build the panel (takes time, usually a few minutes)
       The model reads the original source in space/ → copies it byte for byte
       (except the three whitelisted items) → builds a Space through the
       Muse platform → only then can the panel be opened.
       This is not a one-click import of a ready-made panel, and not instant;
       please wait for the build to finish.
  └─ Step 2: Panel delivered first; only three sources auto-ingest
       in the background (ensureDefaultSources): the local X热门Skill
       list, awesome-muse-skills, and awesome-claude-video-skills.
       They fetch in parallel, store one at a time, and go live as
       each finishes. The other eight default sources are only listed
       in source management and ingest on manual Sync.
       The panel is usable immediately, with ingestion progress plus
       per-source fetching/storing state at the top; search, scroll
       position, and want marks are not reset. Failed sources are
       labeled and can be retried with Sync in source management.
  └─ Done: once the three auto sources are live the ingestion
       progress clears; sync the other eight manually when wanted
```

Opening the already-built panel afterwards does not repeat the first build or first ingestion; it directly shows the ingested entries. Only routine syncs / stale-source refreshes update in the background (a default source never manually synced is not auto-ingested by the daily refresh).

- One cache per source, by default in `~/.cache/muse-skill-market/`; a cache fresher than 24 hours is used directly with no requests; when stale, old data is shown first and refreshed in the background.
- If a source fails to fetch, its cached old data is kept and the failure is labeled — the catalog is never misreported as empty.

## What the panel looks like

Once installed, say "打开技能集市" (Open the Skill Market): the first time, the panel is built (this takes time), delivered usable first, and only three sources auto-ingest while the other eight sync manually in source management, on both phone and desktop:

![Skill Market panel screenshot (desktop)](assets/screenshot.png)

<img src="assets/screenshot-mobile.png" width="360" alt="Skill Market panel screenshot (mobile)">

> Screenshots are of the original live panel (sanitized: no names, accounts, installed lists, or personal notes; the summary numbers in the images are examples from when the screenshots were taken — each user's panel shows numbers based on their own installed list and sync time).

- Top overview: installed, catalog entries, not installed, want to install, and the fit distribution of not-installed skills
- Each card: skill name, stars, installed/not installed, Chinese category, fit badge, safety rating, Chinese description
- Detail drawer: what it does, the fit reasoning, stars/safety/license, source link, install button, notes

> **Icon note**: Muse does not currently support custom Space icons, so the icon shown after installation is auto-generated by Muse and may differ from `icon.webp` in this repository. `icon.webp` is kept in the repository for now and will be enabled once Muse supports custom icons.

## Default sources

| Source | How it is ingested |
|---|---|
| X热门Skill (local default source) | Embedded list of 80 entries (references/x-hot-skills), no network needed, **auto-ingests on first entry** |
| [zhuyansen/awesome-claude-video-skills](https://github.com/zhuyansen/awesome-claude-video-skills) | Full-table parse of the Chinese README, with stars and safety ratings, **auto-ingests on first entry** |
| [aicodedecode/awesome-muse-skills](https://github.com/aicodedecode/awesome-muse-skills) | Full-table ingestion by parsing `catalog.csv`, **auto-ingests on first entry** |
| [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) | Full-table ingestion by parsing `skills_index.json`, with risk ratings, manual Sync |
| [ComposioHQ/awesome-claude-skills](https://github.com/ComposioHQ/awesome-claude-skills) | Parsed from the README list, manual Sync |
| [zhuyansen/agent-skills-hub](https://github.com/zhuyansen/agent-skills-hub) | Official public index, ≥5 stars, ~61,800 entries (the full catalog is not licensed for redistribution and is not scraped), manual Sync |
| [anthropics/skills](https://github.com/anthropics/skills) | Anthropic official skills, manual Sync |
| [hesreallyhim/awesome-claude-code](https://github.com/hesreallyhim/awesome-claude-code) | Curated directory, Skills section only, manual Sync |
| [github/awesome-copilot](https://github.com/github/awesome-copilot) | GitHub official skill catalog, manual Sync |
| [anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins) | Anthropic knowledge-work skills, manual Sync |
| [VoltAgent/awesome-agent-skills](https://github.com/VoltAgent/awesome-agent-skills) | Curated by publishing team, manual Sync |

Adding a new source: paste a GitHub repository link in the panel's source manager. List repositories with `catalog.csv` or `skills_index.json` are ingested as a full table, ordinary list repositories are parsed from their README, and a single-skill repository contributes itself.

## Eleven sources and the large catalog (server-side pagination)

The eleven default sources: the local X热门Skill list (80 entries; references/x-hot-skills.md / .json embedded into the panel as server/src/x-hot-skills.ts, not individually install-tested; audit before installing), awesome-claude-video-skills, awesome-muse-skills, agentic-awesome-skills, ComposioHQ/awesome-claude-skills, and the zhuyansen/agent-skills-hub public index, plus five quality sources — anthropics/skills, github/awesome-copilot, anthropics/knowledge-work-plugins, hesreallyhim/awesome-claude-code (Skills section only), and VoltAgent/awesome-agent-skills. Only the local X热门Skill list, awesome-muse-skills, and awesome-claude-video-skills auto-ingest on first entry; the other eight are only listed in source management and ingest on manual Sync. Cross-source duplicates are merged by name/link and details show multiple sources. With a catalog at the ~70k scale once all are synced, **all queries run on the server**: search/filter/sort/pagination happen in server-side SQL and the frontend only fetches the current page (60 entries); category/fit/tab counts are pre-aggregated and cached on the server; source data and star counts are cached server-side and refreshed in the background when stale; Chinese descriptions are translated for the current page only (the next page is translated when you page to it) and then cached — no background whole-catalog translation. However large the sources grow, the frontend load stays the same.

- **agent-skills-hub only includes the official public index (≥5 stars, ~61,800 entries)**, with stars/category/safety ratings/Chinese search terms; its full catalog (~267,000 entries) lives in the site's database, and its NOTICE states it is not licensed for redistribution, so this project does not scrape the full catalog. The source is labeled "公开索引 · ≥5星" (public index · ≥5 stars).
- **Background ingestion shows progress**: on first entry, only the three auto sources fetch in parallel, store serially, and go live as each finishes while the panel is already usable; the top shows ingestion progress, failures, and the sources currently being processed (fetching/storing, ingested/total), and source management shows each source's state (not-yet-ingested default sources are marked as awaiting manual Sync). Adding/removing/syncing sources is disabled during this bootstrap to avoid write conflicts; the panel uses a read-only fast path (cached counts + live totals) so it is not blocked, and load failures retry automatically with a hint that ingestion may be in progress. Adding/syncing a source is likewise chunked with progress.
- **Filter counts follow your current selections**: every option count in the category/source/fit drawers is recomputed against the current tab, search term, and the other two selected filters — the number shown is exactly what you get when you tap it; options with 0 entries are hidden, and the category total only counts categories that still have entries after filtering. The four tab counts (All / Installed / Not installed / Want to install) likewise follow the current search/category/source/fit filters, and the current tab's number matches the filtered total below. Counts are pre-aggregated and cached (count_cache), so filter drawers open instantly instead of recomputing.
- **Switching shows a loading state**: switching tabs/filters/search first shows skeleton cards, then swaps in the new list; "Show more" keeps the loaded cards and grows skeleton cards at the bottom, so a tap never looks ignored.

## Installed-skill stars and source backfill

Locally inventoried installed skills also show GitHub stars, resolved in order: recorded source link → same-named catalog entry → GitHub search for a same-named repository (only accepted if it is the unique same-named repo or its stars overwhelmingly beat other same-named ones; if it can't be identified confidently, it does not guess). Skills living in a subdirectory of a collection repository are labeled "源仓库 ★" (source-repo ★) with provenance and query time; system built-ins show no stars. Star sorting is strictly by the star count shown on the card, descending: source-repo stars count toward the ranking and subdirectory skills are no longer pushed behind standalone repositories — whatever number the card shows is the number it sorts by, so a ★0 entry never ranks ahead of a source-repo ★82.5k entry with the order contradicting the displayed numbers; entries with no stars go last.

- **Memory source backfill**: when GitHub can't identify a source, evidenced sources are backfilled in bulk from Muse memory/install records (script flag `--memory-sources mapping.json`, `{skill name: owner/repo}`), labeled in the details as "来源：记忆/安装记录" (source: memory/install record); it only fills gaps, never overwrites manually entered sources, and re-inventory does not wipe it; without evidence, nothing is filled and nothing is guessed.
- **Can't find it? Jump to GitHub search**: cards show "星数查不到 · 去搜 ↗" (stars not found · search ↗) and details have "去 GitHub 搜同名仓库 ↗" (search GitHub for a same-named repository, sorted by stars descending); paste the real repository link back into "存来源" (save source) in the details and stars appear immediately; wrong matches can be corrected.

## Safety principles

- Read-only inventory throughout: existing skill files are never modified, moved, or deleted
- No unsolicited installs: "want" is just a list; before installing, code/license/cost are audited first and installation happens only after your confirmation
- Fit badges are a preliminary screen, not hands-on testing; the reasoning is in the details, and you should still audit before installing
- Stars/license/ratings come from source data; when absent they are left blank, never fabricated
- Passwords, tokens, and API keys are never displayed — only whether a key / payment is required

## Installation

Clone this repository into Muse's custom skills directory:

```bash
git clone https://github.com/shangyifei/muse-skill-market ~/workspace/custom-skills/muse-skill-market
```

Or use the skills CLI:

```bash
npx skills add shangyifei/muse-skill-market
```

## Usage

Say to Muse:

- "打开技能集市" (Open the Skill Market) — the first time, the model copies the source and builds the panel (takes time), delivers it usable first, and only three sources auto-ingest while the other eight sync manually
- "看看有什么 skill 能装" (See what skills I can install) — recommendations by fit badge and purpose
- "把这个源加上：<GitHub 链接>" (Add this source: <GitHub link>) — add a new source with full-table ingestion
- "刷新面板" (Refresh the panel) — re-inventory + sync sources and compare what changed

You can also run the inventory script on its own (zero third-party dependencies, Python standard library only):

```bash
python3 scripts/inventory.py              # inventory script: writes installed + cache first, then completes the catalog from five sources in parallel (this does not build the panel)
python3 scripts/inventory.py --fast       # installed + cache only, returns fast with zero network
python3 scripts/inventory.py --refresh    # ignore cache freshness, force-refresh all five sources in parallel
python3 scripts/inventory.py --no-fetch   # inventory installed skills only, fetch no sources
```

The script prints one progress JSON event per line on stdout (`initial` → `source_progress` per-source percentages → `source_done` per-source counts → `complete`, including overall `progress_percent`), and `summary.complete` in `catalog.json` indicates whether the catalog finished loading.

## Repository layout

```
muse-skill-market/
├── SKILL.md                    # Skill instructions (trigger phrases, workflow, hard rules)
├── README.md                   # Chinese README
├── README.en.md                # English README (this file)
├── LICENSE                     # MIT
├── icon.webp                   # Reserved icon: orange shopping bag with stars and skill cards (Muse does not support custom icons yet; kept for later)
├── assets/
│   ├── screenshot.png          # Panel screenshot, desktop (original live panel, sanitized)
│   └── screenshot-mobile.png   # Panel screenshot, mobile (original live panel, sanitized)
├── space/                      # Original production source: on install the model copies it byte for byte and builds the Space (first build takes time)
│   ├── client/                 # React frontend (App.tsx / theme.css)
│   ├── server/src/             # Space server actions (23) + empty seed seed.ts
│   ├── drizzle/                # Database migrations 0001-0015
│   ├── CHECKSUMS.sha256        # Byte-for-byte checksum manifest
│   └── README.md               # Import notes
├── scripts/
│   └── inventory.py            # Inventory script: installed + cache first, five sources complete the catalog in parallel, zero dependencies
└── references/
    ├── sources.json            # Five default sources for the inventory script (panel has eleven default sources, see above)
    ├── x-hot-skills.md         # Local list of X-popular skills (80 entries, link list)
    ├── x-hot-skills.json       # Same list, structured
    ├── category-zh.json        # Chinese category mapping
    └── fit-rules.md            # Fit-badge decision rules
```

## Feedback

Found a bug, want a feature, or spotted a wrong source/entry? Please open an issue on [GitHub Issues](https://github.com/shangyifei/muse-skill-market/issues) ([new issue](https://github.com/shangyifei/muse-skill-market/issues/new)). A screenshot plus what you clicked makes it much faster to fix.

## Privacy

This repository contains no personal data: no installed list, no want-list notes, no account information. Your want list and notes live only in your own Muse panel.

## License

MIT. Catalog data comes from the respective source repositories and remains © its original authors; this project only indexes and labels it. Please check the original repository's license yourself before installing any skill.
