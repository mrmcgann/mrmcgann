-- =====================================================================================================================
-- Migration 79: enquiry forms and the automatic reply (register section 33; docs/ecosystem-plan.md, stage 2)
--
-- Rory (20 December 2026, "Next" after the leads inbox). These copy Trade Me Motors' features for dealers:
--  - "Arrange a viewing": a buyer asks for a day and time that suits them. The dealer chooses whether to show the form
--    and what the form says. The dealer gets the request by email and in the leads inbox. Nothing is booked until the
--    dealer replies to confirm.
--  - the trade-in form: the buyer says what they'd trade in (year, make, model, kilometres, rego). The dealer turns the
--    form on or off.
--  - DealerBase's Email Auto Response: the moment a buyer emails, they get the dealer's own message. It is one message
--    while the business is open and another while it's closed, going by its opening hours. It is filled with the
--    buyer's first name and the listing, signed with the dealer's details. A reply to it goes to the dealer.
--  - every "Email the seller" (Trade Me's API: EnquiryType, CopyToSelf) can send the member a copy, and adds the listing
--    to their watchlist.
-- Only a business with a store on show gets the forms and the reply, and only on its asking-price listings (its inbox
-- keeps every email, on show or not, as migration 78 does). A store's opening hours are shown on its page, and its times
-- are its own state's clock. An automatic reply goes by email only, at most one a day from each business to each buyer.
-- It carries the opt-out link (kind dealer_reply). A buyer can turn these replies off in their alert settings.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A store's opening hours and forms (public: its page and listings show them), and its automatic reply (its own)
-- ---------------------------------------------------------------------------------------------------------------------
-- The opening hours: { "mon": ["08:30", "17:30"], …, "sun": null }, on the half hour, opening before closing; a day left out or
-- null is closed
create or replace function public.store_hours_ok(h jsonb) returns boolean
language sql immutable as $$
  select h is null or (jsonb_typeof(h) = 'object' and not exists (
    select 1 from jsonb_each(h) e
     where e.key not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
        or not (jsonb_typeof(e.value) = 'null'
                or (jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) = 2
                    and jsonb_typeof(e.value->0) = 'string' and jsonb_typeof(e.value->1) = 'string'
                    and (e.value->>0) ~ '^([01][0-9]|2[0-3]):(00|30)$' and (e.value->>1) ~ '^([01][0-9]|2[0-3]):(00|30)$'
                    and (e.value->>0) < (e.value->>1)))))
$$;

alter table public.stores add column if not exists hours jsonb;
alter table public.stores add column if not exists viewings boolean not null default false;
alter table public.stores add column if not exists viewing_note text;
alter table public.stores add column if not exists trade_ins boolean not null default false;
alter table public.stores drop constraint if exists stores_hours_shape;
alter table public.stores add constraint stores_hours_shape check (store_hours_ok(hours));
alter table public.stores drop constraint if exists stores_viewing_note;
alter table public.stores add constraint stores_viewing_note check (viewing_note is null or char_length(viewing_note) <= 300);

alter table public.store_private add column if not exists reply_on boolean not null default false;
alter table public.store_private add column if not exists reply_name text check (reply_name is null or char_length(reply_name) <= 60);
alter table public.store_private add column if not exists reply_email text check (reply_email is null or char_length(reply_email) <= 254);
alter table public.store_private add column if not exists reply_subject text check (reply_subject is null or char_length(reply_subject) <= 150);
alter table public.store_private add column if not exists reply_open text check (reply_open is null or char_length(reply_open) <= 1500);
alter table public.store_private add column if not exists reply_closed text check (reply_closed is null or char_length(reply_closed) <= 1500);

-- Each state's clock by its city, as ZONE in src/lib/listingPlans.ts names it ("Melbourne time")
create or replace function public.state_zone_name(p_state text) returns text
language sql immutable as $$
  select case upper(coalesce(p_state, '')) when 'NSW' then 'Sydney' when 'ACT' then 'Canberra' when 'VIC' then 'Melbourne' when 'TAS' then 'Hobart'
    when 'SA' then 'Adelaide' when 'NT' then 'Darwin' when 'WA' then 'Perth' else 'Brisbane' end
$$;

-- The day's key in the hours (Monday is 1)
create or replace function public.store_day_key(p_day date) returns text
language sql immutable as $$
  select (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow from p_day)::int]
$$;

-- The days and times a buyer can ask to see something: the store's opening hours over the next 14 days (today first), on its own
-- clock, each half hour from opening to the last half hour before closing, from an hour ahead. [{ day: "2027-01-02", times: ["09:00", …] }]
create or replace function public.store_viewing_days(p_hours jsonb, p_state text, p_now timestamptz default now()) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_local timestamp := p_now at time zone state_tz(p_state); v_from timestamp := v_local + interval '60 minutes';
  d date; k text; t time; v_close time; v_times jsonb; v_out jsonb := '[]'::jsonb;
