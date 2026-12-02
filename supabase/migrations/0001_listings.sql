-- OwnerFound: listings, private contact details and verified claims.
--
-- Trust model
--   * items         public listing fields. Anyone can read; only the reporter can edit or delete.
--   * item_private  contact + verification question. Only the reporter can read it directly.
--   * claims        "this is mine" / "I found this" requests. Visible to the claimant and the reporter.
--   * The reporter approves or rejects a claim. Only an approved claimant can fetch the
--     reporter's contact, through get_item_contact(). Contacts never reach other browsers.
--   * Only the reporter can mark an item returned.
--
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.

-- ---------------------------------------------------------------- types
create type public.item_type    as enum ('lost', 'found');
create type public.item_status  as enum ('open', 'returned');
create type public.claim_status as enum ('pending', 'approved', 'rejected');

create sequence public.item_ref_seq start 2400;

-- ---------------------------------------------------------------- tables
create table public.items (
  id            uuid primary key default gen_random_uuid(),
  ref           text not null unique default 'LF-' || nextval('public.item_ref_seq'),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type          public.item_type not null,
  status        public.item_status not null default 'open',
  title         text not null check (char_length(title) between 3 and 120),
  category      text not null check (category in
                  ('electronics','documents','wallets','cards','keys','jewelry','clothing','money','pets','other')),
  location      text not null check (char_length(location) between 2 and 160),
  pickup        text check (char_length(pickup) <= 160),
  date          date not null check (date <= current_date + 1),
  reporter_name text check (char_length(reporter_name) <= 80),
  note          text check (char_length(note) <= 1000),
  value         integer not null default 0 check (value >= 0),
  reward        integer not null default 0 check (reward >= 0),
  image_path    text check (char_length(image_path) <= 200),
  created_at    timestamptz not null default now(),
  returned_at   timestamptz
);
create index items_status_date_idx on public.items (status, date desc);
create index items_owner_idx       on public.items (owner_id);

create table public.item_private (
  item_id               uuid primary key references public.items (id) on delete cascade,
  contact               text not null check (char_length(contact) between 3 and 120),
  verification_question text not null check (char_length(verification_question) between 5 and 300)
);

create table public.claims (
  id               uuid primary key default gen_random_uuid(),
  item_id          uuid not null references public.items (id) on delete cascade,
  claimant_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  claimant_name    text check (char_length(claimant_name) <= 80),
  claimant_contact text check (char_length(claimant_contact) <= 120),
  answer           text not null check (char_length(answer) between 4 and 1000),
  status           public.claim_status not null default 'pending',
  created_at       timestamptz not null default now(),
  decided_at       timestamptz,
  unique (item_id, claimant_id)
);
create index claims_item_idx on public.claims (item_id);

-- ---------------------------------------------------------------- privileges
-- Supabase grants everything to anon/authenticated by default; narrow it to what the app needs.
revoke all on public.items, public.item_private, public.claims from anon, authenticated;
revoke all on sequence public.item_ref_seq from anon, authenticated;

grant select on public.items to anon, authenticated;
grant update (title, category, location, pickup, date, reporter_name, note, value, reward, image_path)
  on public.items to authenticated;
grant delete on public.items to authenticated;

grant select on public.claims to authenticated;
grant insert (item_id, claimant_name, claimant_contact, answer) on public.claims to authenticated;
grant delete on public.claims to authenticated;

grant select, update (contact, verification_question) on public.item_private to authenticated;

-- ---------------------------------------------------------------- row level security
alter table public.items        enable row level security;
alter table public.item_private enable row level security;
alter table public.claims       enable row level security;

create policy "items are public"
  on public.items for select using (true);
create policy "reporter edits own item"
  on public.items for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "reporter deletes own item"
  on public.items for delete to authenticated using (owner_id = auth.uid());

create policy "reporter reads own private details"
  on public.item_private for select to authenticated
  using (exists (select 1 from public.items i where i.id = item_id and i.owner_id = auth.uid()));
create policy "reporter updates own private details"
  on public.item_private for update to authenticated
  using (exists (select 1 from public.items i where i.id = item_id and i.owner_id = auth.uid()));

create policy "claimant or reporter reads claim"
  on public.claims for select to authenticated
  using (claimant_id = auth.uid()
         or exists (select 1 from public.items i where i.id = item_id and i.owner_id = auth.uid()));
