-- The live SKILL.md probe now also checks the Claude plugin layout
-- (plugin/skills/<repo>/SKILL.md, plugins/<repo>/skills/<repo>/SKILL.md).
-- Rows previously checked "missing" were only probed at the old four
-- locations, so that verdict is no longer trustworthy (e.g.
-- lemomo-ai/lemo-opuscar carries plugin/skills/lemo-opuscar/SKILL.md).
-- Clear the missing-check stamp so the next detail open rechecks with
-- the expanded probe; ensureFitPending (fit_pending_v3) refits these
-- rows back to 待确认 meanwhile. Found rows keep their stamp.
UPDATE catalog_entries SET skill_md_checked_at = NULL WHERE skill_md_checked_at IS NOT NULL AND skill_md_path = '';