begin
  if p_hours is null or not store_hours_ok(p_hours) then return v_out; end if;
  for i in 0..13 loop
    d := v_local::date + i;
    k := store_day_key(d);
    if jsonb_typeof(p_hours->k) is distinct from 'array' then continue; end if;
    t := (p_hours->k->>0)::time;
    v_close := (p_hours->k->>1)::time;
    v_times := '[]'::jsonb;
    while t < v_close loop
      if d + t >= v_from then v_times := v_times || to_jsonb(to_char(t, 'HH24:MI')); end if;
      t := t + interval '30 minutes';
    end loop;
    if jsonb_array_length(v_times) > 0 then v_out := v_out || jsonb_build_array(jsonb_build_object('day', to_char(d, 'YYYY-MM-DD'), 'times', v_times)); end if;
  end loop;
  return v_out;
end $$;

-- The time asked for, if the store offers it. That means on the half hour, while it's open, from today to 13 days on,
-- and at least half an hour ahead: a little less than it offers, so a time picked a minute before still counts. Null if not.
create or replace function public.store_viewing_at(p_hours jsonb, p_state text, p_day text, p_time text, p_now timestamptz default now()) returns timestamptz
language plpgsql stable set search_path = public as $$
declare v_tz text := state_tz(p_state); v_local timestamp := p_now at time zone v_tz; d date; t time; k text;
begin
  if p_hours is null or not store_hours_ok(p_hours) or coalesce(p_day, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or coalesce(p_time, '') !~ '^([01][0-9]|2[0-3]):(00|30)$' then return null; end if;
  begin d := p_day::date; exception when others then return null; end;
  t := p_time::time;
  if d < v_local::date or d > v_local::date + 13 then return null; end if;
  k := store_day_key(d);
  if jsonb_typeof(p_hours->k) is distinct from 'array' then return null; end if;
  if t < (p_hours->k->>0)::time or t >= (p_hours->k->>1)::time then return null; end if;
  if d + t < v_local + interval '30 minutes' then return null; end if;
  return (d + t) at time zone v_tz;
end $$;

-- Whether the store is open now by its hours (no hours: open, so its open message goes)
create or replace function public.store_open_now(p_hours jsonb, p_state text, p_now timestamptz default now()) returns boolean
language plpgsql stable set search_path = public as $$
declare v_local timestamp := p_now at time zone state_tz(p_state); k text := store_day_key(v_local::date);
begin
  if p_hours is null or not store_hours_ok(p_hours) then return true; end if;
  if jsonb_typeof(p_hours->k) is distinct from 'array' then return false; end if;
  return v_local::time >= (p_hours->k->>0)::time and v_local::time < (p_hours->k->>1)::time;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Beside a listing: the seller's store gains its forms (an asking-price listing that's on, while the store is on show)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_seller_card(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when l.id is null or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null
              or l.status not in ('live', 'referred', 'offers', 'sold', 'passed') then null
    else jsonb_build_object('name', n.name, 'since', p.created_at, 'id_verified', p.id_status = 'verified', 'business', l.seller_type = 'business',
      'summary', feedback_summary(l.seller_id),
      'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'logo_path', s.logo_path, 'colour', s.colour, 'licence', s.licence,
                    'forms', case when l.status = 'live' and l.method = 'classified' and ((s.viewings and s.hours is not null) or s.trade_ins) then
                      jsonb_build_object('viewing', s.viewings and s.hours is not null, 'note', case when s.viewings then s.viewing_note end,
                        'trade_in', s.trade_ins, 'state', coalesce(s.state, l.state),
                        'days', case when s.viewings and s.hours is not null then store_viewing_days(s.hours, coalesce(s.state, l.state)) else '[]'::jsonb end)
                    end)
                  from stores s where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What each enquiry is, and what the seller and the inbox get
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lot_enquiries add column if not exists kind text not null default 'general';
alter table public.lot_enquiries drop constraint if exists lot_enquiries_kind;
alter table public.lot_enquiries add constraint lot_enquiries_kind check (kind in ('general', 'viewing', 'trade_in'));

alter table public.dealer_leads add column if not exists kind text not null default 'general';
alter table public.dealer_leads drop constraint if exists dealer_leads_kind;
alter table public.dealer_leads add constraint dealer_leads_kind check (kind in ('general', 'viewing', 'trade_in'));
alter table public.dealer_leads add column if not exists viewing_at timestamptz;
alter table public.dealer_leads add column if not exists viewing_state text check (viewing_state is null or viewing_state in ('QLD','NSW','VIC','WA','SA','TAS','ACT','NT'));
alter table public.dealer_leads add column if not exists trade_in jsonb check (trade_in is null or jsonb_typeof(trade_in) = 'object');
alter table public.dealer_leads add column if not exists phone text check (phone is null or char_length(phone) <= 20);
-- when the business's automatic reply went to the buyer
alter table public.dealer_leads add column if not exists replied_at timestamptz;
create index if not exists dealer_leads_store_kind on public.dealer_leads (store_id, kind, id desc);

-- What would be traded in, checked: { year, make, model, km?, rego? }
create or replace function public.enquiry_trade_clean(p jsonb) returns jsonb
language plpgsql stable as $$
declare v_year int; v_make text; v_model text; v_km int; v_rego text;
  v_this int := extract(year from (now() at time zone 'Australia/Brisbane'))::int;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'enquiry_trade:say what you''d trade in: its year, make and model'; end if;
  if btrim(coalesce(p->>'year', '')) !~ '^[0-9]{4}$' then raise exception 'enquiry_trade:the year is four numbers, like 2015'; end if;
  v_year := btrim(p->>'year')::int;
  if v_year < 1900 or v_year > v_this + 1 then raise exception 'enquiry_trade:the year is four numbers, like 2015'; end if;
  v_make := btrim(regexp_replace(coalesce(p->>'make', ''), '\s+', ' ', 'g'));
  v_model := btrim(regexp_replace(coalesce(p->>'model', ''), '\s+', ' ', 'g'));
  if v_make = '' or v_model = '' then raise exception 'enquiry_trade:say what you''d trade in: its make and model'; end if;
  if char_length(v_make) > 40 or char_length(v_model) > 60 then raise exception 'enquiry_trade:a make is up to 40 characters, and a model up to 60'; end if;
  if coalesce(btrim(p->>'km'), '') <> '' then
    if btrim(p->>'km') !~ '^[0-9]{1,7}$' then raise exception 'enquiry_trade:the kilometres are a whole number, up to 3,000,000'; end if;
    v_km := btrim(p->>'km')::int;
    if v_km > 3000000 then raise exception 'enquiry_trade:the kilometres are a whole number, up to 3,000,000'; end if;
  end if;
  v_rego := upper(btrim(regexp_replace(coalesce(p->>'rego', ''), '\s+', ' ', 'g')));
  if v_rego <> '' and v_rego !~ '^[A-Z0-9][A-Z0-9 -]{0,9}$' then raise exception 'enquiry_trade:a rego is letters and numbers, up to 10'; end if;
  return jsonb_strip_nulls(jsonb_build_object('year', v_year, 'make', v_make, 'model', v_model, 'km', v_km, 'rego', nullif(v_rego, '')));
end $$;

-- What would be traded in, in words: "2015 Toyota Corolla", then its kilometres and rego, a line each
create or replace function public.enquiry_trade_lines(t jsonb) returns text
language sql immutable as $$
  select concat_ws(E'\n', concat_ws(' ', t->>'year', t->>'make', t->>'model'),
    case when t ? 'km' then 'Kilometres: ' || to_char((t->>'km')::int, 'FM9,999,990') end,
    case when t ? 'rego' then 'Rego: ' || (t->>'rego') end)
$$;

-- The seller's email (and notification). An email about the listing is word for word as it was (enquiry_text(),
-- migration 64). A viewing request says when, and that nothing is booked until they confirm. A trade-in says what. The
-- buyer's mobile is added when they chose to send it.
create or replace function public.enquiry_mail(p_kind text, p_first text, p_handle text, p_email text, p_phone text, p_title text, p_lot bigint,
  p_message text, p_when text, p_trade jsonb) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(trim(p_first), ''), 'A member') || case when coalesce(p_handle, '') <> '' then ' (' || p_handle || ')' else '' end
    || case p_kind
         when 'viewing' then ' would like to see your ' || p_title || ' (listing ' || p_lot || ') on ' || p_when || '. It isn''t booked until you reply to confirm the time, or suggest another.'
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         when 'trade_in' then ' would like to trade in something for your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || enquiry_trade_lines(p_trade)
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         else ' sent you a message about your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || p_message end
    || case when coalesce(p_phone, '') <> '' then E'\n\n' || 'Their mobile: ' || p_phone else '' end
    || E'\n\n' || 'Reply to this email to answer: it goes straight to ' || p_email || ', and Tyrebiter doesn''t see it. '
    || 'Meet somewhere safe to show it, and hand it over only once the money is in your account.'
