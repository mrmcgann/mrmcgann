-- =====================================================================================================================
-- Before you buy: a vehicle history report, a pre-purchase inspection, and Find a mechanic (migration 160; register section 114)
--
-- The reference site sells a full history report and links to companies that inspect vehicles, both under a listing's
-- background check, and has a page to find a mechanic. Here:
--   * vehicle_reports is a report a member bought (service_sales, 'report'), on a listing or by number plate or VIN: the
--     whole record of it (stolen, every time it was written off, money owing with the PPSR's own search certificate, its
--     registration, the kilometres recorded over time and what it is), read through a supplier the API asks
--     (IVehicleReports) once it's paid for, with the times it's been listed here. Given back in full if it can't be got.
--   * partners gain 'mechanic', and the states and kinds of vehicle each covers. An inspection or a mechanic is booked on
--     the partner's own site, for the listing (/go/<partner>?lot=).
--   * workshops_near() is the businesses here that offer servicing (their dealer services' Workshop & servicing) near a
--     place. A repairer needs a licence in New South Wales, Western Australia and the ACT, so there the tile needs its number.
-- Nothing's sold or shown until the API says a supplier's connected and the price covers what it costs us (migration 159).
-- =====================================================================================================================

insert into public.settings (key, value) values ('vehicle_reports', '{"on": true}'::jsonb) on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- Partners: inspections and mechanics
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.partners drop constraint if exists partners_kind_check;
alter table public.partners add constraint partners_kind_check check (kind in ('finance', 'insurance', 'inspection', 'mechanic', 'transport', 'warranty'));
alter table public.partner_leads drop constraint if exists partner_leads_kind_check;
alter table public.partner_leads add constraint partner_leads_kind_check check (kind in ('finance', 'insurance', 'inspection', 'mechanic', 'transport', 'warranty'));
-- where it works and what it looks at (none: everywhere, and every kind)
alter table public.partners add column if not exists states text[] not null default '{}';
alter table public.partners add column if not exists categories text[] not null default '{}';
alter table public.partners drop constraint if exists partners_states;
alter table public.partners add constraint partners_states check (states <@ array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT']::text[]);
alter table public.partners drop constraint if exists partners_categories;
alter table public.partners add constraint partners_categories
  check (categories <@ array['cars', 'specialist-cars', 'wrecked-cars', 'motorbikes', 'trucks', 'buses', 'caravans', 'trailers', 'horse-floats']::text[]);

-- ---------------------------------------------------------------------------------------------------------------------
-- A business's workshop: its repairer's licence, and finding one near a place
-- ---------------------------------------------------------------------------------------------------------------------

-- REPAIR_LICENCE_STATES and REPAIR_LICENCE in src/lib/dealerServices.ts
create or replace function public.repair_licence_states() returns text[] language sql immutable set search_path = public as $$
  select array['NSW', 'WA', 'ACT']
$$;
create or replace function public.repair_licence_ok(p text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(char_length(p) between 3 and 60 and p ~ '^[A-Za-z0-9][A-Za-z0-9 &''().,/-]*$' and p ~ '[0-9]', false)
$$;

-- A store that moves to where a licence is needed gives its workshop's first: its tile would go on without one.
create or replace function public.stores_workshop_licence() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.state is distinct from old.state and new.state = any (repair_licence_states()) and coalesce(new.services, '[]'::jsonb) @> '[{"kind": "workshop"}]'
     and not exists (select 1 from jsonb_array_elements(new.services) x where x->>'kind' = 'workshop' and x ? 'licence') then
    raise exception 'dealer_services:a workshop in % shows its motor vehicle repairer licence number. Add yours on Dealer services, then change your state', ship_place(new.state);
  end if;
  return new;
end $$;
drop trigger if exists aa_stores_workshop_licence on public.stores;
create trigger aa_stores_workshop_licence before update of state on public.stores
  for each row execute function public.stores_workshop_licence();

-- The stores on show that offer servicing within so far of a place, nearest first; a store in a state where a repairer
-- needs a licence only with its number.
create or replace function public.workshops_near(p_near text, p_within text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_point numeric[] := place_point(p_near); v_km int := search_within(p_within);
begin
  if v_point is null then return null; end if;
  return jsonb_build_object('within', v_km, 'workshops', (
    select coalesce(jsonb_agg(jsonb_build_object('slug', y.slug, 'name', y.name, 'logo_path', y.logo_path, 'colour', y.colour, 'street', y.street, 'suburb', y.suburb, 'state', y.state,
        'postcode', y.postcode, 'phone', y.phone, 'link', y.sv->>'link', 'licence', y.sv->>'licence', 'distance', round(y.km::numeric)) order by y.km, lower(y.name)), '[]'::jsonb)
      from (select * from (
        select s.slug, s.name, s.logo_path, s.colour, s.street, s.suburb, s.state, s.postcode, s.phone, x.sv,
               earth_km(v_point[1], v_point[2], p.pt[1], p.pt[2]) as km
          from stores s cross join lateral (select e as sv from jsonb_array_elements(coalesce(s.services, '[]'::jsonb)) e where e->>'kind' = 'workshop') x
          cross join lateral (select lot_point(s.suburb, s.postcode) as pt) p
         where s.services @> '[{"kind": "workshop"}]' and store_live(s) and store_branded(s.id) and p.pt is not null
           and (x.sv->>'licence' is not null or not (s.state = any (repair_licence_states())))) z
       where z.km <= v_km order by z.km, lower(z.name) limit 40) y));
end $$;
-- Whether anyone here offers servicing at all (Find a mechanic is shown while someone does, or a partner's connected).
create or replace function public.workshops_any() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from stores s where s.services @> '[{"kind": "workshop"}]' and store_live(s) and store_branded(s.id))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Vehicle history reports
-- ---------------------------------------------------------------------------------------------------------------------

-- REPORT_LIMITS in src/lib/vehicleReport.ts
create or replace function public.report_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"tries": 5, "waitSeconds": 20, "keepYears": 7, "listings": 20}'::jsonb
$$;

create table if not exists public.vehicle_reports (
  id uuid primary key default gen_random_uuid(),
  sale_id bigint not null unique references public.service_sales (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  lot_id bigint references public.lots (id) on delete set null,
  -- what was asked for: a listing's, or a number plate and state, or a VIN or chassis number
  what text not null check (char_length(what) between 1 and 200),
  plate text, plate_state text check (plate_state in ('QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT')), vin text,
  said jsonb,                                                                  -- what the listing said it was then: { category, make, model, year }
  status text not null default 'unpaid' check (status in ('unpaid', 'waiting', 'ready', 'failed')),
  tries int not null default 0,
  made_at timestamptz not null default now(), next_at timestamptz not null default now(), lease_until timestamptz, ready_at timestamptz,
  supplier text, reference text, problem text,
  content jsonb,                                                               -- what the records said (VehicleReport in src/lib/vehicleReport.ts)
  certificate bytea,                                                           -- the PPSR's own search certificate, as a PDF
  constraint vehicle_reports_looked_up check ((plate is not null and plate_state is not null) or vin is not null),
  constraint vehicle_reports_ready check ((status = 'ready') = (content is not null) and (status = 'ready') = (ready_at is not null))
);
comment on table public.vehicle_reports is 'A vehicle history report a member bought, and what it said (migration 160). Server only: its buyer reads my_report()';
create index if not exists vehicle_reports_user on public.vehicle_reports (user_id, made_at desc);
create index if not exists vehicle_reports_waiting on public.vehicle_reports (next_at) where status = 'waiting';
create index if not exists vehicle_reports_lot on public.vehicle_reports (lot_id) where lot_id is not null;
alter table public.vehicle_reports enable row level security;
revoke all on public.vehicle_reports from anon, authenticated;
grant select, insert, update, delete on public.vehicle_reports to service_role;

-- finding a vehicle's earlier listings here, by the plate or VIN each gave
create index if not exists lots_plate_lookup on public.lots (upper(regexp_replace(coalesce(rego_plate, ''), '[^A-Za-z0-9]', '', 'g')), rego_state) where rego_plate is not null;
create index if not exists lots_vin_lookup on public.lots (upper(regexp_replace(coalesce(vin, ''), '[^A-Za-z0-9]', '', 'g'))) where vin is not null;

-- Whether they're for sale (the marketplace's, a supplier connected, not turned off by our team, a price that covers what
-- one costs us), and what one costs.
create or replace function public.reports_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', x.ready, 'price', case when x.ready then service_price('report') end)
    from (select case when platform_mode() and coalesce((select (value->>'ready')::boolean from health_marks where key = 'vehicle_reports'), false)
                       and coalesce((select (value->>'on')::boolean from settings where key = 'vehicle_reports'), true) and service_price('report') is not null
                      then vehicle_covered('report') else false end as ready) x
$$;
create or replace function public.reports_why_off() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when not platform_mode() or not coalesce((select (value->>'ready')::boolean from health_marks where key = 'vehicle_reports'), false) then '{"why": "supplier"}'::jsonb
    when not coalesce((select (value->>'on')::boolean from settings where key = 'vehicle_reports'), true) then '{"why": "team"}'::jsonb
    when vehicle_needs('service.report') is null then '{"why": "costs"}'::jsonb
    when not vehicle_covered('report') then '{"why": "price", "prices": ["Vehicle history report"]}'::jsonb end
$$;
-- Whether one can be bought on a listing, and for how much (null: its kind has none, or it gives nothing to look up).
create or replace function public.lot_report(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v jsonb;
begin
  select * into l from lots where id = p_lot;
  if not found or l.status not in ('live', 'scheduled') or background_identity(l) is null or (background_result(p_lot)->>'matched')::boolean is false then return null; end if;
  v := reports_state();
  return case when (v->>'on')::boolean then jsonb_build_object('price', v->'price') end;
end $$;

-- One about to be bought: on a listing ({ lot }), or by { plate, state } or { vin }. Paid for by service_paid().
create or replace function public.report_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; j jsonb; v_check jsonb; v_said jsonb; s service_sales%rowtype; v_id uuid; v_what text;
  v_plate text := nullif(upper(regexp_replace(coalesce(p->>'plate', ''), '[^A-Za-z0-9]', '', 'g')), ''); v_state text := upper(nullif(trim(coalesce(p->>'state', '')), ''));
  v_vin text := nullif(upper(regexp_replace(coalesce(p->>'vin', ''), '[^A-Za-z0-9]', '', 'g')), '');
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if not (reports_state()->>'on')::boolean then raise exception 'report:history reports aren''t available right now. Try again later'; end if;
  if p->>'lot' is not null then
    select * into l from lots where id = (p->>'lot')::bigint and status not in ('draft', 'cancelled');
    if not found then raise exception 'report:we couldn''t find that listing'; end if;
    j := background_identity(l);
    if j is null then raise exception 'report:that listing doesn''t give a number plate or VIN. Ask the seller for its VIN, then buy the report with that'; end if;
    v_check := background_result(l.id);
    -- what the listing gives is known to belong to something else, so its report would be for that
    if (v_check->>'matched')::boolean is false then raise exception 'report:the number plate or VIN on that listing is for something else. Ask the seller for its VIN, then buy the report with that'; end if;
    v_plate := j->>'plate'; v_state := j->>'state'; v_vin := coalesce(j->>'vin', v_check->>'vin'); v_what := l.title;
    v_said := jsonb_build_object('category', l.category, 'make', l.make, 'model', l.model, 'year', l.year);
  elsif v_vin is not null then
    if char_length(v_vin) not between 5 and 20 or v_vin !~ '[0-9]' or (char_length(v_vin) = 17 and v_vin ~ '[IOQ]') then
      raise exception 'report:check the VIN: it''s 17 letters and numbers, and never has the letters I, O or Q (an older or imported one''s chassis number is 5 to 20)';
    end if;
    v_plate := null; v_state := null; v_what := 'VIN ' || v_vin;
  elsif v_plate is not null then
    if char_length(v_plate) > 9 then raise exception 'report:check the number plate: it''s up to 9 letters and numbers'; end if;
    if v_state is null or not (v_state = any (array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'])) then raise exception 'report:choose the state it''s registered in'; end if;
    v_what := v_plate || ' (' || v_state || ')';
  else
    raise exception 'report:give its number plate and state, or its VIN';
  end if;
  s := service_start(v_uid, 'report', l.id, v_what);
  insert into vehicle_reports (sale_id, user_id, lot_id, what, plate, plate_state, vin, said) values (s.id, v_uid, l.id, s.what, v_plate, v_state, v_vin, v_said) returning id into v_id;
  return service_doc(s) || jsonb_build_object('report', v_id);
end $$;

-- What's bought is got as soon as it's paid for (a check: migration 159).
create or replace function public.service_deliver(s public.service_sales) returns void
language plpgsql security definer set search_path = public as $$
begin
  if s.kind = 'check' then perform background_bought(s.id); end if;
  if s.kind = 'report' then update vehicle_reports set status = 'waiting', next_at = now() where sale_id = s.id and status = 'unpaid'; end if;
end $$;

-- What's waiting, for the API to ask its supplier: each leased for 3 minutes and counted as a try. p_id: only that one (its
-- buyer's waiting for it).
create or replace function public.report_take(p_limit int default 5, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r vehicle_reports%rowtype; v_out jsonb := '[]'::jsonb;
begin
  for r in select * from vehicle_reports where status = 'waiting' and next_at <= now() and (lease_until is null or lease_until < now()) and (p_id is null or id = p_id)
            order by next_at, id limit greatest(1, least(coalesce(p_limit, 5), 50)) for update skip locked
  loop
    update vehicle_reports set tries = tries + 1, lease_until = now() + interval '3 minutes' where id = r.id;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', r.id, 'lot', r.lot_id, 'plate', r.plate, 'state', r.plate_state, 'vin', r.vin));
  end loop;
  return v_out;
end $$;

-- The times a vehicle's been listed here, newest first, by the number plate or VIN each listing gave: what anyone could see
-- then, never who was selling it, nor the price of one sold by an offer.
create or replace function public.vehicle_listings(p_plate text, p_state text, p_vin text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('on', (x.published_at at time zone 'Australia/Brisbane')::date, 'title', x.title, 'km', x.odometer, 'where', concat_ws(', ', x.suburb, x.state),
      'how', x.method, 'price', case when x.method = 'classified' then x.asking_price when x.method = 'buynow' then x.buy_now_price
        when x.status = 'sold' and x.sold_via is distinct from 'offer' then coalesce(x.sold_price, x.current_bid) end,
      'state', case when x.status in ('live', 'scheduled') then 'now' when x.status = 'sold' then 'sold' else 'unsold' end) order by x.published_at desc), '[]'::jsonb)
    from (select l.* from lots l
           where l.category = any (background_categories()) and l.published_at is not null and l.status not in ('draft', 'cancelled')
             and ((p_plate is not null and l.rego_plate is not null and upper(regexp_replace(coalesce(l.rego_plate, ''), '[^A-Za-z0-9]', '', 'g')) = p_plate and l.rego_state = p_state)
               or (p_vin is not null and l.vin is not null and upper(regexp_replace(coalesce(l.vin, ''), '[^A-Za-z0-9]', '', 'g')) = p_vin))
           order by l.published_at desc limit (report_limits()->>'listings')::int) x
$$;

-- An answer (the API's): { supplier, reference, content } with the PPSR's certificate, { unknown: true } when the records
-- don't know the plate or VIN, or { problem }. No answer is tried again, up to 5 times; then, and when they don't know it,
-- what was paid is given back in full.
create or replace function public.report_record(p_id uuid, p jsonb, p_certificate bytea default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r vehicle_reports%rowtype; v_content jsonb := case when jsonb_typeof(p->'content') = 'object' then p->'content' end; v_unknown boolean := coalesce((p->>'unknown')::boolean, false); v_status text; v_vin text;
begin
  select * into r from vehicle_reports where id = p_id for update;
  if not found or r.status <> 'waiting' then return null; end if;
  v_status := case when v_content is not null then 'ready' when v_unknown or r.tries >= (report_limits()->>'tries')::int then 'failed' else 'waiting' end;
  v_vin := coalesce(nullif(upper(regexp_replace(coalesce(v_content->'vehicle'->>'vin', ''), '[^A-Za-z0-9]', '', 'g')), ''), r.vin);
  update vehicle_reports set status = v_status, lease_until = null, supplier = coalesce(nullif(left(p->>'supplier', 60), ''), supplier), reference = coalesce(nullif(left(p->>'reference', 120), ''), reference),
      problem = case when v_status = 'ready' then null when v_unknown then 'The records don''t know it' else coalesce(nullif(left(p->>'problem', 300), ''), 'No answer') end,
      content = case when v_status = 'ready' then v_content || jsonb_build_object('listings', vehicle_listings(r.plate, r.plate_state, v_vin)) end,
      certificate = case when v_status = 'ready' then p_certificate end, ready_at = case when v_status = 'ready' then now() end,
      next_at = case when v_status = 'waiting' then now() + make_interval(mins => (array[1, 5, 20, 60, 60])[least(greatest(tries, 1), 5)]) else next_at end
   where id = p_id returning * into r;
  if v_status = 'ready' then
    perform queue_notice(r.user_id, 'account', 'Your vehicle history report is ready', 'It''s for ' || r.what || '. It''s kept in your account, and you can download it as a PDF.', '/account/reports/' || r.id, 'report-ready:' || r.id);
  elsif v_status = 'failed' then
    perform service_refund(r.sale_id, case when v_unknown then 'The national records don''t know that number plate or VIN' else 'The national records couldn''t be read' end);
  end if;
  return jsonb_build_object('status', v_status);
end $$;

-- A member's own: the list, one with what it said, and its certificate.
create or replace function public.my_reports() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'what', x.what, 'status', x.status, 'at', coalesce(x.ready_at, s.paid_at), 'lot', x.lot_id, 'sale', service_doc(s)) order by s.paid_at desc, x.id), '[]'::jsonb)
    from (select * from vehicle_reports where user_id = (select auth.uid()) and status <> 'unpaid' order by made_at desc limit 200) x join service_sales s on s.id = x.sale_id
$$;
create or replace function public.my_report(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'what', r.what, 'status', r.status, 'at', coalesce(r.ready_at, s.paid_at), 'lot', r.lot_id, 'plate', r.plate, 'plate_state', r.plate_state, 'vin', r.vin, 'said', r.said,
      'reference', r.reference, 'content', r.content, 'certificate', r.certificate is not null, 'sale', service_doc(s))
    from vehicle_reports r join service_sales s on s.id = r.sale_id
   where r.id = p_id and (r.user_id = (select auth.uid()) or auth.role() = 'service_role')
$$;
create or replace function public.my_report_certificate(p_id uuid) returns bytea
language sql stable security definer set search_path = public as $$
  select certificate from vehicle_reports where id = p_id and user_id = (select auth.uid()) and status = 'ready'
$$;

-- The API's clock says whether a supplier's connected, and Site health reads what's waiting. One paid for that nobody's been
-- there to answer for a day is given back.
create or replace function public.reports_mark(p_ready boolean, p_supplier text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; late record;
begin
  if not coalesce(p_ready, false) then
    for late in select w.id, w.sale_id from vehicle_reports w join service_sales p on p.id = w.sale_id
                 where w.status = 'waiting' and p.paid_at < now() - interval '1 day' order by p.paid_at limit 20 for update of w skip locked
    loop
      update vehicle_reports set status = 'failed', lease_until = null, problem = coalesce(problem, 'No supplier was connected') where id = late.id;
      perform service_refund(late.sale_id, 'The national records couldn''t be read');
    end loop;
  end if;
  v := jsonb_build_object('ready', coalesce(p_ready, false), 'supplier', p_supplier,
    'waiting', (select count(*) from vehicle_reports where status = 'waiting'),
    'oldest', coalesce((select floor(extract(epoch from now() - min(s.paid_at)))::bigint from vehicle_reports r join service_sales s on s.id = r.sale_id where r.status = 'waiting'), 0),
    'done', (select count(*) from vehicle_reports where ready_at > now() - interval '24 hours'),
    'failed', (select count(*) from vehicle_reports r join service_sales s on s.id = r.sale_id where r.status = 'failed' and s.paid_at > now() - interval '24 hours'),
    'problem', (select problem from vehicle_reports where problem is not null and made_at > now() - interval '24 hours' order by made_at desc limit 1));
  insert into health_marks (key, at, value) values ('vehicle_reports', now(), v) on conflict (key) do update set at = excluded.at, value = excluded.value;
  v := v || jsonb_build_object('why_off', reports_why_off());
  update health_marks set value = v where key = 'vehicle_reports';
  return v;
end $$;
-- Kept 7 years, as its sale's record is; one never paid for goes with its sale (services_prune()).
create or replace function public.reports_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from vehicle_reports r using service_sales s where s.id = r.sale_id and s.paid_at < now() - make_interval(years => (report_limits()->>'keepYears')::int);
  get diagnostics n = row_count;
  return n;
end $$;
-- An account that's deleted: its reports go with it (what was paid stays, as every sale's record does).
create or replace function public.reports_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from vehicle_reports where user_id = new.id;
  return null;
end $$;
drop trigger if exists zz_profile_reports_forget on public.profiles;
create trigger zz_profile_reports_forget after update of deleted_at on public.profiles for each row when (new.deleted_at is not null and old.deleted_at is null) execute function reports_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- Our team's page: Admin → Vehicle checks
-- ---------------------------------------------------------------------------------------------------------------------

-- Whether each is on and why not; what the supplier charges us; every price against what its checks cost; what was read
-- this month and last, by what paid for it, and what that cost us; and the latest reports.
create or replace function public.admin_vehicle_checks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_costs jsonb := coalesce((select value from settings where key = 'vehicle_costs'), '{}'::jsonb); v_r numeric := (v_costs->>'records')::numeric; v_o numeric := (v_costs->>'owing')::numeric; v_p numeric := (v_costs->>'report')::numeric;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'checks', jsonb_build_object('on', background_state()->'on', 'owing', background_state()->'owing', 'wanted', coalesce((select (value->>'on')::boolean from settings where key = 'background'), true),
      'off', background_why_off(), 'mark', (select value || jsonb_build_object('at', at) from health_marks where key = 'background')),
    'reports', jsonb_build_object('on', reports_state()->'on', 'wanted', coalesce((select (value->>'on')::boolean from settings where key = 'vehicle_reports'), true),
      'off', reports_why_off(), 'mark', (select value || jsonb_build_object('at', at) from health_marks where key = 'vehicle_reports')),
    'costs', v_costs,
    'prices', (select jsonb_agg(jsonb_build_object('product', c.product, 'name', c.name, 'band', c.band, 'band_words', catalogue_band_words(c.band), 'amount', c.amount, 'needs', c.needs, 'spare', c.spare,
        'covered', c.amount / 1.1 >= c.needs, 'test', c.test)) from vehicle_cover() c),
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(m.f, 'YYYY-MM'), 'reads', m.reads, 'reports', m.reports, 'sold', m.sold) order by m.f desc) from (
      select g.f::date as f,
        (select coalesce(jsonb_agg(jsonb_build_object('why', y.why, 'records', y.r, 'owing', y.o, 'cost', round(y.r * v_r + y.o * v_o, 2)) order by y.r + y.o desc, y.why), '[]'::jsonb) from (
          select coalesce(k.why, 'staff') as why, count(c.records_at) as r, count(c.owing_at) as o from background_checks c left join background_credits k on k.id = c.credit_id
           where c.copied_from is null and coalesce(c.records_at, c.owing_at) >= g.f and coalesce(c.records_at, c.owing_at) < g.t group by 1) y) as reads,
        (select jsonb_build_object('n', count(*), 'cost', round(count(*) * v_p, 2)) from vehicle_reports r where r.ready_at >= g.f and r.ready_at < g.t) as reports,
        (select coalesce(jsonb_agg(jsonb_build_object('kind', z.kind, 'n', z.n, 'refunded', z.back, 'net', z.net) order by z.kind), '[]'::jsonb) from (
          select s.kind, count(*) as n, count(*) filter (where s.status = 'refunded') as back, coalesce(sum(s.amount - s.gst) filter (where s.status = 'paid'), 0) as net
            from service_sales s where s.paid_at >= g.f and s.paid_at < g.t group by 1) z) as sold
        from (select (d::timestamp at time zone 'Australia/Brisbane') as f, ((d + interval '1 month')::timestamp at time zone 'Australia/Brisbane') as t
                from generate_series(date_trunc('month', now() at time zone 'Australia/Brisbane') - interval '1 month', date_trunc('month', now() at time zone 'Australia/Brisbane'), interval '1 month') d) g) m),
    'latest', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'what', r.what, 'status', r.status, 'at', s.paid_at, 'problem', r.problem, 'ref', service_ref(s.id), 'amount', s.amount, 'refunded', s.status = 'refunded',
        'member', jsonb_build_object('id', p.id, 'name', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''))) order by s.paid_at desc), '[]'::jsonb)
      from (select * from vehicle_reports where status <> 'unpaid' order by made_at desc limit 20) r join service_sales s on s.id = r.sale_id join profiles p on p.id = r.user_id),
    'partners', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (select kind, count(*) as n from partners where active and kind in ('inspection', 'mechanic') group by 1) q));
