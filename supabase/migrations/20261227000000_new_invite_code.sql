-- 1.8yhc: the owner makes a new invite link. Clients can't update groups.invite_code (only name), so this function is
-- the one way. It refuses anyone who isn't the group's owner with 42501, so the check is in the database, not the UI.
create or replace function public.new_invite_code(p_group uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  fresh text;
begin
  if not private.is_group_owner(p_group) then
    raise exception 'only the group owner can make a new invite link' using errcode = '42501';
  end if;
  loop
    -- Same recipe as the column default: 12 hex characters from a random uuid.
    fresh := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    begin
      update public.groups set invite_code = fresh where id = p_group;
      return fresh;
    exception when unique_violation then
      -- A clash with another group's code: draw again.
    end;
  end loop;
end;
$$;
revoke execute on function public.new_invite_code(uuid) from public, anon;
grant execute on function public.new_invite_code(uuid) to authenticated;