$$;

-- The seller's email's title, by what it's about
create or replace function public.enquiry_title(p_kind text, p_title text) returns text
language sql immutable as $$
  select case p_kind when 'viewing' then 'Viewing request: ' when 'trade_in' then 'Trade-in enquiry: ' else 'Message about your ' end || p_title
$$;

-- When a viewing is asked for, in words on the store's clock: "Saturday 2 January at 10:30 am (Melbourne time)"
create or replace function public.enquiry_when(p_at timestamptz, p_state text) returns text
language sql stable set search_path = public as $$
  select to_char(p_at at time zone state_tz(p_state), 'FMDay FMDD FMMonth') || ' at ' || to_char(p_at at time zone state_tz(p_state), 'FMHH12:MI am')
    || ' (' || state_zone_name(p_state) || ' time)'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The automatic reply: the business's words filled in, signed with its details
-- ---------------------------------------------------------------------------------------------------------------------
-- The words filled in, in this order (word for word with fillReply() in src/lib/dealerWords.ts)
create or replace function public.dealer_reply_fill(p_text text, p_vars jsonb) returns text
language sql immutable as $$
  select replace(replace(replace(replace(replace(replace(coalesce(p_text, ''),
    '{first_name}', coalesce(p_vars->>'first_name', '')), '{listing}', coalesce(p_vars->>'listing', '')),
    '{year}', coalesce(p_vars->>'year', '')), '{make}', coalesce(p_vars->>'make', '')),
    '{model}', coalesce(p_vars->>'model', '')), '{dealer}', coalesce(p_vars->>'dealer', ''))
