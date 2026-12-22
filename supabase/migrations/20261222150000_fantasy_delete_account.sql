-- SVENHL Fantasy, step 4: a signed-in user can delete their own account.
-- Deleting the auth.users row removes, through the foreign keys, their sessions, their teams and
-- with those their picks, swaps and rank snapshots. Nothing else refers to the user.

-- auth.users can only be changed by the database's own roles, so the function runs as its owner
-- (security definer). It only ever deletes the row of the user who calls it.
create function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = v_user;
end
$$;

comment on function public.delete_my_account() is
  'Deletes the signed-in user''s account, and through the foreign keys their teams.';

-- Only signed-in users can call it. Supabase grants execute on new functions to everyone, so
-- that is taken back first.
revoke execute on function public.delete_my_account() from public, anon, authenticated;
grant execute on function public.delete_my_account() to authenticated;
