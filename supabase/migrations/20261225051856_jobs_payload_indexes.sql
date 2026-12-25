-- Indexes for the jobs lookups that filter on type plus a payload key
-- (zip state/prune checks and per-photo job lookups).
create index jobs_build_zip_event_idx on public.jobs ((payload->>'event_id')) where type = 'build_zip';
create index jobs_process_photo_photo_idx on public.jobs ((payload->>'photo_id')) where type = 'process_photo';
