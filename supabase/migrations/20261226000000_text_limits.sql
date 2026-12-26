-- Fix PR 4 (rows 11, 12): the app's text limits, enforced in the database so direct API writes can't bypass them.
-- Each constraint is added NOT VALID (new and changed rows are checked at once, existing rows are not scanned),
-- then validated only if every existing row already passes, so the migration can't fail on old data.
alter table public.profiles
  add constraint profiles_display_name_length
  check (display_name is null or char_length(btrim(display_name)) between 1 and 40) not valid;
alter table public.groups
  add constraint groups_name_length
  check (char_length(btrim(name)) between 1 and 60) not valid;
alter table public.events
  add constraint events_title_length
  check (char_length(btrim(title)) between 1 and 80) not valid;

do $$
begin
  if not exists (select 1 from public.profiles
                 where display_name is not null and char_length(btrim(display_name)) not between 1 and 40) then
    alter table public.profiles validate constraint profiles_display_name_length;
  end if;
  if not exists (select 1 from public.groups where char_length(btrim(name)) not between 1 and 60) then
    alter table public.groups validate constraint groups_name_length;
  end if;
  if not exists (select 1 from public.events where char_length(btrim(title)) not between 1 and 80) then
    alter table public.events validate constraint events_title_length;
  end if;
end $$;