$$;

-- The whole reply: the business's message, its signature (who, the business, its phone, where, its website), and what it is
-- (word for word with replyBody() in src/lib/dealerWords.ts)
create or replace function public.dealer_reply_body(p_message text, p_name text, p_store text, p_phone text, p_suburb text, p_state text,
  p_website text, p_title text) returns text
language sql immutable as $$
  select btrim(coalesce(p_message, ''), E' \t\n') || E'\n\n'
    || concat_ws(E'\n', coalesce(nullif(btrim(coalesce(p_name, '')), ''), p_store),
         case when nullif(btrim(coalesce(p_name, '')), '') is not null and btrim(p_name) <> p_store then p_store end,
         nullif(btrim(coalesce(p_phone, '')), ''),
         nullif(concat_ws(', ', nullif(btrim(coalesce(p_suburb, '')), ''), nullif(btrim(coalesce(p_state, '')), '')), ''),
         nullif(btrim(coalesce(p_website, '')), ''))
    || E'\n\n' || 'This is an automatic reply from ' || p_store || ' to your email about their ' || p_title
    || ' on Tyrebiter. Reply to this email to reach them.'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. "Email the seller", Trade Me's way: what it's about, a copy to the member if they ask, and on their watchlist
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.send_enquiry(bigint, text);
create or replace function public.send_enquiry(p_lot bigint, p_message text, p_kind text default 'general', p_viewing jsonb default null,
  p_trade jsonb default null, p_phone boolean default false, p_copy boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; p record; v_handle text; v_id bigint; s stores%rowtype; sp store_private%rowtype;
  v_kind text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'general');
  v_msg text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
  v_state text; v_at timestamptz; v_when text; v_trade jsonb; v_phone text; v_lead bigint; v_reply_to text; v_vars jsonb; v_n int;
  v_watched boolean := false; v_replied boolean := false; v_live boolean := false;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select coalesce(nullif(pr.email, ''), u.email) email, pr.first_name, pr.suspended, pr.mobile, pr.mobile_verified, pr.notify into p
    from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  if not found or p.suspended then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' then
    raise exception 'enquiry_closed:it isn''t listed with an asking price now, so it can''t be emailed about';
  end if;
  if l.seller_id = v_uid then raise exception 'enquiry_own:it''s your own listing'; end if;
  if v_kind not in ('general', 'viewing', 'trade_in') then raise exception 'enquiry_kind:choose what your email is about'; end if;
  -- the seller's store: its inbox, whether it's on show or not; its forms and its automatic reply only while it is
  select st.* into s from stores st where st.owner_id = l.seller_id;
  v_live := s.id is not null and store_live(s);
  v_state := coalesce(s.state, l.state);
  if v_kind = 'viewing' then
    if not v_live or not s.viewings or s.hours is null then
      raise exception 'enquiry_form:the seller doesn''t take viewing requests here. Email them instead';
    end if;
    v_at := store_viewing_at(s.hours, v_state, p_viewing->>'day', p_viewing->>'time');
    if v_at is null then raise exception 'enquiry_time:that time isn''t one they offer now. Choose another'; end if;
    v_when := enquiry_when(v_at, v_state);
  elsif v_kind = 'trade_in' then
    if not v_live or not s.trade_ins then raise exception 'enquiry_form:the seller doesn''t take trade-ins here. Email them instead'; end if;
    v_trade := enquiry_trade_clean(p_trade);
  elsif char_length(v_msg) < 10 then raise exception 'enquiry_short:write a little more (at least 10 characters)';
  end if;
  if char_length(v_msg) > 2000 then raise exception 'enquiry_long:a message is up to 2,000 characters'; end if;
  if coalesce(p.email, '') = '' then raise exception 'enquiry_email:add your email address to your account first'; end if;
  if coalesce(p_phone, false) then
    if coalesce(p.mobile, '') = '' or not coalesce(p.mobile_verified, false) then
      raise exception 'enquiry_phone:check your mobile number on your account first, or send it without your number';
    end if;
    v_phone := regexp_replace(p.mobile, '^(04[0-9]{2})([0-9]{3})([0-9]{3})$', '\1 \2 \3');
  end if;
  if (select count(*) from lot_enquiries where lot_id = p_lot and buyer_id = v_uid and created_at > now() - interval '1 day') >= 3
     or not hit_rate_limit('enquiry:' || v_uid, 10, 3600) or not hit_rate_limit('enquiry-day:' || v_uid, 30, 86400) then
    raise exception 'enquiry_limit:that''s a lot of messages for now. Wait for the seller''s reply, or try again tomorrow';
  end if;
  insert into lot_enquiries (lot_id, buyer_id, kind) values (p_lot, v_uid, v_kind) returning id into v_id;
  select name into v_handle from member_names where user_id = v_uid;
  perform queue_notice(l.seller_id, 'seller', enquiry_title(v_kind, l.title),
    enquiry_mail(v_kind, p.first_name, v_handle, p.email, v_phone, l.title, l.id, v_msg, v_when, v_trade),
    '/lot/' || l.id, 'enquiry:' || v_id, jsonb_build_object('reply_to', p.email));
  -- a business's inbox keeps it as the email has it (migration 78), with what it's about
  if s.id is not null then
    insert into dealer_leads (store_id, seller_id, lot_id, enquiry_id, buyer_id, first_name, handle, email, message, title, stock_ref,
                              kind, viewing_at, viewing_state, trade_in, phone)
    values (s.id, l.seller_id, l.id, v_id, v_uid, left(nullif(btrim(coalesce(p.first_name, '')), ''), 100), left(v_handle, 40), left(p.email, 254),
            v_msg, left(l.title, 200), l.stock_ref, v_kind, v_at, case when v_at is not null then v_state end, v_trade, v_phone)
    returning id into v_lead;
    -- its automatic reply, while its store is on show: by email only, at most one a day to each buyer, unless they've turned these off
    select * into sp from store_private where store_id = s.id;
    if v_live and coalesce(sp.reply_on, false) and coalesce(sp.reply_subject, '') <> '' and coalesce(sp.reply_open, '') <> ''
       and coalesce((p.notify->'dealer_reply'->>'email')::boolean, true) then
      select coalesce(nullif(sp.reply_email, ''), nullif(pr.email, ''), u.email) into v_reply_to
        from profiles pr left join auth.users u on u.id = pr.id where pr.id = l.seller_id;
      v_vars := jsonb_build_object('first_name', coalesce(nullif(btrim(coalesce(p.first_name, '')), ''), 'there'), 'listing', l.title,
        'year', coalesce(l.year::text, ''), 'make', coalesce(l.make, ''), 'model', coalesce(l.model, ''), 'dealer', s.name);
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, meta)
      values (v_uid, 'email', p.email, 'dealer_reply', left(dealer_reply_fill(sp.reply_subject, v_vars), 200),
        dealer_reply_body(dealer_reply_fill(case when not store_open_now(s.hours, v_state) and coalesce(sp.reply_closed, '') <> '' then sp.reply_closed
                                                 else sp.reply_open end, v_vars),
                          sp.reply_name, s.name, s.phone, s.suburb, s.state, s.website, l.title),
        '/lot/' || l.id,
        'dealer-reply:' || s.id || ':' || v_uid || ':' || to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM-DD') || ':email', 5,
        jsonb_strip_nulls(jsonb_build_object('reply_to', v_reply_to, 'from_name', s.name)))
      on conflict (dedupe_key) do nothing;
      get diagnostics v_n = row_count;
      if v_n > 0 then
        update dealer_leads set replied_at = now() where id = v_lead;
        v_replied := true;
      end if;
    end if;
  end if;
  -- a copy to the member, when they asked for one (only by email: it's theirs)
  if coalesce(p_copy, false) then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    values (v_uid, 'email', p.email, 'account', 'Your email about the ' || l.title,
      'A copy of what you sent ' || coalesce(case when v_live then s.name end, 'the seller') || ' about the ' || l.title || ' (listing ' || l.id || '):' || E'\n\n'
        || case v_kind when 'viewing' then 'You asked to see it on ' || v_when || '. It isn''t booked until they reply to confirm.' || E'\n\n'
                       when 'trade_in' then 'You asked about trading in:' || E'\n' || enquiry_trade_lines(v_trade) || E'\n\n' else '' end
        || case when v_msg <> '' then v_msg || E'\n\n' else '' end
        || case when v_phone is not null then 'Your mobile went with it: ' || v_phone || E'\n\n' else '' end
        || 'They reply to your email. Tyrebiter doesn''t see their reply.',
      '/lot/' || l.id, 'enquiry-copy:' || v_id || ':email', 1);
  end if;
  -- on the member's watchlist, as Trade Me does
  insert into watchlist (user_id, lot_id) values (v_uid, l.id) on conflict do nothing;
  get diagnostics v_n = row_count;
  v_watched := v_n > 0;
  return jsonb_build_object('ok', true, 'watched', v_watched, 'replied', v_replied);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The business's settings: its opening hours, its forms and its automatic reply
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_forms() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); s stores%rowtype; sp store_private%rowtype; v_email text;
begin
  select * into s from stores where owner_id = v_uid;
  select * into sp from store_private where store_id = s.id;
  select coalesce(nullif(pr.email, ''), u.email) into v_email from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'state', s.state, 'live', store_live(s), 'phone', s.phone, 'suburb', s.suburb,
               'website', s.website),
    'hours', s.hours, 'viewings', s.viewings, 'viewing_note', s.viewing_note, 'trade_ins', s.trade_ins,
    'reply', jsonb_build_object('on', coalesce(sp.reply_on, false), 'name', sp.reply_name, 'email', sp.reply_email, 'subject', sp.reply_subject,
               'open', sp.reply_open, 'closed', sp.reply_closed),
    'email', v_email);
