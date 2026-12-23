-- Ads in the apps (register section 69; docs/ecosystem-plan.md, stage 3). Rory, 23 December 2026 ("Okay next please",
-- after native ads in search results): the same ads in the iPhone and Android apps. Trade Me runs its ads in its own apps
-- (its media kit: a 300x250 "run of app" in search, listings, the watchlist and the home screen; its native ads fit
-- every Trade Me platform, the mobile app among them), so the apps show the website's spots where they fit on a phone,
-- picked as the website picks them (src/lib/adOptions.ts). Apple's App Review Guideline 2.5.18 asks that an app with ads
-- lets people report one that's inappropriate or not suitable for their age: anyone can report an ad, each report goes
-- to our team's queue, and our team says it looks fine or takes it down. Nothing else here changes: the apps read
-- ad_served() as the website does, and count views and clicks with ad_count().
--
-- 1. ad_complaints: what someone said was wrong with an ad (server only; who said it is our team's alone)
-- 2. ad_complain(): a report, from the API
-- 3. admin_ad_complaints() and admin_ad_complaint_close(): our team's look, and what they decided
-- 4. The queue (migration 97): an ad that's been reported
-- 5. ad_complaints_prune(): reports dealt with go a year later
-- 6. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What someone said was wrong with an ad
-- ---------------------------------------------------------------------------------------------------------------------
-- The reasons, in the order the apps offer them (AD_REPORT_REASONS in src/lib/adOptions.ts): Apple asks for ads that are
-- inappropriate and ads not suitable for someone's age.
create or replace function public.ad_complaint_reasons() returns text[]
language sql immutable set search_path = public as $$
  select array['misleading', 'offensive', 'age', 'other']
$$;

create table if not exists public.ad_complaints (
  id bigint generated always as identity primary key,
  banner_id bigint not null references public.ad_banners(id) on delete cascade,
  -- where it was seen: one of the banner's spots
  spot text not null check (spot in ('home', 'search', 'rail', 'lot', 'watch', 'native')),
  reason text not null check (reason in ('misleading', 'offensive', 'age', 'other')),
  note text check (note is null or char_length(note) between 1 and 500),
  -- who said so, when they were logged in (anyone can report one: Apple's guideline says users)
  member uuid references public.profiles(id) on delete set null,
  via text not null default 'web' check (via in ('web', 'ios', 'android')),
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'fine', 'stopped')),
  dealt_at timestamptz,
  dealt_by uuid references public.profiles(id) on delete set null,
  dealt_note text check (dealt_note is null or char_length(dealt_note) between 5 and 300),
  constraint ad_complaints_dealt check ((status = 'open') = (dealt_at is null) and (status = 'open') = (dealt_note is null))
);
create index if not exists ad_complaints_open on public.ad_complaints (banner_id, created_at) where status = 'open';
-- one open report a member an ad: saying it again changes what they said
create unique index if not exists ad_complaints_member_open on public.ad_complaints (banner_id, member) where status = 'open' and member is not null;
create index if not exists ad_complaints_dealt on public.ad_complaints (dealt_at) where status <> 'open';
alter table public.ad_complaints enable row level security;
revoke all on public.ad_complaints from public, anon, authenticated;
grant all on public.ad_complaints to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A report, from the API (POST /api/ads/report): the ad, where it was seen, what's wrong with it and anything else
-- they want to say, who said it when they're logged in, and from where (the website, the iPhone app or the Android
-- app). Saying it again about the same ad, logged in, changes what they said. Refusals are ad_complaint:<words>.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_complain(p_banner bigint, p_spot text, p_reason text, p_note text, p_member uuid, p_via text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  b ad_banners;
  v_note text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '[[:space:]]+', ' ', 'g')), '');
  v_via text := case when p_via in ('ios', 'android') then p_via else 'web' end;
  v_spot text;
  v_id bigint;