end $$;

-- What the supplier charges us, before GST: the vehicle and police records, a PPSR search and a history report. Nothing
-- typed for one takes it off. p_dry says what would change without changing it: whether checks and reports would still be
-- on, and each price that wouldn't cover them.
create or replace function public.admin_vehicle_costs(p jsonb, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb; v_was jsonb := coalesce((select value from settings where key = 'vehicle_costs'), '{}'::jsonb); k text; n numeric; v_out jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  foreach k in array array['records', 'owing', 'report'] loop
    if coalesce(trim(p->>k), '') = '' then continue; end if;
    if (p->>k) !~ '^[0-9]{1,4}(\.[0-9]{1,4})?$' then raise exception 'vehicle_costs:give each cost in dollars and cents, before GST'; end if;
    n := (p->>k)::numeric;
    if n <= 0 then raise exception 'vehicle_costs:a cost is more than nothing: leave it empty until you know it'; end if;
    v := v || jsonb_build_object(k, n);
  end loop;
  update settings set value = v where key = 'vehicle_costs';
  v_out := jsonb_build_object('costs', v, 'checks', vehicle_covered('checks'), 'report', vehicle_covered('report'),
    'short', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'band_words', catalogue_band_words(c.band), 'amount', c.amount, 'least', ceil(c.needs * 110) / 100, 'test', c.test)), '[]'::jsonb)
                from vehicle_cover() c where c.amount / 1.1 < c.needs));
  if p_dry then update settings set value = v_was where key = 'vehicle_costs'; end if;
  return v_out || jsonb_build_object('dry', coalesce(p_dry, false));