end $$;

-- The words a reply can use; anything else in braces is a mistake ("{frist_name}")
create or replace function public.dealer_reply_bad_word(p_text text) returns text
language sql immutable as $$
  select (select m[1] from regexp_matches(coalesce(p_text, ''), '\{([^{}]*)\}', 'g') m
           where m[1] not in ('first_name', 'listing', 'year', 'make', 'model', 'dealer') limit 1)
$$;

-- Saved together: { hours, viewings, viewing_note, trade_ins, reply: { on, name, email, subject, open, closed } }
create or replace function public.store_forms_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); s stores%rowtype; v_hours jsonb := p->'hours'; r jsonb := coalesce(p->'reply', '{}'::jsonb);
  v_viewings boolean := coalesce(p->'viewings' = 'true'::jsonb, false); v_trade boolean := coalesce(p->'trade_ins' = 'true'::jsonb, false);
  v_note text := nullif(btrim(coalesce(p->>'viewing_note', '')), '');
  v_on boolean := coalesce(r->'on' = 'true'::jsonb, false);
  v_name text := nullif(btrim(coalesce(r->>'name', '')), ''); v_email text := nullif(lower(btrim(coalesce(r->>'email', ''))), '');
  v_subject text := nullif(btrim(coalesce(r->>'subject', '')), ''); v_open text := nullif(btrim(replace(coalesce(r->>'open', ''), E'\r', ''), E' \t\n'), '');
  v_closed text := nullif(btrim(replace(coalesce(r->>'closed', ''), E'\r', ''), E' \t\n'), ''); v_bad text;