begin
  select * into b from ad_banners where id = p_banner;
  if not found then raise exception 'ad_complaint:that ad isn''t on Tyrebiter any more'; end if;
  if p_reason is null or not (p_reason = any (ad_complaint_reasons())) then raise exception 'ad_complaint:choose what''s wrong with it'; end if;
  if v_note is not null and char_length(v_note) > 500 then raise exception 'ad_complaint:keep it to 500 characters'; end if;
  v_spot := case when p_spot = any (b.spots) then p_spot else b.spots[1] end;
  if p_member is not null then
    update ad_complaints set reason = p_reason, note = coalesce(v_note, note), spot = v_spot, via = v_via
     where banner_id = p_banner and member = p_member and status = 'open'
    returning id into v_id;
    if v_id is not null then return v_id; end if;
  end if;
  insert into ad_complaints (banner_id, spot, reason, note, member, via)
  values (p_banner, v_spot, p_reason, v_note, p_member, v_via)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Our team's look at the reports about one ad (Admin -> Ads, ?r=<banner>): the ad as it runs, the reports waiting
-- (who said each, when logged in), and the last 20 dealt with; and what they decided: it looks fine, or it comes down
-- (switched off at once, as "Stop" does). Each says why (5 to 300 characters), and every report waiting is closed.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_complaint_doc(c ad_complaints) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'reason', c.reason, 'note', c.note, 'spot', c.spot, 'via', c.via, 'created_at', c.created_at,
    'status', c.status, 'dealt_at', c.dealt_at, 'dealt_note', c.dealt_note,
    'dealt_by', (select nullif(trim(concat_ws(' ', d.first_name, d.last_name)), '') from profiles d where d.id = c.dealt_by),
    'member', case when c.member is null then null else jsonb_build_object('id', c.member,
      'name', (select nullif(trim(concat_ws(' ', m.first_name, m.last_name)), '') from profiles m where m.id = c.member),
      'member', (select n.name from member_names n where n.user_id = c.member)) end)
$$;

create or replace function public.admin_ad_complaints(p_banner bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b ad_banners;
  p ad_banner_private;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into b from ad_banners where id = p_banner;
  if not found then raise exception 'ad_not_found'; end if;
  select * into p from ad_banner_private where banner_id = p_banner;
  return jsonb_build_object(
    'banner', jsonb_build_object('id', b.id, 'kind', b.kind, 'alt', b.alt, 'spots', to_jsonb(b.spots), 'images', b.images, 'native', b.native,
      'active', b.active, 'runs', ad_banner_runs(b.id), 'starts_at', b.starts_at, 'ends_at', b.ends_at, 'campaign_id', b.campaign_id,
      'ref', case when b.campaign_id is not null then ad_campaign_ref(b.campaign_id) end,
      'name', p.name, 'advertiser', p.advertiser, 'link', p.link),
    'open', coalesce((select jsonb_agg(ad_complaint_doc(c) order by c.created_at) from ad_complaints c where c.banner_id = p_banner and c.status = 'open'), '[]'::jsonb),
    'dealt', coalesce((select jsonb_agg(ad_complaint_doc(x) order by x.dealt_at desc) from (
      select * from ad_complaints c where c.banner_id = p_banner and c.status <> 'open' order by c.dealt_at desc limit 20) x), '[]'::jsonb));
end $$;

create or replace function public.admin_ad_complaint_close(p_banner bigint, p_outcome text, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_note text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '[[:space:]]+', ' ', 'g')), '');
  n int;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  if p_outcome is null or p_outcome not in ('fine', 'stopped') then raise exception 'ad_complaint:say whether it looks fine or comes down'; end if;
  if v_note is null or char_length(v_note) < 5 or char_length(v_note) > 300 then raise exception 'reason_needed'; end if;
  if not exists (select 1 from ad_banners where id = p_banner) then raise exception 'ad_not_found'; end if;
  update ad_complaints set status = p_outcome, dealt_at = now(), dealt_by = (select auth.uid()), dealt_note = v_note
   where banner_id = p_banner and status = 'open';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'ad_complaint:there are no reports about that ad waiting'; end if;
  if p_outcome = 'stopped' then
    update ad_banners set active = false, updated_at = now() where id = p_banner and active;
  end if;
  return p_outcome;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The queue (migration 97): an ad that's been reported, looked at the next business day
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "risk": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "make": 2, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'risk', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'make', 'campaign', 'adcomplaint', 'invoicing', 'cashout'));

