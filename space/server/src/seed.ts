// Installed-skills seed. The published package ships EMPTY on purpose:
// at install time the builder runs scripts/inventory.py against the
// installing user's own skills and writes the result here in this exact
// shape before first build. Never ship another user's inventory.
export const SEED_INVENTORY = {
  generated_at: "",
  skills: [] as Array<{
    name: string; folder: string; source_type: string; category?: string;
    intro?: string; intro_zh?: string; source_url?: string; health?: string;
    health_reasons?: string[]; skill_md_bytes?: number; has_scripts?: boolean;
    has_references?: boolean; has_templates?: boolean;
    mentions_key_or_payment?: boolean; call_example?: string;
  }>,
  overlap_candidates: [] as unknown[],
  extras: { git_projects: [] as string[], cron_jobs: [] as string[], global_rule_files: [] as string[] },
};
