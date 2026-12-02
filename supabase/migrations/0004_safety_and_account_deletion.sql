-- OwnerFound: account deletion, reporting listings, and abuse limits (Play Store requirements).
--
--   * delete_my_account()  deletes the signed-in user. Their listings, private details and
--                          claims go with it (on delete cascade). The app removes their
--                          photos from storage first.
--   * reports              anyone signed in can report a listing once. A listing reported by
--                          3 different people is hidden from the board until reviewed. Review
--                          in the dashboard: Table Editor -> reports / items (set hidden = false
--                          to restore, or delete the item).
--   * rate limits          10 listings, 20 claims and 20 reports per user per 24 hours.
--
-- Run once, after 0001-0003: SQL Editor -> New query -> paste -> Run.

-- ---------------------------------------------------------------- account deletion
create function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to delete your account' using errcode = '42501';
  end if;
  delete from auth.users where id = uid;
end $$;

-- ---------------------------------------------------------------- hidden listings
alter table public.items add column hidden boolean not null default false;

-- Hidden listings are visible only to their reporter (so they can see why it vanished).
drop policy "items are public" on public.items;
create policy "items are public unless hidden"
  on public.items for select using (not hidden or owner_id = auth.uid());

-- Claims and questions only for listings people can see.
create or replace function public.get_verification_question(p_item_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select p.verification_question
  from item_private p join items i on i.id = p.item_id
  where p.item_id = p_item_id and i.status = 'open' and not i.hidden and auth.uid() is not null;
$$;

drop policy "claim an open item you did not post" on public.claims;
create policy "claim an open item you did not post"
  on public.claims for insert to authenticated
  with check (claimant_id = auth.uid()
              and exists (select 1 from public.items i
                          where i.id = item_id and i.status = 'open' and not i.hidden
                            and i.owner_id <> auth.uid()));

-- ---------------------------------------------------------------- reports
create table public.reports (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.items (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason      text not null check (reason in ('scam', 'offensive', 'personal_info', 'prohibited', 'spam', 'other')),
  details     text check (char_length(details) <= 500),
  created_at  timestamptz not null default now(),
  unique (item_id, reporter_id)
);
create index reports_item_idx on public.reports (item_id);

-- No direct access: reports go through report_listing() and are reviewed in the dashboard.
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;

create function public.report_listing(p_item_id uuid, p_reason text, p_details text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to report a listing' using errcode = '42501';
  end if;
  if not exists (select 1 from items where id = p_item_id and owner_id <> uid) then
    raise exception 'Listing not found' using errcode = '42501';
  end if;
  if (select count(*) from reports where reporter_id = uid and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'You have sent a lot of reports today. Please try again tomorrow.' using errcode = '54000';
  end if;

  insert into reports (item_id, reporter_id, reason, details)
  values (p_item_id, uid, p_reason, nullif(trim(p_details), ''))
  on conflict (item_id, reporter_id) do nothing;

  update items set hidden = true
   where id = p_item_id
     and (select count(*) from reports where item_id = p_item_id) >= 3;
end $$;

-- ---------------------------------------------------------------- rate limits
-- Listings: checked before create_listing runs (trigger on items, which only create_listing inserts into).
create function public.limit_listings()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if (select count(*) from items where owner_id = new.owner_id and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'You can post up to 10 listings a day. Please try again tomorrow.' using errcode = '54000';
  end if;
  return new;
end $$;

create trigger items_rate_limit before insert on public.items
  for each row execute function public.limit_listings();

create function public.limit_claims()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if (select count(*) from claims where claimant_id = new.claimant_id and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'You can send up to 20 claims a day. Please try again tomorrow.' using errcode = '54000';
  end if;
  return new;
end $$;

create trigger claims_rate_limit before insert on public.claims
  for each row execute function public.limit_claims();

-- ---------------------------------------------------------------- privileges
revoke execute on function public.delete_my_account(), public.report_listing(uuid, text, text),
                           public.limit_listings(), public.limit_claims()
  from public, anon;
grant execute on function public.delete_my_account(), public.report_listing(uuid, text, text)
  to authenticated;
