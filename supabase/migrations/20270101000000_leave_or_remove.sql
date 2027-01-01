-- 1.8yhb: who may delete a group_members row (ADR-0025). The old policy let anyone delete their own row and let the
-- owner delete any row, including their own, which could leave a group with no owner.
-- Now: a member may leave, the owner may not; the owner may remove others, never themselves. Photos stay either way
-- (only this row is deleted). The last-owner trigger (group_members_keep_an_owner) stays as a second guard for demotion.
drop policy "group_members: leave or owner removes" on public.group_members;
create policy "group_members: leave or owner removes" on public.group_members for delete to authenticated
  using (
    (user_id = (select auth.uid()) and not private.is_group_owner(group_id))
    or (user_id <> (select auth.uid()) and private.is_group_owner(group_id))
  );
