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
  holder text not null default 'Unassigned',
  category text not null,
  entry_type text not null check (entry_type in ('asset', 'liability')),
  value numeric(16, 2) not null check (value > 0),
  quantity_grams numeric(12, 3),
  gold_purity_karat smallint,
  cas_transactions jsonb not null default '[]'::jsonb,
  source_kind text not null default 'manual' check (source_kind in ('manual', 'zerodha')),
  source_owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_key text not null default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint portfolio_entries_category_type_check check (
    (entry_type = 'liability' and category = 'Loans')
    or
    (entry_type = 'asset' and category in (
      'Mutual Funds', 'Stocks', 'Fixed Deposits', 'Insurance',
      'Real Estate', 'NPS', 'Gold', 'Cash', 'Other'
    ))
  ),
  constraint portfolio_entries_holder_check check (char_length(holder) between 1 and 254),
  constraint portfolio_entries_gold_details_check check (
    (quantity_grams is null and gold_purity_karat is null)
    or (
      quantity_grams is not null
      and gold_purity_karat is not null
      and category = 'Gold'
      and entry_type = 'asset'
      and quantity_grams > 0
      and gold_purity_karat in (18, 22, 24)
    )
  ),
  constraint portfolio_entries_cas_transactions_check check (
    case
      when jsonb_typeof(cas_transactions) = 'array' then
        jsonb_array_length(cas_transactions) <= 1000
        and (
          jsonb_array_length(cas_transactions) = 0
          or (category = 'Mutual Funds' and entry_type = 'asset')
        )
      else false
    end
  )
);

create table if not exists public.household_portfolio_snapshots (
  household_id uuid not null references public.households (id) on delete cascade,
  snapshot_date date not null,
  mf_value numeric(16, 2) not null check (mf_value >= 0),
  mf_peak_value numeric(16, 2) not null check (mf_peak_value >= 0),
  captured_at timestamptz not null default now(),
  primary key (household_id, snapshot_date)
);

alter table public.portfolio_entries
  drop constraint if exists portfolio_entries_category_type_check;
alter table public.portfolio_entries
  add constraint portfolio_entries_category_type_check check (
    (entry_type = 'liability' and category = 'Loans')
    or
    (entry_type = 'asset' and category in (
      'Mutual Funds', 'Stocks', 'Fixed Deposits', 'Insurance',
      'Real Estate', 'NPS', 'Gold', 'Cash', 'Other'
    ))
  );

alter table public.portfolio_entries
  add column if not exists source_kind text not null default 'manual';
alter table public.portfolio_entries
  add column if not exists source_owner_id uuid references auth.users (id) on delete cascade;
alter table public.portfolio_entries
  add column if not exists source_key text;
alter table public.portfolio_entries
  add column if not exists holder text;
alter table public.portfolio_entries
  add column if not exists quantity_grams numeric(12, 3);
alter table public.portfolio_entries
  add column if not exists gold_purity_karat smallint;
alter table public.portfolio_entries
  add column if not exists cas_transactions jsonb not null default '[]'::jsonb;
alter table public.portfolio_entries
  drop constraint if exists portfolio_entries_holder_check;

update public.portfolio_entries as entry
set source_owner_id = membership.user_id
from public.household_members as membership
where membership.household_id = entry.household_id
  and membership.role = 'owner'
  and entry.source_owner_id is null;

update public.portfolio_entries
set source_key = id::text
where source_key is null;

do $$
begin
  if exists (
    select 1 from public.portfolio_entries
    where source_owner_id is null or source_key is null
  ) then
    raise exception 'Could not assign portfolio entry ownership. Ensure every portfolio household has an owner membership, then rerun the schema.';
  end if;
end;
$$;

alter table public.portfolio_entries
  alter column source_owner_id set default auth.uid(),
  alter column source_owner_id set not null,
  alter column source_key set default gen_random_uuid()::text,
  alter column source_key set not null;

