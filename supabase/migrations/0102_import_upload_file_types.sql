-- Capability: Platform (data import) — STAB-14.
-- Settings → Import data uploads to the ai-uploads bucket, whose allowed types
-- (0021) had no Excel or CSV, so every upload was refused with a 400.
update storage.buckets
set allowed_mime_types = (
  select array_agg(distinct m)
  from unnest(allowed_mime_types || array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'application/vnd.ms-excel'
  ]) as m
)
where id = 'ai-uploads' and allowed_mime_types is not null;