end $$;
create or replace function public.admin_vehicle_switch(p_what text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_what is null or p_what not in ('checks', 'reports') or p_on is null then raise exception 'vehicle_costs:choose what to turn on or off'; end if;
  insert into settings (key, value) values (case p_what when 'checks' then 'background' else 'vehicle_reports' end, jsonb_build_object('on', p_on))
  on conflict (key) do update set value = settings.value || jsonb_build_object('on', p_on);
  return admin_vehicle_checks();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The newest functions, each with only what this changes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_services_clean(p jsonb) returns jsonb
language plpgsql immutable as $$
declare e jsonb; k text; v_link text; v_licence text; v_seen text[] := '{}'; v_out jsonb := '[]'::jsonb;
begin
  if p is null or jsonb_typeof(p) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p) <> 'array' then raise exception 'dealer_services:your services didn''t come through, so try again'; end if;
  for e in select x from jsonb_array_elements(p) x loop
    if jsonb_typeof(e) <> 'object' then raise exception 'dealer_services:your services didn''t come through, so try again'; end if;
    k := e->>'kind';
    if k is null or not (k = any (dealer_service_kinds())) then raise exception 'dealer_services:choose from the services listed'; end if;
    if k = any (v_seen) then raise exception 'dealer_services:each service is listed once'; end if;
    v_seen := v_seen || k;
    v_link := nullif(btrim(coalesce(e->>'link', ''), E' \t\r\n'), '');
    if v_link is not null and char_length(v_link) > 200 then raise exception 'dealer_services:each link is up to 200 characters'; end if;
    if v_link is not null and not dealer_service_link_ok(v_link) then
      raise exception 'dealer_services:start each link with https://, to its page on your own website';
    end if;
    -- a workshop's motor vehicle repairer licence (migration 160)
    v_licence := case when k = 'workshop' then nullif(btrim(regexp_replace(coalesce(e->>'licence', ''), '\s+', ' ', 'g')), '') end;
    if v_licence is not null and not repair_licence_ok(v_licence) then raise exception 'dealer_services:check your repairer licence number: it has a number in it, and it''s up to 60 characters'; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', k, 'link', v_link) || case when v_licence is not null then jsonb_build_object('licence', v_licence) else '{}'::jsonb end);
  end loop;
  return (select coalesce(jsonb_agg(x order by array_position(dealer_service_kinds(), x->>'kind')), '[]'::jsonb) from jsonb_array_elements(v_out) x);