update public.portfolio_entries
set holder = 'Unassigned'
where holder is null;

alter table public.portfolio_entries
  alter column holder set default 'Unassigned',
  alter column holder set not null;

alter table public.portfolio_entries
  add constraint portfolio_entries_holder_check check (char_length(holder) between 1 and 254);

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conname = 'portfolio_entries_gold_details_check'
      and conrelid = 'public.portfolio_entries'::regclass
  ) then
    alter table public.portfolio_entries
      add constraint portfolio_entries_gold_details_check check (
        (quantity_grams is null and gold_purity_karat is null)
        or (
          quantity_grams is not null
          and gold_purity_karat is not null
          and category = 'Gold'
          and entry_type = 'asset'
          and quantity_grams > 0
          and gold_purity_karat in (18, 22, 24)
        )
      );
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conname = 'portfolio_entries_cas_transactions_check'
      and conrelid = 'public.portfolio_entries'::regclass
  ) then
    alter table public.portfolio_entries
      add constraint portfolio_entries_cas_transactions_check check (
        case
          when jsonb_typeof(cas_transactions) = 'array' then
            jsonb_array_length(cas_transactions) <= 1000
            and (
              jsonb_array_length(cas_transactions) = 0
              or (category = 'Mutual Funds' and entry_type = 'asset')
            )
          else false
        end
      );
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conname = 'portfolio_entries_source_kind_check'
      and conrelid = 'public.portfolio_entries'::regclass
  ) then
    alter table public.portfolio_entries
      add constraint portfolio_entries_source_kind_check check (source_kind in ('manual', 'zerodha'));
  end if;
end;
$$;