begin
  select * into s from stores where owner_id = v_uid for update;
  if jsonb_typeof(v_hours) = 'null' then v_hours := null; end if;
  if not store_hours_ok(v_hours) then raise exception 'store_forms:each day''s hours open before they close, on the hour or half hour'; end if;
  if v_hours is not null and not exists (select 1 from jsonb_each(v_hours) e where jsonb_typeof(e.value) = 'array') then v_hours := null; end if;
  if v_viewings and v_hours is null then raise exception 'store_forms:add your opening hours first: buyers choose a time from them'; end if;
  if char_length(coalesce(v_note, '')) > 300 then raise exception 'store_forms:what buyers see on the viewing form is up to 300 characters'; end if;
  if char_length(coalesce(v_name, '')) > 60 then raise exception 'store_forms:the name it''s from is up to 60 characters'; end if;
  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') then
    raise exception 'store_forms:the email address replies go to isn''t right';
  end if;
  if char_length(coalesce(v_subject, '')) > 150 then raise exception 'store_forms:the subject is up to 150 characters'; end if;
  if char_length(coalesce(v_open, '')) > 1500 or char_length(coalesce(v_closed, '')) > 1500 then raise exception 'store_forms:each message is up to 1,500 characters'; end if;
  if v_on and (v_subject is null or v_open is null) then raise exception 'store_forms:give your automatic reply a subject and a message'; end if;
  v_bad := coalesce(dealer_reply_bad_word(v_subject), dealer_reply_bad_word(v_open), dealer_reply_bad_word(v_closed));
  if v_bad is not null then
    raise exception 'store_forms:{%} isn''t one we fill in. Use {first_name}, {listing}, {year}, {make}, {model} or {dealer}', v_bad;
  end if;
  update stores set hours = v_hours, viewings = v_viewings, viewing_note = v_note, trade_ins = v_trade, updated_at = now() where id = s.id;
  insert into store_private (store_id, reply_on, reply_name, reply_email, reply_subject, reply_open, reply_closed)
  values (s.id, v_on, v_name, v_email, v_subject, v_open, v_closed)
  on conflict (store_id) do update set reply_on = excluded.reply_on, reply_name = excluded.reply_name, reply_email = excluded.reply_email,
    reply_subject = excluded.reply_subject, reply_open = excluded.reply_open, reply_closed = excluded.reply_closed;
  return store_forms();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The inbox, with what each email is about (migration 78's, now with the kinds)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_lead_line(d public.dealer_leads) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.id, 'lot', d.lot_id, 'title', d.title, 'stock_ref', d.stock_ref, 'first_name', d.first_name, 'handle', d.handle,
    'email', d.email, 'preview', left(btrim(regexp_replace(d.message, '\s+', ' ', 'g')), 160), 'status', d.status, 'read', d.read_at is not null,
    'noted', d.note is not null, 'deleted', d.deleted_at is not null, 'at', d.created_at,
    'kind', d.kind, 'viewing_at', d.viewing_at, 'viewing_state', d.viewing_state, 'trade_in', d.trade_in)
