create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now()
);

create table if not exists public.portfolio_entries (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  category text not null,
  entry_type text not null check (entry_type in ('asset', 'liability')),
  value numeric(16, 2) not null check (value > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint portfolio_entries_category_type_check check (
    (entry_type = 'liability' and category = 'Loans')
    or
    (entry_type = 'asset' and category in (
      'Mutual Funds', 'Stocks', 'Fixed Deposits', 'Insurance',
      'Real Estate', 'Gold', 'Cash', 'Other'
    ))
  )
);

create or replace function public.set_portfolio_entry_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists portfolio_entries_set_updated_at on public.portfolio_entries;
create trigger portfolio_entries_set_updated_at
before update on public.portfolio_entries
for each row execute function public.set_portfolio_entry_updated_at();

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.portfolio_entries enable row level security;

drop policy if exists "Household members can read their household" on public.households;
create policy "Household members can read their household"
on public.households for select to authenticated
using (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = households.id
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Users can read their own membership" on public.household_members;
create policy "Users can read their own membership"
on public.household_members for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Household members can access portfolio entries" on public.portfolio_entries;
create policy "Household members can access portfolio entries"
on public.portfolio_entries for all to authenticated
using (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
);

revoke all on public.households, public.household_members, public.portfolio_entries from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.households, public.household_members to authenticated;
grant select, insert, update, delete on public.portfolio_entries to authenticated;
