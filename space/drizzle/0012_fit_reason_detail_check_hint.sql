UPDATE catalog_entries
SET fit_reasons = replace(fit_reasons, '可能是整套系统"', '可能是整套系统（展开详情会现查仓库）"')
WHERE skill_md_checked_at IS NULL
  AND fit_reasons LIKE '%可能是整套系统"%';