$$;

drop function if exists public.dealer_inbox(text, text, bigint, int);
create or replace function public.dealer_inbox(p_status text default null, p_kind text default null, p_q text default null, p_before bigint default null,
  p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := lower(left(nullif(btrim(coalesce(p_q, '')), ''), 100)); v_rows jsonb; v_n int;
begin
  if p_status is not null and p_status not in ('new', 'contacted', 'sold', 'lost') then raise exception 'lead_status'; end if;
  if p_kind is not null and p_kind not in ('general', 'viewing', 'trade_in') then raise exception 'inbox_kind'; end if;
  select id into v_store from stores where owner_id = v_uid;
  select coalesce(jsonb_agg(dealer_lead_line(f.d) order by (f.d).id desc), '[]'::jsonb), count(*) into v_rows, v_n
    from (select d from dealer_leads d
           where d.store_id = v_store and (p_status is null or d.status = p_status) and (p_kind is null or d.kind = p_kind)
             and (p_before is null or d.id < p_before)
             and (v_q is null or (v_q ~ '^[0-9]{1,15}$' and d.lot_id = v_q::bigint)
                  or position(v_q in lower(concat_ws(' ', d.first_name, d.handle, d.email, d.title, d.stock_ref, d.message,
                                                     d.trade_in->>'make', d.trade_in->>'model', d.trade_in->>'rego'))) > 0)
           order by d.id desc limit v_lim + 1) f;
  if v_n > v_lim then v_rows := v_rows - v_lim; end if;
  return jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'new', count(*) filter (where status = 'new'),
                 'contacted', count(*) filter (where status = 'contacted'), 'sold', count(*) filter (where status = 'sold'),
                 'lost', count(*) filter (where status = 'lost'))
                 from dealer_leads where store_id = v_store and (p_kind is null or kind = p_kind)),
    'kinds', (select jsonb_build_object('general', count(*) filter (where kind = 'general'), 'viewing', count(*) filter (where kind = 'viewing'),
                 'trade_in', count(*) filter (where kind = 'trade_in'))
                 from dealer_leads where store_id = v_store),
    'questions', (select count(*) from lot_questions q join lots l on l.id = q.lot_id where l.seller_id = v_uid and q.status = 'open'),
    'leads', v_rows, 'more', v_n > v_lim);
end $$;

create or replace function public.dealer_lead(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); d dealer_leads%rowtype;
begin
  select * into d from dealer_leads where id = p_id and seller_id = v_uid and store_id = (select id from stores where owner_id = v_uid);
  if not found then raise exception 'lead_gone'; end if;
  if d.read_at is null then update dealer_leads set read_at = now() where id = d.id returning * into d; end if;
  return dealer_lead_line(d) || jsonb_build_object('message', d.message, 'note', d.note, 'read_at', d.read_at, 'contacted_at', d.contacted_at,
    'status_at', d.status_at, 'phone', d.phone, 'replied_at', d.replied_at,
    'listing', (select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'price', dealer_price_of(l),
                  'stock_ref', l.stock_ref, 'cover_path', l.cover_path)
                  from lots l where l.id = d.lot_id and l.seller_id = v_uid),
    'others', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'status', o.status, 'kind', o.kind, 'at', o.created_at) order by o.id desc)
                  from (select id, title, status, kind, created_at from dealer_leads
                         where store_id = d.store_id and buyer_id = d.buyer_id and id <> d.id order by id desc limit 10) o), '[]'::jsonb));
end $$;