create unique index if not exists portfolio_entries_source_unique
  on public.portfolio_entries (household_id, source_kind, source_owner_id, source_key);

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
alter table public.household_portfolio_snapshots enable row level security;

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
drop policy if exists "Household members can read portfolio entries" on public.portfolio_entries;
create policy "Household members can read portfolio entries"
on public.portfolio_entries for select to authenticated
using (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Household members can add manual entries" on public.portfolio_entries;
create policy "Household members can add manual entries"
on public.portfolio_entries for insert to authenticated
with check (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
  and source_kind = 'manual'
);

drop policy if exists "Household members can edit manual entries" on public.portfolio_entries;
create policy "Household members can edit manual entries"
on public.portfolio_entries for update to authenticated
using (
  source_kind = 'manual'
  and exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
)
with check (
  source_kind = 'manual'
  and exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Household members can delete manual entries" on public.portfolio_entries;
create policy "Household members can delete manual entries"
on public.portfolio_entries for delete to authenticated
using (
  source_kind = 'manual'
  and exists (
    select 1
    from public.household_members as member
    where member.household_id = portfolio_entries.household_id
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Household members can read portfolio snapshots" on public.household_portfolio_snapshots;
create policy "Household members can read portfolio snapshots"
on public.household_portfolio_snapshots for select to authenticated
using (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = household_portfolio_snapshots.household_id
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Household members can add portfolio snapshots" on public.household_portfolio_snapshots;
create policy "Household members can add portfolio snapshots"
on public.household_portfolio_snapshots for insert to authenticated
with check (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = household_portfolio_snapshots.household_id
      and member.user_id = (select auth.uid())
  )
);

drop policy if exists "Household members can update portfolio snapshots" on public.household_portfolio_snapshots;
create policy "Household members can update portfolio snapshots"
on public.household_portfolio_snapshots for update to authenticated
using (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = household_portfolio_snapshots.household_id
      and member.user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1
    from public.household_members as member
    where member.household_id = household_portfolio_snapshots.household_id
      and member.user_id = (select auth.uid())
  )
);

create or replace function public.record_household_portfolio_snapshot(
  p_household_id uuid,
  p_snapshot_date date,
  p_mf_value numeric
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_snapshot_date > (pg_catalog.now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Portfolio snapshot date cannot be in the future.';
  end if;

  insert into public.household_portfolio_snapshots as snapshot (
    household_id,
    snapshot_date,
    mf_value,
    mf_peak_value,
    captured_at
  )
  values (
    p_household_id,
    p_snapshot_date,
    p_mf_value,
    p_mf_value,
    pg_catalog.now()
  )
  on conflict (household_id, snapshot_date)
  do update set
    mf_peak_value = greatest(snapshot.mf_peak_value, excluded.mf_value),
    mf_value = excluded.mf_value,
    captured_at = pg_catalog.now();
end;
$$;

create table if not exists public.private_kite_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  kite_user_id text not null,
  access_token text not null,
  connected_at timestamptz not null default now()
);

create table if not exists public.private_kite_oauth_states (
  state text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);

alter table public.private_kite_connections enable row level security;
alter table public.private_kite_oauth_states enable row level security;

revoke all on public.households, public.household_members, public.portfolio_entries, public.household_portfolio_snapshots from anon, authenticated;
revoke all on public.private_kite_connections, public.private_kite_oauth_states from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.households, public.household_members to authenticated;
grant select on public.household_members to service_role;
grant select, insert, update, delete on public.portfolio_entries to authenticated;
grant select, insert, update on public.household_portfolio_snapshots to authenticated;
revoke all on function public.record_household_portfolio_snapshot(uuid, date, numeric) from public, anon, authenticated;
grant execute on function public.record_household_portfolio_snapshot(uuid, date, numeric) to authenticated;
grant all on public.private_kite_connections, public.private_kite_oauth_states to service_role;

create or replace function public.replace_zerodha_entries(
  p_user_id uuid,
  p_household_id uuid,
  p_entries jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  synced_count integer;
begin
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 5000 then
    raise exception 'Invalid Zerodha holdings payload.';
  end if;

  if not exists (
    select 1 from public.household_members
    where user_id = p_user_id and household_id = p_household_id
  ) then
    raise exception 'This user is not a member of the requested household.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as item(name text, holder text, source_key text, value numeric)
    where item.name is null
      or pg_catalog.char_length(item.name) not between 1 and 60
      or item.holder is null
      or pg_catalog.char_length(item.holder) not between 1 and 254
      or item.source_key is null
      or item.source_key !~ '^[A-Z0-9]+-[0-9]+$'
      or item.value is null
      or item.value <= 0
  ) then
    raise exception 'Invalid Zerodha holding.';
  end if;

  if (
    select pg_catalog.count(*) <> pg_catalog.count(distinct item.source_key)
    from jsonb_to_recordset(p_entries) as item(name text, holder text, source_key text, value numeric)
  ) then
    raise exception 'Duplicate instruments in Zerodha holdings.';
  end if;

  delete from public.portfolio_entries as entry
  where entry.household_id = p_household_id
    and entry.source_kind = 'zerodha'
    and entry.source_owner_id = p_user_id
    and not exists (
      select 1
      from jsonb_array_elements(p_entries) as item
      where item->>'source_key' = entry.source_key
    );

  insert into public.portfolio_entries (
    household_id,
    name,
    holder,
    category,
    entry_type,
    value,
    source_kind,
    source_owner_id,
    source_key
  )
  select
    p_household_id,
    item.name,
    item.holder,
    'Stocks',
    'asset',
    item.value,
    'zerodha',
    p_user_id,
    item.source_key
  from jsonb_to_recordset(p_entries) as item(name text, holder text, source_key text, value numeric)
  on conflict (household_id, source_kind, source_owner_id, source_key)
  do update set
    name = excluded.name,
    holder = excluded.holder,
    value = excluded.value;

  get diagnostics synced_count = row_count;
  return synced_count;
end;
$$;

revoke all on function public.replace_zerodha_entries(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_zerodha_entries(uuid, uuid, jsonb) to service_role;