end $$;

create or replace function public.store_services_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; v jsonb;
begin
  v := dealer_services_clean(p->'services');
  select * into s from stores where owner_id = dealer_owner() for update;
  if s.state = any (repair_licence_states()) and v @> '[{"kind": "workshop"}]' and not exists (select 1 from jsonb_array_elements(v) x where x->>'kind' = 'workshop' and x ? 'licence') then
    raise exception 'dealer_services:a workshop in % shows its motor vehicle repairer licence number, so add yours', ship_place(s.state);
  end if;
  if coalesce(s.services, '[]'::jsonb) = v then return store_services(); end if;
  update stores set services = v, updated_at = now() where id = s.id;
  perform store_activity_add(s.id, auth.uid(), 'services', jsonb_build_object('count', jsonb_array_length(v)));
  return store_services();
end $$;

create or replace function public.store_services() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v_plan text;
begin
  perform dealer_need('settings');
  select * into s from stores where owner_id = dealer_owner();
  select coalesce(p.plan, 'store') into v_plan from store_private p where p.store_id = s.id;
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s), 'colour', s.colour, 'state', s.state),
    'branded', store_branded(s.id), 'plan', coalesce(v_plan, 'store'), 'levels', to_jsonb(branded_levels()),
    'services', coalesce(s.services, '[]'::jsonb));