create policy "claim an open item you did not post"
  on public.claims for insert to authenticated
  with check (claimant_id = auth.uid()
              and exists (select 1 from public.items i
                          where i.id = item_id and i.status = 'open' and i.owner_id <> auth.uid()));
create policy "claimant withdraws pending claim"
  on public.claims for delete to authenticated
  using (claimant_id = auth.uid() and status = 'pending');

-- ---------------------------------------------------------------- functions
-- Create a listing and its private details in one transaction. Clients have no direct INSERT
-- on items, so this is the only way to post; owner_id always comes from the signed-in user.
create function public.create_listing(
  p_type text, p_title text, p_category text, p_location text, p_pickup text, p_date date,
  p_reporter_name text, p_note text, p_value integer, p_reward integer, p_image_path text,
  p_contact text, p_verification_question text
) returns public.items
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.items;
begin
  if uid is null then
    raise exception 'Sign in to post a listing' using errcode = '42501';
  end if;
  if p_image_path is not null and p_image_path not like uid::text || '/%' then
    raise exception 'Photo must be uploaded to your own folder' using errcode = '42501';
  end if;

  insert into items (owner_id, type, title, category, location, pickup, date,
                     reporter_name, note, value, reward, image_path)
  values (uid, p_type::item_type, p_title, p_category, p_location, nullif(p_pickup, ''), p_date,
          nullif(p_reporter_name, ''), nullif(p_note, ''), coalesce(p_value, 0),
          case when p_type = 'lost' then coalesce(p_reward, 0) else 0 end, p_image_path)
  returning * into r;

  insert into item_private (item_id, contact, verification_question)
  values (r.id, p_contact, p_verification_question);

  return r;
end $$;

-- The question is shown to signed-in users who start a claim; the answer is what proves ownership.
create function public.get_verification_question(p_item_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select p.verification_question
  from item_private p join items i on i.id = p.item_id
  where p.item_id = p_item_id and i.status = 'open' and auth.uid() is not null;
$$;

-- Reporter approves or rejects a claim.
create function public.decide_claim(p_claim_id uuid, p_approve boolean)
returns public.claims
language plpgsql security definer set search_path = public
as $$
declare
  r public.claims;
begin
  update claims c
     set status = case when p_approve then 'approved'::claim_status else 'rejected'::claim_status end,
         decided_at = now()
    from items i
   where c.id = p_claim_id and i.id = c.item_id
     and i.owner_id = auth.uid() and i.status = 'open'
  returning c.* into r;

  if r.id is null then
    raise exception 'Claim not found, or you are not the reporter' using errcode = '42501';
  end if;
  return r;
end $$;

-- Reporter's contact: returned only to the reporter or a claimant the reporter approved.
create function public.get_item_contact(p_item_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select p.contact
  from item_private p join items i on i.id = p.item_id
  where p.item_id = p_item_id
    and auth.uid() is not null
    and (i.owner_id = auth.uid()
         or exists (select 1 from claims c
                    where c.item_id = p_item_id and c.claimant_id = auth.uid() and c.status = 'approved'));
$$;

-- Reporter confirms the item was handed over and closes the ticket.
create function public.mark_returned(p_item_id uuid)
returns public.items
language plpgsql security definer set search_path = public
as $$
declare
  r public.items;
begin
  update items set status = 'returned', returned_at = now()
   where id = p_item_id and owner_id = auth.uid() and status = 'open'
  returning * into r;

  if r.id is null then
    raise exception 'Item not found, already returned, or you are not the reporter' using errcode = '42501';
  end if;
  return r;
end $$;

revoke execute on function public.create_listing(text, text, text, text, text, date, text, text, integer, integer, text, text, text),
                           public.get_verification_question(uuid),
                           public.decide_claim(uuid, boolean),
                           public.get_item_contact(uuid),
                           public.mark_returned(uuid)
  from public, anon;
grant execute on function public.create_listing(text, text, text, text, text, date, text, text, integer, integer, text, text, text),
                          public.get_verification_question(uuid),
                          public.decide_claim(uuid, boolean),
                          public.get_item_contact(uuid),
                          public.mark_returned(uuid)
  to authenticated;
