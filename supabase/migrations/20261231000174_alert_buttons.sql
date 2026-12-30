-- What a member can do from an alert itself (docs/legal-basis.md section 128): bid again once they've been outbid, answer a
-- question on their listing, reply in a chat, answer an offer. The apps show it as a button on the alert, on the phone and on a
-- watch, and it's how the watch app knows what each alert is about.
--
-- Every alert is queued under a tag of its own, so nothing that sends one changes: alert_act() reads it from the tag, the two
-- functions that write an alert keep it with it, and the push that follows carries it. It says what, and which one, by number;
-- never what's in it. Nothing is done by a button that couldn't be done on the website: the apps ask the same API, as the
-- member, and a bid or a purchase is always confirmed on a screen first.
--
-- queue_notice() is migration 5's, queue_notice_many() 4's and queue_push_from_notifications() 7's, each with only that
-- (tests/unit/alertacts.test.mjs).

alter table public.notifications add column if not exists act jsonb;
alter table public.notifications drop constraint if exists notifications_act;
alter table public.notifications add constraint notifications_act
  check (act is null or (jsonb_typeof(act) = 'object' and coalesce(act->>'do', '') in ('again', 'bid', 'answer', 'reply', 'offer', 'counter', 'offers')));

/** What can be done from an alert, by the tag it's queued under, or null. */
create or replace function public.alert_act(p_tag text) returns jsonb
language sql stable set search_path = public as $$
  select case
    -- they've been outbid (queue_outbid())
    when p_tag ~ '^outbid:[0-9]{1,18}:' then jsonb_build_object('do', 'again', 'lot', split_part(p_tag, ':', 2)::bigint)
    -- a listing they're watching closes soon (queue_ending_reminders()): one that's bid on
    when p_tag ~ '^ending(12|24)?:[0-9]{1,18}$' then
      (select jsonb_build_object('do', 'bid', 'lot', l.id) from lots l where l.id = split_part(p_tag, ':', 2)::bigint and l.method = 'auction' and l.live_state is null)
    -- a buyer's question on their listing (ask_question())
    when p_tag ~ '^question:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then jsonb_build_object('do', 'answer', 'question', split_part(p_tag, ':', 2))
    -- a message in a live chat, either side of it (chat_notices())
    when p_tag ~ '^chat-(team|buyer):[0-9]{1,18}:[0-9]{1,18}$' then jsonb_build_object('do', 'reply', 'chat', split_part(p_tag, ':', 2)::bigint)
    -- a seller's Fixed Price Offer to them (fixed_offer_send())
    when p_tag ~ '^fixed-offer:[0-9]{1,18}$' then
      (select jsonb_build_object('do', 'offer', 'lot', o.lot_id) from fixed_offers o where o.id = split_part(p_tag, ':', 2)::bigint)
    -- the seller's counter-offer to them, and an offer on their own listing (price_offer_answer(), price_offer_make())
    when p_tag ~ '^price-counter:[0-9]{1,18}$' then
      (select jsonb_build_object('do', 'counter', 'lot', o.lot_id) from price_offers o where o.id = split_part(p_tag, ':', 2)::bigint)
    when p_tag ~ '^price-offer:[0-9]{1,18}$' then
      (select jsonb_build_object('do', 'offers', 'offer', o.id, 'lot', o.lot_id) from price_offers o where o.id = split_part(p_tag, ':', 2)::bigint)
  end
$$;

create or replace function public.queue_notice(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null,
  p_meta jsonb default '{}'::jsonb, p_expires timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare p record; prefs jsonb;
begin
  select email, mobile, mobile_verified, notify into p from profiles where id = p_user;
  if not found then return; end if;
  prefs := case when p_kind in ('account','won','seller') then '{"sms":true,"email":true}'::jsonb
                else coalesce(p.notify -> p_kind, '{"sms":false,"email":true}'::jsonb) end;
  if p_dedupe is not null and exists (select 1 from outbox where dedupe_key in (p_dedupe || ':sms', p_dedupe || ':email')) then
    return;
  end if;
  insert into notifications (user_id, kind, title, body, link, channels, act)
    values (p_user, p_kind, p_title, p_body, p_link,
      array_remove(array[case when (prefs->>'sms')::boolean and p.mobile_verified then 'sms' end,
                         case when (prefs->>'email')::boolean and p.email is not null then 'email' end], null), alert_act(p_dedupe));
  if (prefs->>'sms')::boolean and p.mobile is not null and p.mobile_verified then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, expires_at)
      values (p_user, 'sms', p.mobile, p_kind, p_title, p_body, p_link, p_dedupe || ':sms', notice_priority(p_kind), p_expires) on conflict (dedupe_key) do nothing;
  end if;
  if (prefs->>'email')::boolean and p.email is not null then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, expires_at, meta)
      values (p_user, 'email', p.email, p_kind, p_title, p_body, p_link, p_dedupe || ':email', notice_priority(p_kind), p_expires, coalesce(p_meta, '{}'::jsonb)) on conflict (dedupe_key) do nothing;
  end if;