end $$;

create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"],
    "reports": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "balances": ["finance"], "money": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "health": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
$$;

create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page', 'ad_served', 'lot_background', 'lot_ratings', 'lot_report']
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['repair_licence_states()', 'repair_licence_ok(text)', 'workshops_near(text, text)', 'workshops_any()', 'report_limits()', 'reports_state()', 'reports_why_off()', 'lot_report(bigint)',
      'report_start(jsonb)', 'service_deliver(service_sales)', 'report_take(int, uuid)', 'vehicle_listings(text, text, text)', 'report_record(uuid, jsonb, bytea)', 'my_reports()', 'my_report(uuid)',
      'my_report_certificate(uuid)', 'reports_mark(boolean, text)', 'reports_prune()', 'reports_forget()', 'admin_vehicle_checks()', 'admin_vehicle_costs(jsonb, boolean)', 'admin_vehicle_switch(text, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- what one costs on a listing is anyone's to read
  grant execute on function public.lot_report(bigint) to anon, authenticated;
  -- a member's own, or our team's, checked inside
  foreach f in array array['report_start(jsonb)', 'my_reports()', 'my_report(uuid)', 'my_report_certificate(uuid)', 'admin_vehicle_checks()', 'admin_vehicle_costs(jsonb, boolean)', 'admin_vehicle_switch(text, boolean)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