-- The inbox as a spreadsheet, with what each is about, when a viewing was asked for, the trade-in and the mobile
create or replace function public.dealer_leads_csv() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint;
begin
  select id into v_store from stores where owner_id = v_uid;
  return jsonb_build_object(
    'name', 'tyrebiter-leads-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Received', 'About', 'Listing', 'Stock number', 'Title', 'Name', 'Member name', 'Email', 'Mobile', 'Message',
                              'Viewing asked for', 'Trade-in', 'Status', 'Note'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        to_char(d.created_at at time zone 'Australia/Brisbane', 'YYYY-MM-DD HH24:MI'),
        case d.kind when 'viewing' then 'Viewing' when 'trade_in' then 'Trade-in' else 'Email' end,
        coalesce(d.lot_id::text, ''), coalesce(d.stock_ref, ''), d.title,
        case when d.deleted_at is not null then 'Deleted member' else coalesce(d.first_name, '') end, coalesce(d.handle, ''), coalesce(d.email, ''),
        coalesce(d.phone, ''), d.message,
        case when d.viewing_at is not null then to_char(d.viewing_at at time zone state_tz(d.viewing_state), 'YYYY-MM-DD HH24:MI') || ' '
          || state_zone_name(d.viewing_state) || ' time' else '' end,
        case when d.trade_in is not null then replace(enquiry_trade_lines(d.trade_in), E'\n', ', ') else '' end,
        case d.status when 'new' then 'New' when 'contacted' then 'Contacted' when 'sold' then 'Sold' else 'No sale' end, coalesce(d.note, ''))
        order by d.id desc) from dealer_leads d where d.store_id = v_store), '[]'::jsonb));
end $$;

-- A buyer who deleted their account: their details, words, mobile and trade-in come out of every inbox (migration 78's,
-- with this migration's columns)
create or replace function public.dealer_leads_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update dealer_leads set first_name = null, handle = null, email = null, message = '', phone = null, trade_in = null, deleted_at = now(), updated_at = now()
   where buyer_id = new.id and deleted_at is null;
  delete from dealer_leads where seller_id = new.id;
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.store_hours_ok(jsonb) from public, anon;
grant execute on function public.store_hours_ok(jsonb) to authenticated, service_role;
revoke all on function public.state_zone_name(text) from public, anon;
grant execute on function public.state_zone_name(text) to authenticated, service_role;
revoke all on function public.store_day_key(date) from public, anon;
grant execute on function public.store_day_key(date) to authenticated, service_role;
revoke all on function public.store_viewing_days(jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.store_viewing_days(jsonb, text, timestamptz) to service_role;
revoke all on function public.store_viewing_at(jsonb, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.store_viewing_at(jsonb, text, text, text, timestamptz) to service_role;
revoke all on function public.store_open_now(jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.store_open_now(jsonb, text, timestamptz) to service_role;
revoke all on function public.enquiry_trade_clean(jsonb) from public, anon, authenticated;
grant execute on function public.enquiry_trade_clean(jsonb) to service_role;
revoke all on function public.enquiry_trade_lines(jsonb) from public, anon, authenticated;
grant execute on function public.enquiry_trade_lines(jsonb) to service_role;
revoke all on function public.enquiry_mail(text, text, text, text, text, text, bigint, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.enquiry_mail(text, text, text, text, text, text, bigint, text, text, jsonb) to service_role;
revoke all on function public.enquiry_title(text, text) from public, anon, authenticated;
grant execute on function public.enquiry_title(text, text) to service_role;
revoke all on function public.enquiry_when(timestamptz, text) from public, anon, authenticated;
grant execute on function public.enquiry_when(timestamptz, text) to service_role;
revoke all on function public.dealer_reply_fill(text, jsonb) from public, anon, authenticated;
grant execute on function public.dealer_reply_fill(text, jsonb) to service_role;
revoke all on function public.dealer_reply_body(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.dealer_reply_body(text, text, text, text, text, text, text, text) to service_role;
revoke all on function public.dealer_reply_bad_word(text) from public, anon, authenticated;
grant execute on function public.dealer_reply_bad_word(text) to service_role;
revoke all on function public.send_enquiry(bigint, text, text, jsonb, jsonb, boolean, boolean) from public, anon;
grant execute on function public.send_enquiry(bigint, text, text, jsonb, jsonb, boolean, boolean) to authenticated, service_role;
revoke all on function public.store_forms() from public, anon;
grant execute on function public.store_forms() to authenticated, service_role;
revoke all on function public.store_forms_save(jsonb) from public, anon;
grant execute on function public.store_forms_save(jsonb) to authenticated, service_role;
revoke all on function public.dealer_lead_line(public.dealer_leads) from public, anon, authenticated;
grant execute on function public.dealer_lead_line(public.dealer_leads) to service_role;
revoke all on function public.dealer_inbox(text, text, text, bigint, int) from public, anon;
grant execute on function public.dealer_inbox(text, text, text, bigint, int) to authenticated, service_role;
revoke all on function public.dealer_lead(bigint) from public, anon;
grant execute on function public.dealer_lead(bigint) to authenticated, service_role;
revoke all on function public.dealer_leads_csv() from public, anon;
grant execute on function public.dealer_leads_csv() to authenticated, service_role;
revoke all on function public.dealer_leads_forget() from public, anon, authenticated;
grant execute on function public.lot_seller_card(bigint) to anon, authenticated, service_role;