-- Everything members are waiting on our team for (migration 119's), and now ads people have reported
create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (Community Watch): our own target, the next business day, or before the listing closes if sooner
  select 'report'::text, r.id::text, r.created_at, null::timestamptz,
         case when l.status = 'live' and l.ends_at > r.created_at
              then least(business_days_from(r.created_at, (d.j->>'report')::int), l.ends_at)
              else business_days_from(r.created_at, (d.j->>'report')::int) end,
         r.user_id,
         jsonb_build_object('type', r.type, 'details', left(r.details, 300), 'lot', r.lot_id, 'title', l.title,
                            'live', coalesce(l.status = 'live', false), 'ends_at', l.ends_at)
    from d, reports r left join lots l on l.id = r.lot_id
   where r.status = 'open'
  union all
  -- what the automatic checks flagged, or couldn't check (migration 98): the same target as a listing report; the member
  -- it's about is the seller, for a listing
  select 'check', c.id::text, c.checked_at, null,
         case when l.status = 'live' and l.ends_at > c.checked_at
              then least(business_days_from(c.checked_at, (d.j->>'check')::int), l.ends_at)
              else business_days_from(c.checked_at, (d.j->>'check')::int) end,
         case when c.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', c.kind, 'lot', c.lot_id, 'title', l.title, 'reasons', to_jsonb(c.reasons), 'note', c.note,
                            'photos', coalesce(cardinality(c.flagged_photos), 0), 'question', left(q.question, 200),
                            'qid', case when c.kind = 'question' then c.item end, 'failed', c.status = 'failed',
                            'live', l.status = 'live', 'ends_at', l.ends_at)
    from d, screen_checks c join lots l on l.id = c.lot_id
         left join lot_questions q on c.kind = 'question' and q.id::text = c.item
   where c.current and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null
     and case when c.kind = 'listing' then l.status in ('live', 'scheduled') else q.id is not null and q.status <> 'hidden' end
  union all
  -- patterns (migration 99): the same target as a listing report, or before the soonest live auction it's about closes;
  -- whose it is, and who the other member is
  select 'pattern', p.id::text, p.opened_at, null,
         case when (p.facts->>'ends_at')::timestamptz > p.opened_at
              then least(business_days_from(p.opened_at, (d.j->>'pattern')::int), (p.facts->>'ends_at')::timestamptz)
              else business_days_from(p.opened_at, (d.j->>'pattern')::int) end,
         p.user_id,
         jsonb_build_object('pattern', p.kind, 'facts', p.facts, 'member', p.user_id,
           'other', case when p.other_id is null then null else jsonb_build_object('id', p.other_id,
             'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''), 'member', (select n.name from member_names n where n.user_id = p.other_id)) end,
           'reopened', p.cleared_at is not null)
    from d, member_patterns p join profiles u on u.id = p.user_id left join profiles o on o.id = p.other_id
   where p.status = 'open' and u.deleted_at is null and not coalesce(u.suspended, false)
  union all
  -- dispute reports (migration 96): our team looks at both sides within 5 business days
  select 'dispute', t.id::text, t.created_at, null, business_days_from(t.created_at, (d.j->>'dispute')::int), t.buyer_id,
         jsonb_build_object('reason', t.reason, 'ref', i.ref, 'lot', t.lot_id, 'title', l.title,
           'answered', exists (select 1 from trade_dispute_messages m where m.dispute_id = t.id and m.role = 'seller'))
    from d, trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.status = 'open'
  union all
  -- feedback reports (migration 48): decided within 7 days (the marketplace terms, section 13); reported by the member
  -- the feedback is about
  select 'feedback', f.id::text, f.reported_at, null, f.reported_at + make_interval(days => (d.j->>'feedback')::int), f.to_id,
         jsonb_build_object('rating', f.rating, 'comment', f.comment, 'note', left(f.report_note, 300), 'lot', f.lot_id,
           'from', (select n.name from member_names n where n.user_id = f.from_id), 'from_role', f.from_role)
    from d, member_feedback f
   where f.reported_at is not null and f.report_done_at is null
  union all
  -- sales that fell through (migration 44): the buyer has 2 business days to give their side, then we decide
  select 'sale', p.id::text, p.created_at, business_days_from(p.created_at, 2),
         business_days_from(p.created_at, 2 + (d.j->>'sale')::int), p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open'
  union all
  -- messages through Contact us, which says we reply within 1 business day
  select 'message', c.id::text, c.created_at, null, business_days_from(c.created_at, (d.j->>'message')::int), c.user_id,
         jsonb_build_object('name', c.name, 'email', c.email, 'topic', c.topic, 'message', left(c.message, 300))
    from d, contact_messages c
   where c.status = 'new'
  union all
  -- stores asking to go live (migration 66): checked usually within two business days
  select 'store', s.id::text, coalesce(s.asked_at, s.updated_at), null,
         business_days_from(coalesce(s.asked_at, s.updated_at), (d.j->>'store')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence is not null)
    from d, stores s left join store_private p on p.store_id = s.id
   where s.approval = 'asked' and s.status <> 'suspended'
  union all
  -- a dealer's licence on a store that's approved, checked on the state's register as a new store is
  select 'licence', s.id::text, coalesce(p.licence_given_at, s.updated_at), null,
         business_days_from(coalesce(p.licence_given_at, s.updated_at), (d.j->>'licence')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence, 'state', p.dealer_licence_state)
    from d, stores s join store_private p on p.store_id = s.id
   where s.approval = 'approved' and s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null
  union all
  -- authorised makes (migration 111): a make a business asked us to show, checked on the maker's own dealer list within two
  -- business days, and each one shown, checked again a year after it was last checked
  select 'make', m.id::text, case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, null,
         business_days_from(case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, (d.j->>'make')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'make', m.make, 'category', m.category,
           'kind', dealer_make_kind(m.category), 'link', m.link, 'again', m.status = 'approved', 'checked_at', m.checked_at)
    from d, store_makes m join stores s on s.id = m.store_id join profiles u on u.id = s.owner_id
   where (m.status = 'asked' or (m.status = 'approved' and m.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
  union all
  -- ad campaigns (migration 119): one with no banner running two days before it starts, due by its start; one bought by
  -- the thousand views that's fallen behind, whose advertiser we talk to the next business day, before it ends (as Trade
  -- Me does); and one that finished short of its views in the last month, whose report told them we'd be in touch
  select 'campaign', c.id::text, w.came, null,
         case w.why when 'banners' then ad_campaign_from(c.starts_on)
                    when 'behind' then least(business_days_from(w.came, (d.j->>'campaign')::int), ad_campaign_from(c.ends_on))
                    else business_days_from(w.came, (d.j->>'campaign')::int) end,
         null::uuid,
         jsonb_build_object('why', w.why, 'ref', ad_campaign_ref(c.id), 'name', c.name, 'advertiser', c.advertiser, 'spot', c.spot,
           'buy', c.buy, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'started', c.starts_on <= n.today, 'views', c.views, 'shown', n.shown,
           'expected', case when w.why = 'behind' then n.expected end)
    from d cross join ad_campaigns c
    cross join lateral (
      select coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0)::bigint as shown,
             exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) as banner,
             (now() at time zone 'Australia/Brisbane')::date as today,
             case when c.views is null then null
                  else floor(c.views * least(1, greatest(0, extract(epoch from now() - ad_campaign_from(c.starts_on))
                         / extract(epoch from ad_campaign_from(c.ends_on + 1) - ad_campaign_from(c.starts_on)))))::bigint end as expected) n
    cross join lateral (
      select y.why, case y.why when 'banners' then greatest(c.created_at, ad_campaign_from(c.starts_on) - interval '2 days')
                               when 'behind' then c.behind_since
                               else ad_campaign_from(c.ends_on + 1) end as came
        from (select case when c.status = 'booked' and not n.banner and c.ends_on >= n.today and c.starts_on <= n.today + 2 then 'banners'
                          when c.status = 'booked' and n.banner and c.behind_since is not null and c.behind_noted_at is null
                               and c.ends_on >= n.today then 'behind'
                          when c.status = 'booked' and c.buy = 'views' and c.ends_on < n.today and c.ends_on >= n.today - 30
                               and n.shown < c.views and c.short_noted_at is null then 'short' end as why) y) w
   where w.why is not null and c.status = 'booked'
  union all
  -- an ad someone reported (migration 121), in the apps or on the website: our team looks the next business day (Apple's
  -- App Review Guideline 2.5.18 asks that people can report one). The reports about one ad are one item: how many, each
  -- reason with how many said it, and the latest note
  select 'adcomplaint', x.banner_id::text, x.came, null, business_days_from(x.came, (d.j->>'adcomplaint')::int), null::uuid,
         jsonb_build_object('banner', x.banner_id, 'name', p.name, 'advertiser', p.advertiser, 'alt', b.alt, 'kind', b.kind,
           'spots', to_jsonb(b.spots), 'active', b.active, 'reports', x.n, 'reasons', x.reasons, 'note', x.note)
    from d cross join (
      select r.banner_id, min(r.came) as came, sum(r.n)::int as n, jsonb_object_agg(r.reason, r.n) as reasons,
             (select left(c.note, 300) from ad_complaints c
               where c.banner_id = r.banner_id and c.status = 'open' and c.note is not null order by c.created_at desc limit 1) as note
        from (select c.banner_id, c.reason, min(c.created_at) as came, count(*)::int as n
                from ad_complaints c where c.status = 'open' group by c.banner_id, c.reason) r
       group by r.banner_id) x
    join ad_banners b on b.id = x.banner_id
    left join ad_banner_private p on p.banner_id = b.id
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day; with what to look at first (migration 99)
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount, 'held', w.held_at is not null, 'held_reason', w.held_reason,
           'risks', cashout_risks(w.id))
    from d, balance_withdrawals w
   where w.status = 'requested'
  union all
  -- a member at high risk (migration 100) with no pattern of theirs in the queue already: the next business day from when
  -- it went high, or from when it went up again after someone said it looked fine
  select 'risk', r.user_id::text, case when r.seen_at is null then r.high_since else r.rose_at end, null,
         business_days_from(case when r.seen_at is null then r.high_since else r.rose_at end, (d.j->>'risk')::int), r.user_id,
         jsonb_build_object('score', r.score, 'level', r.level, 'reasons', r.reasons, 'again', r.seen_at is not null)
    from d, member_risks r join profiles u on u.id = r.user_id
   where r.level = 'high' and (r.seen_at is null or r.score > r.seen_score)
     and u.deleted_at is null and not coalesce(u.suspended, false)
     and not exists (select 1 from member_patterns mp where mp.user_id = r.user_id and mp.status = 'open')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Reports dealt with go a year later (the API's clock, once a day)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_complaints_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from ad_complaints where status <> 'open' and dealt_at < now() - interval '1 year';
  get diagnostics n = row_count;
  return jsonb_build_object('removed', n);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- the server's own
  foreach f in array array['public.ad_complain(bigint, text, text, text, uuid, text)', 'public.ad_complaint_doc(public.ad_complaints)',
    'public.ad_complaints_prune()', 'public.queue_items()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- our team's, checked inside
  foreach f in array array['public.admin_ad_complaints(bigint)', 'public.admin_ad_complaint_close(bigint, text, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- the reasons: anyone's (they say nothing about anyone)
revoke all on function public.ad_complaint_reasons() from public;
grant execute on function public.ad_complaint_reasons() to anon, authenticated, service_role;

-- Nothing else new is open to the public
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    if not (f.proname = any(public.public_function_allowlist())) then
      execute format('revoke execute on function %s from public, anon', f.sig);
    end if;
  end loop;
end $$;
