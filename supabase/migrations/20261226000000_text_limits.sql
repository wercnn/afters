-- Fix PR 4 (rows 11, 12): the app's text limits, enforced in the database so direct API writes can't bypass them.
-- Each constraint is added NOT VALID (new and changed rows are checked at once, existing rows are not scanned),
-- then validated only if every existing row already passes, so the migration can't fail on old data (a skipped
-- validation is reported with a NOTICE). Text must also contain a visible character: btrim() only strips spaces, so
-- the regex refuses text made only of tabs, newlines or invisible spaces (non-breaking, en/em and other
-- typographic spaces, zero-width characters, ideographic space, byte-order mark).
alter table public.profiles
  add constraint profiles_display_name_length
  check (display_name is null or (char_length(btrim(display_name)) between 1 and 40
                                  and display_name ~ '[^[:space:]\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]')) not valid;
alter table public.groups
  add constraint groups_name_length
  check (char_length(btrim(name)) between 1 and 60 and name ~ '[^[:space:]\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]') not valid;
alter table public.events
  add constraint events_title_length
  check (char_length(btrim(title)) between 1 and 80 and title ~ '[^[:space:]\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]') not valid;

do $$
begin
  if not exists (select 1 from public.profiles where display_name is not null
                 and not (char_length(btrim(display_name)) between 1 and 40 and display_name ~ '[^[:space:]\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]')) then
    alter table public.profiles validate constraint profiles_display_name_length;
  else
    raise notice 'profiles_display_name_length left NOT VALID: some existing names break it (new writes are checked)';
  end if;
  if not exists (select 1 from public.groups
                 where not (char_length(btrim(name)) between 1 and 60 and name ~ '[^[:space:]\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]')) then
    alter table public.groups validate constraint groups_name_length;
  else
    raise notice 'groups_name_length left NOT VALID: some existing group names break it (new writes are checked)';
  end if;
  if not exists (select 1 from public.events
                 where not (char_length(btrim(title)) between 1 and 80 and title ~ '[^[:space:]\u00A0\u2000-\u200F\u2028-\u202F\u205F-\u2060\u3000\uFEFF]')) then
    alter table public.events validate constraint events_title_length;
  else
    raise notice 'events_title_length left NOT VALID: some existing titles break it (new writes are checked)';
  end if;
end $$;
