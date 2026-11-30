-- Run once in Supabase SQL Editor after both accounts are registered and confirmed.
-- Replace both email placeholders here in the SQL Editor; do not commit real addresses.
do $$
declare
  owner_email text := lower('OWNER_EMAIL_HERE');
  spouse_email text := lower('SPOUSE_EMAIL_HERE');
  owner_id uuid;
  spouse_id uuid;
  new_household_id uuid;
begin
  if owner_email = spouse_email then
    raise exception 'Enter two different account email addresses.';
  end if;

  select id into owner_id from auth.users where lower(email) = owner_email;
  select id into spouse_id from auth.users where lower(email) = spouse_email;

  if owner_id is null or spouse_id is null then
    raise exception 'Both accounts must exist in Supabase Auth before running this script.';
  end if;

  insert into public.households (name, created_by)
  values ('OurNetWorth household', owner_id)
  returning id into new_household_id;

  insert into public.household_members (household_id, user_id, role)
  values
    (new_household_id, owner_id, 'owner'),
    (new_household_id, spouse_id, 'member');
end;
$$;