end $$;

create or replace function public.queue_notice_many(p_users uuid[], p_kind text, p_title text, p_body text, p_link text, p_tag text,
  p_expires timestamptz default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int; v_act jsonb := alert_act(p_tag);
begin
  with t as (
    select p.id, p.email, p.mobile, p.mobile_verified,
      coalesce(p.notify -> p_kind, '{"sms":false,"email":true}'::jsonb) prefs
    from profiles p where p.id = any(p_users) and not p.suspended
  ), app as (
    insert into notifications (user_id, kind, title, body, link, channels, act)
    select id, p_kind, p_title, p_body, p_link,
      array_remove(array[case when (prefs->>'sms')::boolean and mobile_verified then 'sms' end,
                         case when (prefs->>'email')::boolean and email is not null then 'email' end], null), v_act
    from t where not exists (select 1 from outbox o where o.dedupe_key in (p_tag || ':' || t.id || ':sms', p_tag || ':' || t.id || ':email'))
    returning 1
  ), sms as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, expires_at)
    select id, 'sms', mobile, p_kind, p_title, p_body, p_link, p_tag || ':' || id || ':sms', notice_priority(p_kind), p_expires
    from t where (prefs->>'sms')::boolean and mobile is not null and mobile_verified
    on conflict (dedupe_key) do nothing returning 1
  ), em as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, expires_at)
    select id, 'email', email, p_kind, p_title, p_body, p_link, p_tag || ':' || id || ':email', notice_priority(p_kind), p_expires
    from t where (prefs->>'email')::boolean and email is not null
    on conflict (dedupe_key) do nothing returning 1
  )
  select (select count(*) from app) into n;
  return n;
end $$;

create or replace function public.queue_push_from_notifications() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, expires_at, meta)
  select n.user_id, 'push', n.user_id::text, n.kind, n.title, coalesce(n.body, ''), n.link, 'push:' || n.id,
         notice_priority(n.kind),
         now() + case n.kind when 'ending' then interval '2 hours' when 'outbid' then interval '6 hours' else interval '3 days' end,
         jsonb_strip_nulls(jsonb_build_object('notification_id', n.id, 'act', n.act))
  from new_rows n
  join profiles p on p.id = n.user_id
  where push_wanted(p.notify, n.kind)
    and exists (select 1 from push_devices d where d.user_id = n.user_id and d.disabled_at is null)
  on conflict (dedupe_key) do nothing;
  return null;
end $$;

/** The listings with a Fixed Price Offer this member can still accept, the one that ends first first. */
create or replace function public.fixed_offers_waiting() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(o.lot_id order by o.ends_at, o.id), '[]'::jsonb)
    from fixed_offer_members m join fixed_offers o on o.id = m.offer_id
   where m.user_id = auth.uid() and m.status = 'sent' and fixed_offer_status(o) = 'open'
$$;

/** The offers on this member's own listings that are waiting for their answer, the one that runs out first first, as
    price_offers_for() gives a listing's, with the listing it's on. */
create or replace function public.price_offers_to_answer() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(price_offer_seller_doc(o) || jsonb_build_object('lot_id', o.lot_id, 'title', l.title, 'state', l.state,
      'left', case when l.method = 'buynow' then greatest(l.quantity - l.quantity_sold, 0) else 1 end, 'max', price_offer_max(l)) order by o.ends_at, o.id), '[]'::jsonb)
    from price_offers o join lots l on l.id = o.lot_id
   where o.seller_id = auth.uid() and o.status = 'open' and price_offer_status(o) = 'open'
$$;

revoke all on function public.alert_act(text), public.queue_notice(uuid, text, text, text, text, text, jsonb, timestamptz), public.queue_notice_many(uuid[], text, text, text, text, text, timestamptz),
  public.queue_push_from_notifications(), public.fixed_offers_waiting(), public.price_offers_to_answer() from public, anon, authenticated;
grant execute on function public.alert_act(text), public.queue_notice(uuid, text, text, text, text, text, jsonb, timestamptz), public.queue_notice_many(uuid[], text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.fixed_offers_waiting(), public.price_offers_to_answer() to authenticated, service_role;
