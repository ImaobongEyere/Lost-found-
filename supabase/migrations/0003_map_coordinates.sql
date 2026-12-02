-- OwnerFound: map coordinates for listings, and a private pickup spot.
--
--   * items gains lat/lng, chosen by the reporter on a map when posting. They are rounded to
--     3 decimal places (about 100 m) so a listing never pinpoints a home or exact spot.
--   * The pickup / handover spot moves from items (public) to item_private, so it is only
--     returned to the reporter and to claimants the reporter approved, like the contact.
--
-- Run once, after 0001 and 0002: SQL Editor -> New query -> paste -> Run.

-- ---------------------------------------------------------------- coordinates
alter table public.items
  add column lat double precision check (lat between -90 and 90),
  add column lng double precision check (lng between -180 and 180),
  add constraint items_lat_lng_together check ((lat is null) = (lng is null));

grant update (lat, lng) on public.items to authenticated;

-- ---------------------------------------------------------------- private pickup spot
alter table public.item_private
  add column pickup text check (char_length(pickup) <= 160);

update public.item_private p
   set pickup = i.pickup
  from public.items i
 where i.id = p.item_id and i.pickup is not null;

alter table public.items drop column pickup;

grant update (pickup) on public.item_private to authenticated;

-- ---------------------------------------------------------------- create_listing
-- Same as before plus coordinates; pickup is now stored privately.
drop function public.create_listing(text, text, text, text, text, date, text, text, integer, integer, text, text, text);

create function public.create_listing(
  p_type text, p_title text, p_category text, p_location text, p_pickup text, p_date date,
  p_reporter_name text, p_note text, p_value integer, p_reward integer, p_image_path text,
  p_contact text, p_verification_question text,
  p_lat double precision default null, p_lng double precision default null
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
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'Send both latitude and longitude, or neither' using errcode = '22023';
  end if;

  insert into items (owner_id, type, title, category, location, date,
                     reporter_name, note, value, reward, image_path, lat, lng)
  values (uid, p_type::item_type, p_title, p_category, p_location, p_date,
          nullif(p_reporter_name, ''), nullif(p_note, ''), coalesce(p_value, 0),
          case when p_type = 'lost' then coalesce(p_reward, 0) else 0 end, p_image_path,
          round(p_lat::numeric, 3)::double precision, round(p_lng::numeric, 3)::double precision)
  returning * into r;

  insert into item_private (item_id, contact, verification_question, pickup)
  values (r.id, p_contact, p_verification_question, nullif(p_pickup, ''));

  return r;
end $$;

-- ---------------------------------------------------------------- handover details
-- Replaces get_item_contact(): returns the contact and the pickup spot together, only to the
-- reporter or a claimant the reporter approved.
drop function public.get_item_contact(uuid);

create function public.get_handover_details(p_item_id uuid)
returns table (contact text, pickup text)
language sql stable security definer set search_path = public
as $$
  select p.contact, p.pickup
  from item_private p join items i on i.id = p.item_id
  where p.item_id = p_item_id
    and auth.uid() is not null
    and (i.owner_id = auth.uid()
         or exists (select 1 from claims c
                    where c.item_id = p_item_id and c.claimant_id = auth.uid() and c.status = 'approved'));
$$;

revoke execute on function
  public.create_listing(text, text, text, text, text, date, text, text, integer, integer, text, text, text, double precision, double precision),
  public.get_handover_details(uuid)
  from public, anon;
grant execute on function
  public.create_listing(text, text, text, text, text, date, text, text, integer, integer, text, text, text, double precision, double precision),
  public.get_handover_details(uuid)
  to authenticated;
