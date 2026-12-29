-- Migration 168: Reviews & advice, and the New Car Showroom (build 18; register section 122), as the reference site's Motors
-- menu has them: car reviews, news and features, buying and selling advice, and a way into new cars by make and model. Its
-- reviews and its showroom are a publisher's. Ours take either: pieces our own team writes, and a publisher's feed once they've
-- agreed to it in writing; and the showroom is made from the new cars and demonstrators businesses list here, with a data
-- company's versions and drive-away prices beside them once there's one.
--
-- 1. New, a demonstrator or used, on everything that can be: parts and gear always said it.
-- 2. The articles, and publishers' feeds.
-- 3. The showroom, and what a data company sends.
--
-- Refusals are condition:<words>, article:<words>, article_feed:<words> and new_cars:<words> (tests/unit/newcars.test.mjs,
-- tests/unit/articles.test.mjs). What each function below adds to one that was here before is put in where it goes.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. New, a demonstrator or used
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots drop constraint if exists lots_condition_check;
alter table public.lots add constraint lots_condition_check check (condition in ('new', 'demo', 'used'));

-- the most a new one has on it (NEW_KM_MAX in src/lib/newOrUsed.ts), and what never says (NO_CONDITION)
create or replace function public.condition_limits() returns jsonb
language sql immutable as $$ select '{"km": 5000, "never": ["wrecked-cars", "specialist-cars"]}'::jsonb $$;

-- "New", "Demonstrator" or "Used" (conditionWord())
create or replace function public.condition_word(p text) returns text
language sql immutable as $$ select case p when 'new' then 'New' when 'demo' then 'Demonstrator' when 'used' then 'Used' end $$;

-- Checked as a listing goes up, and when what it depends on changes: what's been registered or driven further than a delivery
-- isn't new, and a demonstrator is a business's own (conditionProblem())
create or replace function public.lot_condition_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.condition is null or new.status not in ('scheduled', 'live') or not platform_mode() then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('scheduled', 'live') and (new.category, new.condition, new.registration, new.odometer, new.seller_type)
     is not distinct from (old.category, old.condition, old.registration, old.odometer, old.seller_type) then return new; end if;
  if new.category = any (parts_categories()) then
    if new.condition = 'demo' then raise exception 'condition:say whether it''s new or used'; end if;
    return new;
  end if;
  if new.condition = 'demo' and new.seller_type is distinct from 'business' then
    raise exception 'condition:a demonstrator is a business''s own, used for test drives. Say it''s new or used';
  end if;
  if new.condition = 'new' and new.registration = 'registered' then
    raise exception 'condition:something that''s been registered isn''t new. Say it''s used, or a demonstrator if it''s your business''s own';
  end if;
  if new.condition = 'new' and new.odometer > (condition_limits()->>'km')::int then
    raise exception 'condition:with more than 5,000 km on it, it isn''t new. Say it''s used, or a demonstrator if it''s your business''s own';
  end if;
  return new;
end $$;
-- after who's selling is known (lot_a_seller_type) and how its price shows is checked (lot_b_price_way)
create trigger lot_c_condition before insert or update of status, category, condition, registration, odometer, seller_type on public.lots
  for each row execute function public.lot_condition_rules();

-- the showroom's cars, by the names its addresses use: few beside the rest. And every live car the same way, to count the used
-- ones of a make or a model beside them
create index if not exists lots_live_new_cars on public.lots (dealer_make_slug(make), dealer_make_slug(model)) where status = 'live' and category = 'cars' and condition in ('new', 'demo');
create index if not exists lots_live_cars_named on public.lots (dealer_make_slug(make), dealer_make_slug(model)) where status = 'live' and category = 'cars';

-- Functions changed only here: each says what it had, what it has now, and how many times it was there
do $do$
declare d text; was text; w text[]; n int;
begin
  foreach w slice 1 in array array[
    -- searching by it: one that doesn't say counts as used
    ['public.search_pred(jsonb, text)', $q$    if f->>'safety' in ('3','4','5') then$q$, $q$    -- new, a demonstrator or used (migration 168); one that doesn't say counts as used
    if f->>'cond' = 'new' then w := array_append(w, $s$l.condition = 'new'$s$::text); end if;
    if f->>'cond' = 'demo' then w := array_append(w, $s$l.condition = 'demo'$s$::text); end if;
    if f->>'cond' = 'used' then w := array_append(w, $s$coalesce(l.condition, 'used') = 'used'$s$::text); end if;
    if f->>'safety' in ('3','4','5') then$q$, '1'],
    ['public.queue_search_alerts()', $q$      and (s.f_make is null or lower(l.make) = s.f_make)$q$, $q$      and (coalesce(s.query->>'cond', '') not in ('new', 'demo', 'used') or coalesce(l.condition, 'used') = s.query->>'cond')
      and (s.f_make is null or lower(l.make) = s.f_make)$q$, '1'],
    ['public.search_doc(public.lots)', $q$'safety', l.safety,$q$, $q$'safety', l.safety, 'cond', coalesce(l.condition, 'used'),$q$, '1'],
    -- a change to it on a listing that's up is a key fact, like its year
    ['public.lot_corrections_log()', $q$('title','Title'), ('year','Year'),$q$, $q$('title','Title'), ('condition','New or used'), ('year','Year'),$q$, '1'],
    ['public.fact_text(text, jsonb)', $q$    when p_field = 'odometer' then$q$, $q$    when p_field = 'condition' then coalesce(condition_word(v #>> '{}'), 'not stated')
    when p_field = 'odometer' then$q$, '1']
  ] loop
    was := pg_get_functiondef(w[1]::regprocedure);
    n := (length(was) - length(replace(was, w[2], ''))) / length(w[2]);
    if n <> w[4]::int then raise exception '% says "%" % times, not %', w[1], w[2], n, w[4]; end if;
    d := replace(was, w[2], w[3]);
    execute d;
  end loop;
  -- and the log is kept when it's what changed
  was := pg_get_triggerdef((select oid from pg_trigger where tgname = 'lot_corrections_log' and tgrelid = 'public.lots'::regclass));
  d := '(old.features IS DISTINCT FROM new.features)';
  if (length(was) - length(replace(was, d, ''))) / length(d) <> 1 then raise exception 'lot_corrections_log no longer looks at a listing''s features'; end if;
  execute 'drop trigger lot_corrections_log on public.lots';
  execute replace(was, d, d || ' OR (old.condition IS DISTINCT FROM new.condition)');
end $do$;

-- Who opens the staff pages that fill them (STAFF_PAGES): migration 162's map, with the two
create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"], "couriers": ["support", "finance"],
    "reports": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "balances": ["finance"], "money": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "articles": ["marketing"], "new-cars": ["marketing", "sales"],
    "health": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Reviews & advice
-- ---------------------------------------------------------------------------------------------------------------------
-- ARTICLE_LIMITS in src/lib/articles.ts
create or replace function public.article_limits() returns jsonb
language sql immutable as $$
  select '{"titleMin": 5, "titleMax": 140, "standfirstMin": 20, "standfirstMax": 300, "sourceMax": 60000, "authorMax": 80, "roleMax": 80, "page": 24, "home": 4,
    "related": 4, "checkDays": 365, "nameMax": 60, "agreementMin": 10, "agreementMax": 500}'::jsonb
$$;
-- the sections, in order, and what each kind of advice is gathered under (ARTICLE_SECTIONS, ARTICLE_TOPICS)
create or replace function public.article_sections() returns text[]
language sql immutable as $$ select array['reviews', 'news', 'features', 'buying', 'selling'] $$;
create or replace function public.article_topics(p_section text) returns text[]
language sql immutable as $$
  select case p_section when 'buying' then array['ready', 'deal', 'after', 'dealer'] when 'selling' then array['ready', 'price', 'deal', 'after', 'business'] else '{}'::text[] end
$$;

-- a publisher whose pieces we have their written permission to run
create table public.article_feeds (
  id bigint generated always as identity primary key,
  name text not null,
  site text not null check (dealer_service_link_ok(site)),
  address text not null unique check (address ~ '^https://[^\s"<>]+$' and char_length(address) between 12 and 500),
  section text not null default 'auto' check (section in ('auto', 'reviews', 'news', 'features')),
  -- each piece goes up as it comes, or waits for one of us
  auto boolean not null default false,
  running boolean not null default false,
  -- who agreed, when, and to what: their permission, in our team's words
  agreement text not null,
  read_at timestamptz, ok_at timestamptz, problem text,
  -- when their permission ended, and why
  ended_at timestamptz, ended_why text,
  made_by uuid references public.profiles(id) on delete set null, made_at timestamptz not null default now(),
  constraint article_feeds_words check (char_length(name) between 2 and 60 and char_length(agreement) between 10 and 500),
  constraint article_feeds_ended check (not (running and ended_at is not null))
);

create table public.articles (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 100),
  section text not null check (section in ('reviews', 'news', 'features', 'buying', 'selling')),
  topic text,
  title text not null,
  standfirst text not null default '',
  -- what our own were typed as, and what every one is shown as: blocks, never markup (ArticleText in the API)
  source text,
  body jsonb not null default '[]'::jsonb check (jsonb_typeof(body) = 'array'),
  words int not null default 0,
  author text, author_role text,
  picture jsonb,
  make text, model text, year smallint,
  make_slug text generated always as (public.dealer_make_slug(make)) stored,
  model_slug text generated always as (public.dealer_make_slug(model)) stored,
  -- whether anyone paid for it, or lent what it's about, and who: said on it (ARTICLE_MONEY)
  money text check (money in ('none', 'lent', 'paid')), money_by text,
  -- a publisher's that says somebody paid for it: it waits for one of us, who says so here before it goes up
  flagged boolean not null default false,
  -- whoever wrote our own review drove it
  driven boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'live', 'down')),
  published_at timestamptz, changed_at timestamptz, checked_on date,
  down_why text,
  feed_id bigint references public.article_feeds(id) on delete restrict, guid text, original text,
  made_by uuid references public.profiles(id) on delete set null, made_at timestamptz not null default now(),
  edited_by uuid references public.profiles(id) on delete set null, edited_at timestamptz,
  search text generated always as (lower(title || ' ' || standfirst || ' ' || coalesce(author, '') || ' ' || coalesce(make, '') || ' ' || coalesce(model, ''))) stored,
  constraint articles_words check (char_length(title) between 5 and 140 and char_length(standfirst) <= 300 and char_length(coalesce(source, '')) <= 60000
    and char_length(coalesce(author, '')) <= 80 and char_length(coalesce(author_role, '')) <= 80 and char_length(coalesce(money_by, '')) <= 80),
  constraint articles_topic check (topic is null or topic = any (public.article_topics(section))),
  constraint articles_from_feed check ((feed_id is null) = (guid is null)),
  constraint articles_feed_guid unique (feed_id, guid)
);
create index articles_live on public.articles (section, published_at desc) where status = 'live';
create index articles_live_model on public.articles (make_slug, model_slug, published_at desc) where status = 'live';
alter table public.article_feeds enable row level security;
alter table public.articles enable row level security;
revoke all on public.article_feeds, public.articles from anon, authenticated;
create trigger zz_audit_admin after insert or update or delete on public.article_feeds for each row execute function public.audit_admin_write('id');
create trigger zz_audit_admin after insert or update on public.articles for each row execute function public.audit_admin_write('id');
-- (a publisher's go all together when their permission ends, which is one line in the admin log, not hundreds)
create trigger zz_audit_admin_delete after delete on public.articles for each row when (old.feed_id is null) execute function public.audit_admin_write('id');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('articles', 'articles', true, 4194304, array['image/jpeg']) on conflict (id) do nothing;

-- One as a card has it, on every page
create or replace function public.article_card(a public.articles) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('id', a.id, 'slug', a.slug, 'section', a.section, 'topic', a.topic, 'title', a.title, 'standfirst', nullif(a.standfirst, ''),
    'author', a.author, 'words', a.words, 'picture', a.picture, 'make', a.make, 'model', a.model, 'year', a.year, 'make_slug', a.make_slug, 'model_slug', a.model_slug,
    'published_at', a.published_at, 'changed_at', a.changed_at, 'checked_on', a.checked_on,
    'paid_by', case when a.money = 'paid' then a.money_by end, 'publisher', (select f.name from article_feeds f where f.id = a.feed_id)))
$$;

-- The one asked for, whole, with three to read next: about the same car first, then the same kind of piece
create or replace function public.article_get(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select article_card(a) || jsonb_strip_nulls(jsonb_build_object('body', a.body, 'author_role', a.author_role, 'lent_by', case when a.money = 'lent' then a.money_by end,
      'site', f.site, 'original', a.original,
      'related', coalesce((select jsonb_agg(x.card order by x.rank desc, x.published_at desc) from (
        select article_card(o) card, o.published_at, (case when o.make_slug = a.make_slug then 4 else 0 end) + (case when o.make_slug = a.make_slug and o.model_slug = a.model_slug then 4 else 0 end)
            + (case when o.section = a.section then 2 else 0 end) + (case when o.section = a.section and o.topic is not distinct from a.topic then 1 else 0 end) rank
          from articles o where o.status = 'live' and o.id <> a.id order by 3 desc, 2 desc limit (article_limits()->>'related')::int) x), '[]'::jsonb)))
    from articles a left join article_feeds f on f.id = a.feed_id where a.slug = lower(p_slug) and a.status = 'live'
$$;

-- The front page: each section with something in it, its newest and how many there are
create or replace function public.articles_home() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('section', s.k, 'count', s.n, 'items', s.items) order by s.at), '[]'::jsonb) from (
    select x.k, x.at, (select count(*) from articles a where a.status = 'live' and a.section = x.k) n,
      (select jsonb_agg(article_card(a) order by a.published_at desc, a.id desc) from (
        select * from articles b where b.status = 'live' and b.section = x.k order by b.published_at desc, b.id desc limit (article_limits()->>'home')::int) a) items
      from unnest(article_sections()) with ordinality x(k, at)) s where s.n > 0
$$;

-- A section a page at a time (or every one, when they're searching), by what it's about and the words in it. The makes and
-- models there are pieces about come with it, and for advice each of its topics
create or replace function public.articles_list(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_section text := nullif(p->>'section', ''); v_topic text := nullif(p->>'topic', ''); v_make text := nullif(p->>'make', ''); v_model text := nullif(p->>'model', '');
  v_words text[]; v_per int := (article_limits()->>'page')::int; v_page int := greatest(coalesce((p->>'page')::int, 1), 1); r jsonb;
begin
  if v_section is not null and not (v_section = any (article_sections())) then return null; end if;
  if v_topic is not null and not (v_topic = any (article_topics(coalesce(v_section, '')))) then return null; end if;
  select array_agg(w) into v_words from (select w from unnest(regexp_split_to_array(lower(left(coalesce(p->>'q', ''), 80)), '[^[:alnum:]''-]+')) w where w <> '' limit 6) x;
  with s as (
    select a.id, a.published_at, a.topic, a.make, a.make_slug, a.model, a.model_slug, a.search from articles a where a.status = 'live' and (v_section is null or a.section = v_section)
  ), m as (
    select s.id, s.published_at from s where (v_topic is null or s.topic = v_topic) and (v_make is null or s.make_slug = v_make) and (v_model is null or s.model_slug = v_model)
      and (v_words is null or not exists (select 1 from unnest(v_words) w where position(w in s.search) = 0))
  ), pg as (
    select id from m order by published_at desc, id desc limit v_per offset (v_page - 1) * v_per
  ), md as (
    -- each model there's something about, then each make, as most of them write it
    select make_slug, model_slug, mode() within group (order by make) make, mode() within group (order by model) model, count(*) n from s where make_slug is not null group by make_slug, model_slug
  )
  select jsonb_build_object('total', (select count(*) from m), 'page', v_page, 'pages', greatest(ceil((select count(*) from m)::numeric / v_per)::int, 1),
    'items', coalesce((select jsonb_agg(article_card(a) order by a.published_at desc, a.id desc) from articles a where a.id in (select id from pg)), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('make', x.make, 'slug', x.make_slug, 'n', x.n, 'models', x.models) order by lower(x.make)) from (
      select make_slug, (array_agg(make order by n desc, make))[1] make, sum(n)::int n,
        coalesce(jsonb_agg(jsonb_build_object('model', model, 'slug', model_slug, 'n', n) order by lower(model)) filter (where model_slug is not null), '[]'::jsonb) models
        from md group by make_slug) x), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(jsonb_build_object('topic', t.k, 'n', t.n) order by t.at) from (
      select k, at, (select count(*) from s where s.topic = k) n from unnest(article_topics(coalesce(v_section, ''))) with ordinality z(k, at)) t where t.n > 0), '[]'::jsonb))
    into r;
  return r;
end $$;

-- What there is to read about a make, or one of its models: reviews first (the makes pages and the showroom)
create or replace function public.articles_about(p_make text, p_model text default null, p_limit int default 4) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(article_card(a) order by a.section <> 'reviews', a.published_at desc), '[]'::jsonb) from (
    select * from articles b where b.status = 'live' and b.section in ('reviews', 'news', 'features') and b.make_slug = p_make and (p_model is null or b.model_slug = p_model)
     order by b.section <> 'reviews', b.published_at desc limit least(greatest(p_limit, 1), 12)) a
$$;

-- What the sitemap lists: our own (a publisher's is theirs to be found by), and whether there's anything to read
create or replace function public.articles_sitemap() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('sections', coalesce((select jsonb_agg(k order by at) from unnest(article_sections()) with ordinality x(k, at)
      where exists (select 1 from articles a where a.status = 'live' and a.section = k)), '[]'::jsonb),
    'articles', coalesce((select jsonb_agg(jsonb_build_object('section', section, 'slug', slug, 'at', coalesce(changed_at, published_at)) order by published_at desc)
      from articles where status = 'live' and feed_id is null), '[]'::jsonb))
$$;

-- ---- our team's
create or replace function public.article_slug(p_title text, p_id bigint default null) returns text
language plpgsql stable set search_path = public as $$
declare v text := trim(both '-' from left(dealer_make_slug(p_title), 80)); v_try text; i int := 1;
begin
  if char_length(coalesce(v, '')) < 3 then v := 'article'; end if;
  v_try := v;
  -- (/api/articles/list is a page of them, so none is called that)
  while v_try = 'list' or exists (select 1 from articles where slug = v_try and id is distinct from p_id) loop i := i + 1; v_try := v || '-' || i; end loop;
  return v_try;
end $$;

create or replace function public.article_staff_doc(a public.articles) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'slug', a.slug, 'section', a.section, 'topic', a.topic, 'title', a.title, 'standfirst', a.standfirst, 'source', a.source, 'body', a.body, 'words', a.words,
    'author', a.author, 'author_role', a.author_role, 'picture', a.picture, 'make', a.make, 'model', a.model, 'year', a.year, 'money', a.money, 'money_by', a.money_by, 'flagged', a.flagged, 'driven', a.driven,
    'status', a.status, 'published_at', a.published_at, 'changed_at', a.changed_at, 'checked_on', a.checked_on, 'down_why', a.down_why, 'original', a.original, 'feed', a.feed_id,
    'publisher', (select name from article_feeds f where f.id = a.feed_id), 'made_at', a.made_at, 'edited_at', a.edited_at,
    'edited_by', (select coalesce(nullif(first_name, ''), 'Someone') from profiles where id = coalesce(a.edited_by, a.made_by)),
    -- advice goes out of date: a year after someone last checked its facts, it's due again
    'due', a.status = 'live' and a.section in ('buying', 'selling') and coalesce(a.checked_on, (a.published_at at time zone 'Australia/Brisbane')::date)
      < (now() at time zone 'Australia/Brisbane')::date - (article_limits()->>'checkDays')::int)
$$;

create or replace function public.admin_articles(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_status text := nullif(p->>'status', ''); v_section text := nullif(p->>'section', ''); v_q text := lower(btrim(left(coalesce(p->>'q', ''), 80)));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'counts', jsonb_build_object('draft', (select count(*) from articles where status = 'draft'), 'live', (select count(*) from articles where status = 'live'),
      'down', (select count(*) from articles where status = 'down'), 'due', (select count(*) from articles a where (article_staff_doc(a)->>'due')::boolean)),
    'items', coalesce((select jsonb_agg(article_staff_doc(a) - 'body' - 'source' order by a.status <> 'draft', coalesce(a.published_at, a.made_at) desc, a.id desc) from (
      select * from articles b where (v_status is null or v_status = 'due' or b.status = v_status) and (v_section is null or b.section = v_section) and (v_q = '' or position(v_q in b.search) > 0)
         and (v_status is distinct from 'due' or (article_staff_doc(b)->>'due')::boolean)
       order by b.status <> 'draft', coalesce(b.published_at, b.made_at) desc, b.id desc limit 200) a), '[]'::jsonb),
    'feeds', coalesce((select jsonb_agg(to_jsonb(f) - 'made_by' || jsonb_build_object('live', (select count(*) from articles a where a.feed_id = f.id and a.status = 'live'),
      'waiting', (select count(*) from articles a where a.feed_id = f.id and a.status = 'draft')) order by lower(f.name)) from article_feeds f), '[]'::jsonb));
end $$;

create or replace function public.admin_article(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a articles%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from articles where id = p_id;
  if a.id is null then raise exception 'article:we couldn''t find that article'; end if;
  return article_staff_doc(a);
end $$;

-- Saving one: ours as it's typed (the API reads it into blocks first), and of a publisher's only where it goes, what it's
-- about and whether anyone paid for it
create or replace function public.admin_article_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lim jsonb := article_limits(); a articles%rowtype; v_id bigint := (p->>'id')::bigint; v_new boolean := v_id is null;
  v_section text := coalesce(p->>'section', ''); v_topic text := nullif(p->>'topic', ''); v_title text := regexp_replace(btrim(coalesce(p->>'title', '')), '\s+', ' ', 'g');
  v_stand text := regexp_replace(btrim(coalesce(p->>'standfirst', '')), '\s+', ' ', 'g'); v_author text := nullif(regexp_replace(btrim(coalesce(p->>'author', '')), '\s+', ' ', 'g'), '');
  v_role text := nullif(regexp_replace(btrim(coalesce(p->>'author_role', '')), '\s+', ' ', 'g'), ''); v_money text := nullif(p->>'money', ''); v_by text := nullif(btrim(coalesce(p->>'money_by', '')), '');
  v_make text := nullif(btrim(coalesce(p->>'make', '')), ''); v_model text := nullif(btrim(coalesce(p->>'model', '')), ''); v_year smallint := (nullif(p->>'year', ''))::smallint; v_changed boolean;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not v_new then
    select * into a from articles where id = v_id for update;
    if a.id is null then raise exception 'article:we couldn''t find that article'; end if;
  end if;
  if not (v_section = any (article_sections())) then raise exception 'article:choose the section it goes in'; end if;
  if v_topic is not null and not (v_topic = any (article_topics(v_section))) then raise exception 'article:choose what it''s gathered under'; end if;
  if char_length(coalesce(v_make, '')) > 40 or char_length(coalesce(v_model, '')) > 60 then raise exception 'article:check the make and model it''s about'; end if;
  if v_model is not null and v_make is null then raise exception 'article:say the make too, or leave the model out'; end if;
  if v_year is not null and (v_year < 1900 or v_year > extract(year from now())::int + 2) then raise exception 'article:check the year'; end if;
  if a.feed_id is not null then
    -- a publisher's words are theirs: where it goes and what it's about are ours to say
    if v_money is not null and v_money not in ('none', 'lent', 'paid') then raise exception 'article:say whether anyone paid for it or lent us anything for it'; end if;
    if v_money in ('lent', 'paid') and (v_by is null or char_length(v_by) > 80) then raise exception 'article:say who paid for it, or lent us what it''s about, in up to 80 characters'; end if;
    if a.status = 'live' and a.flagged and v_money is null then raise exception 'article:say whether anyone paid for it or lent us anything for it'; end if;
    update articles set section = v_section, topic = v_topic, make = v_make, model = v_model, year = v_year, money = v_money, money_by = case when v_money in ('lent', 'paid') then v_by end,
      edited_by = auth.uid(), edited_at = now() where id = a.id returning * into a;
    return article_staff_doc(a);
  end if;
  if char_length(v_title) < (lim->>'titleMin')::int or char_length(v_title) > (lim->>'titleMax')::int then raise exception 'article:its title is 5 to 140 characters'; end if;
  if char_length(v_stand) > (lim->>'standfirstMax')::int then raise exception 'article:the line under its title is up to 300 characters'; end if;
  if char_length(coalesce(p->>'source', '')) > (lim->>'sourceMax')::int then raise exception 'article:it''s too long: up to 60,000 characters'; end if;
  if char_length(coalesce(v_author, '')) > (lim->>'authorMax')::int or char_length(coalesce(v_role, '')) > (lim->>'roleMax')::int then raise exception 'article:who wrote it, and what they do, are up to 80 characters each'; end if;
  if v_money is not null and v_money not in ('none', 'lent', 'paid') then raise exception 'article:say whether anyone paid for it or lent us anything for it'; end if;
  if v_money in ('lent', 'paid') and (v_by is null or char_length(v_by) > 80) then raise exception 'article:say who paid for it, or lent us what it''s about, in up to 80 characters'; end if;
  if v_new then
    insert into articles (slug, section, topic, title, standfirst, source, body, words, author, author_role, picture, make, model, year, money, money_by, driven, checked_on, made_by)
    values (article_slug(coalesce(nullif(p->>'slug', ''), v_title)), v_section, v_topic, v_title, v_stand, p->>'source', coalesce(p->'body', '[]'::jsonb), coalesce((p->>'words')::int, 0), v_author, v_role,
      nullif(p->'picture', 'null'::jsonb), v_make, v_model, v_year, v_money, case when v_money in ('lent', 'paid') then v_by end, coalesce((p->>'driven')::boolean, false),
      nullif(p->>'checked_on', '')::date, auth.uid()) returning * into a;
    return article_staff_doc(a);
  end if;
  v_changed := a.status = 'live' and (a.title, a.standfirst, a.body) is distinct from (v_title, v_stand, coalesce(p->'body', '[]'::jsonb));
  if a.status = 'live' then perform article_ready(a.id, v_section, v_topic, v_stand, coalesce(p->'body', '[]'::jsonb), v_author, v_money, coalesce((p->>'driven')::boolean, false)); end if;
  update articles set section = v_section, topic = v_topic, title = v_title, standfirst = v_stand, source = p->>'source', body = coalesce(p->'body', '[]'::jsonb), words = coalesce((p->>'words')::int, 0),
    author = v_author, author_role = v_role, picture = nullif(p->'picture', 'null'::jsonb), make = v_make, model = v_model, year = v_year, money = v_money,
    money_by = case when v_money in ('lent', 'paid') then v_by end, driven = coalesce((p->>'driven')::boolean, false), checked_on = nullif(p->>'checked_on', '')::date,
    -- its address stays once anyone could have it
    slug = case when a.published_at is null then article_slug(coalesce(nullif(p->>'slug', ''), v_title), a.id) else a.slug end,
    changed_at = case when v_changed then now() else a.changed_at end, edited_by = auth.uid(), edited_at = now()
   where id = a.id returning * into a;
  return article_staff_doc(a);
end $$;

-- What one of ours needs before anyone reads it: who wrote it, what it's about in a line, and whether anyone paid for it. A
-- review of ours is by someone who drove the car
create or replace function public.article_ready(p_id bigint, p_section text, p_topic text, p_stand text, p_body jsonb, p_author text, p_money text, p_driven boolean) returns void
language plpgsql stable set search_path = public as $$
begin
  if jsonb_array_length(coalesce(p_body, '[]'::jsonb)) = 0 then raise exception 'article:there''s nothing in it yet'; end if;
  if char_length(coalesce(p_stand, '')) < (article_limits()->>'standfirstMin')::int then raise exception 'article:say what it''s about in the line under its title, in at least 20 characters'; end if;
  if p_author is null then raise exception 'article:say who wrote it'; end if;
  if p_section in ('buying', 'selling') and p_topic is null then raise exception 'article:choose what it''s gathered under'; end if;
  if p_money is null then raise exception 'article:say whether anyone paid for it or lent us anything for it'; end if;
  if p_section = 'reviews' and not p_driven then raise exception 'article:a review is by someone who''s driven it. Say they have, or put it somewhere else'; end if;
end $$;

create or replace function public.admin_article_do(p_id bigint, p_do text, p_why text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a articles%rowtype; v_why text := btrim(coalesce(p_why, ''));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from articles where id = p_id for update;
  if a.id is null then raise exception 'article:we couldn''t find that article'; end if;
  if p_do = 'publish' then
    if a.status = 'live' then raise exception 'article:it''s up already'; end if;
    if a.feed_id is null then perform article_ready(a.id, a.section, a.topic, a.standfirst, a.body, a.author, a.money, a.driven);
    elsif jsonb_array_length(a.body) = 0 then raise exception 'article:there''s nothing in it yet';
    elsif a.flagged and a.money is null then raise exception 'article:say whether anyone paid for it or lent us anything for it'; end if;
    update articles set status = 'live', published_at = coalesce(a.published_at, now()), down_why = null, edited_by = auth.uid(), edited_at = now() where id = a.id returning * into a;
  elsif p_do = 'down' then
    if a.status <> 'live' then raise exception 'article:it isn''t up'; end if;
    if char_length(v_why) not between 5 and 300 then raise exception 'reason_needed'; end if;
    update articles set status = 'down', down_why = v_why, edited_by = auth.uid(), edited_at = now() where id = a.id returning * into a;
  elsif p_do = 'checked' then
    if a.section not in ('buying', 'selling') then raise exception 'article:only advice is checked again'; end if;
    update articles set checked_on = (now() at time zone 'Australia/Brisbane')::date, edited_by = auth.uid(), edited_at = now() where id = a.id returning * into a;
  elsif p_do = 'delete' then
    if a.published_at is not null or a.feed_id is not null then raise exception 'article:only a draft nobody has read can be deleted. Take this one down instead'; end if;
    delete from articles where id = a.id;
    return jsonb_build_object('deleted', a.id, 'body', a.body, 'picture', a.picture);
  else raise exception 'article:choose what to do with it'; end if;
  return article_staff_doc(a);
end $$;

-- A publisher: none is read before someone has written down their permission
create or replace function public.admin_article_feed_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id bigint := (p->>'id')::bigint; f article_feeds%rowtype; v_name text := regexp_replace(btrim(coalesce(p->>'name', '')), '\s+', ' ', 'g'); v_site text := btrim(coalesce(p->>'site', ''));
  v_address text := btrim(coalesce(p->>'address', '')); v_section text := coalesce(nullif(p->>'section', ''), 'auto'); v_agreement text := btrim(coalesce(p->>'agreement', ''));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_name) not between 2 and 60 then raise exception 'article_feed:the publisher''s name is 2 to 60 characters'; end if;
  if not dealer_service_link_ok(v_site) then raise exception 'article_feed:give the full https:// address of their website'; end if;
  if v_address !~ '^https://[^\s"<>]+$' or char_length(v_address) not between 12 and 500 then raise exception 'article_feed:give the full https:// address of their feed'; end if;
  if v_section not in ('auto', 'reviews', 'news', 'features') then raise exception 'article_feed:choose where their pieces go'; end if;
  if char_length(v_agreement) not between 10 and 500 then raise exception 'article_feed:say who gave us their permission in writing, when, and what for, in 10 to 500 characters'; end if;
  if exists (select 1 from article_feeds where address = v_address and id is distinct from v_id) then raise exception 'article_feed:that feed is here already'; end if;
  if v_id is null then
    insert into article_feeds (name, site, address, section, auto, running, agreement, made_by)
    values (v_name, v_site, v_address, v_section, coalesce((p->>'auto')::boolean, false), coalesce((p->>'running')::boolean, false), v_agreement, auth.uid()) returning * into f;
  else
    select * into f from article_feeds where id = v_id for update;
    if f.id is null then raise exception 'article_feed:we couldn''t find that publisher'; end if;
    if f.ended_at is not null and coalesce((p->>'running')::boolean, false) and v_agreement = f.agreement then
      raise exception 'article_feed:their permission ended, so say who gave us a new one in writing, when, and what for';
    end if;
    update article_feeds set name = v_name, site = v_site, section = v_section, auto = coalesce((p->>'auto')::boolean, false), running = coalesce((p->>'running')::boolean, false), agreement = v_agreement,
      read_at = case when address = v_address then read_at end, address = v_address, problem = case when address = v_address then problem end,
      ended_at = case when coalesce((p->>'running')::boolean, false) then null else ended_at end, ended_why = case when coalesce((p->>'running')::boolean, false) then null else ended_why end
     where id = v_id returning * into f;
  end if;
  perform article_feeds_mark();
  return to_jsonb(f) - 'made_by';
end $$;

-- Their permission ends: everything of theirs goes, so nothing of theirs is kept here without it. The API takes their
-- pictures out of storage too ('pictures': every one of theirs)
create or replace function public.admin_article_feed_end(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_why text := btrim(coalesce(p_why, '')); n int; v_pictures jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) not between 5 and 300 then raise exception 'reason_needed'; end if;
  update article_feeds set running = false, ended_at = now(), ended_why = v_why, problem = null where id = p_id;
  if not found then raise exception 'article_feed:we couldn''t find that publisher'; end if;
  select coalesce(jsonb_agg(distinct x.path), '[]'::jsonb) into v_pictures from (
    select a.picture->>'path' path from articles a where a.feed_id = p_id
    union all select b->>'path' from articles a, jsonb_array_elements(a.body) b where a.feed_id = p_id and b->>'t' = 'img') x where x.path is not null;
  with gone as (delete from articles where feed_id = p_id returning status) select count(*) filter (where status = 'live') into n from gone;
  perform article_feeds_mark();
  return jsonb_build_object('id', p_id, 'down', n, 'pictures', v_pictures);
end $$;

-- ---- the API's, reading a publisher's feed each hour
-- for Site health: how many are read, and each that hasn't come through for six hours, with why
create or replace function public.article_feeds_mark() returns void
language sql security definer set search_path = public as $$
  insert into health_marks (key, at, value)
  select 'article_feeds', now(), jsonb_build_object('running', count(*), 'waiting', (select count(*) from articles a where a.status = 'draft' and a.feed_id is not null),
      'failing', coalesce(jsonb_agg(jsonb_build_object('name', name, 'since', coalesce(ok_at, made_at), 'problem', problem) order by lower(name))
        filter (where problem is not null and coalesce(ok_at, made_at) < now() - interval '6 hours'), '[]'::jsonb))
    from article_feeds where running
  on conflict (key) do update set at = excluded.at, value = excluded.value
$$;
create or replace function public.article_feeds_due(p_now timestamptz default now()) returns setof public.article_feeds
language sql security definer set search_path = public as $$
  update article_feeds f set read_at = p_now where f.id in (
    select id from article_feeds where running and (read_at is null or read_at < p_now - interval '55 minutes') order by read_at nulls first limit 5 for update skip locked) returning f.*
$$;
create or replace function public.article_feed_known(p_feed bigint, p_guids text[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(guid, jsonb_build_object('id', id, 'at', coalesce(changed_at, published_at, made_at))), '{}'::jsonb) from articles where feed_id = p_feed and guid = any (p_guids)
$$;
create or replace function public.article_feed_put(p_feed bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f article_feeds%rowtype; a articles%rowtype; v_title text := left(btrim(coalesce(p->>'title', '')), 140); v_at timestamptz := least(coalesce((p->>'published_at')::timestamptz, now()), now());
  v_changed timestamptz := case when p->>'changed_at' is not null then least((p->>'changed_at')::timestamptz, now()) end; v_live boolean; v_had jsonb; v_held boolean;
begin
  select * into f from article_feeds where id = p_feed;
  if f.id is null or not f.running then return null; end if;
  if char_length(v_title) < 5 or coalesce(p->>'guid', '') = '' then return null; end if;
  select * into a from articles where feed_id = p_feed and guid = left(p->>'guid', 500) for update;
  if a.id is not null then
    -- the publisher changed it: their words, not where our team put it. If it says now that somebody paid for it, it waits for
    -- one of us again, as it would have if it had come that way
    v_held := coalesce((p->>'hold')::boolean, false) and not a.flagged and a.money is distinct from 'paid';
    v_had := jsonb_build_object('body', a.body, 'picture', a.picture);
    update articles set title = v_title, standfirst = left(coalesce(p->>'standfirst', ''), 300), body = p->'body', words = coalesce((p->>'words')::int, 0), author = left(nullif(p->>'author', ''), 80),
      picture = nullif(p->'picture', 'null'::jsonb), original = p->>'original', changed_at = coalesce(v_changed, now()),
      flagged = a.flagged or coalesce((p->>'hold')::boolean, false), status = case when v_held and a.status = 'live' then 'draft' else a.status end,
      money = case when not v_held then a.money end, money_by = case when not v_held then a.money_by end where id = a.id;
    return jsonb_build_object('id', a.id, 'new', false, 'had', v_had);
  end if;
  -- anything that says it was paid for waits for one of us, whatever was agreed
  v_live := f.auto and not coalesce((p->>'hold')::boolean, false) and jsonb_array_length(coalesce(p->'body', '[]'::jsonb)) > 0;
  insert into articles (slug, section, title, standfirst, body, words, author, picture, make, model, year, status, published_at, changed_at, feed_id, guid, original, flagged)
  values (article_slug(v_title), case when p->>'section' in ('reviews', 'news', 'features') then p->>'section' else 'news' end, v_title, left(coalesce(p->>'standfirst', ''), 300), coalesce(p->'body', '[]'::jsonb),
    coalesce((p->>'words')::int, 0), left(nullif(p->>'author', ''), 80), nullif(p->'picture', 'null'::jsonb), left(nullif(p->>'make', ''), 40), left(nullif(p->>'model', ''), 60), (nullif(p->>'year', ''))::smallint,
    case when v_live then 'live' else 'draft' end, v_at, v_changed, p_feed, left(p->>'guid', 500), p->>'original', coalesce((p->>'hold')::boolean, false)) returning * into a;
  return jsonb_build_object('id', a.id, 'new', true, 'live', v_live);
end $$;
create or replace function public.article_feed_read(p_feed bigint, p_problem text) returns void
language sql security definer set search_path = public as $$
  update article_feeds set problem = left(p_problem, 300), ok_at = case when p_problem is null then now() else ok_at end where id = p_feed;
  select article_feeds_mark();
$$;
-- pictures no article has any more, of those one had: the API takes them out of storage
create or replace function public.article_pictures_gone(p_paths text[]) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x), '{}') from unnest(p_paths) x where not exists (select 1 from articles a where a.picture->>'path' = x or a.body @> jsonb_build_array(jsonb_build_object('t', 'img', 'path', x)))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The New Car Showroom
-- ---------------------------------------------------------------------------------------------------------------------
-- What a data company sends about each new model: its versions, each with its drive-away price where they have it, and what
-- it's like. Never more than what they say, and the whole price or none (register section 118)
create table public.new_car_models (
  id text primary key check (char_length(id) between 1 and 100),
  make text not null check (char_length(make) between 2 and 40), model text not null check (char_length(model) between 1 and 60),
  make_slug text generated always as (public.dealer_make_slug(make)) stored,
  model_slug text generated always as (public.dealer_make_slug(model)) stored,
  year smallint not null, kind text,
  -- where its prices are worked out for: a drive-away price has that state's own charges in it
  price_state text check (price_state in ('QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT')),
  variants jsonb not null default '[]'::jsonb check (jsonb_typeof(variants) = 'array'),
  source text not null, run bigint not null, loaded_at timestamptz not null default now()
);
create index new_car_models_slug on public.new_car_models (make_slug, model_slug, year desc);
alter table public.new_car_models enable row level security;
revoke all on public.new_car_models from anon, authenticated;

-- shown once there's something in it ("auto"), always, never, or a partner's own showroom in its place
insert into public.settings (key, value) values ('new_cars', '{"show": "auto"}'::jsonb) on conflict (key) do nothing;

-- (this one and the next pin no search path, so Postgres can put them inside what asks and use its indexes: they name their
-- tables in full instead, and only the functions below can run them)
create or replace function public.new_car_listings() returns setof public.lots
language sql stable as $$
  select * from public.lots l where l.status = 'live' and l.category = 'cars' and l.condition in ('new', 'demo') and l.make is not null and l.model is not null
$$;

-- what a data company has sent, while it's fresh: read again each day, and a price a week old is gone by itself rather than wrong
create or replace function public.new_cars_fresh() returns setof public.new_car_models
language sql stable as $$
  select * from public.new_car_models m where m.loaded_at > now() - interval '7 days'
$$;

-- whether the showroom is on, and whose: what every menu goes by
create or replace function public.new_cars_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when s.v->>'show' = 'partner' then jsonb_build_object('show', 'partner', 'name', s.v->>'name', 'url', s.v->>'url')
              when s.v->>'show' = 'on' or (coalesce(s.v->>'show', 'auto') = 'auto' and (exists (select 1 from new_car_listings()) or exists (select 1 from new_cars_fresh()))) then jsonb_build_object('show', 'ours') end
    from (select coalesce((select value from settings where key = 'new_cars'), '{}'::jsonb) v) s
$$;

-- every make with a new car or a demonstrator here, or that a data company has: A to Z
create or replace function public.new_cars_home() returns jsonb
language sql stable security definer set search_path = public as $$
  with l as (select dealer_make_slug(make) ms, make, dealer_make_slug(model) md, condition, kind from new_car_listings()),
  a as (select ms, mode() within group (order by make) make, count(*) filter (where condition = 'new') n, count(*) filter (where condition = 'demo') d from l group by ms),
  b as (select make_slug ms, min(make) make from new_cars_fresh() group by make_slug),
  c as (select ms, count(*) models from (select ms, md from l union select make_slug, model_slug from new_cars_fresh()) x group by ms)
  select jsonb_build_object('makes', coalesce((select jsonb_agg(jsonb_build_object('make', coalesce(b.make, a.make), 'slug', c.ms, 'models', c.models, 'new', coalesce(a.n, 0), 'demo', coalesce(a.d, 0))
      order by lower(coalesce(b.make, a.make))) from c left join a on a.ms = c.ms left join b on b.ms = c.ms), '[]'::jsonb),
    'new', (select count(*) from l where condition = 'new'), 'demo', (select count(*) from l where condition = 'demo'),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'n', n) order by n desc, kind) from (select kind, count(*) n from l where kind is not null and condition = 'new' group by kind) k), '[]'::jsonb),
    'latest', coalesce((select jsonb_agg(id order by published_at desc nulls last, id desc) from (select id, published_at from new_car_listings() order by published_at desc nulls last, id desc limit 8) t), '[]'::jsonb))
$$;

-- one make's models: how many of each are here, what the cheapest asks, and a picture from the newest
create or replace function public.new_cars_make(p_make text) returns jsonb
language sql stable security definer set search_path = public as $$
  with l as (select *, dealer_make_slug(model) md from new_car_listings() where dealer_make_slug(make) = p_make),
  a as (select md, mode() within group (order by model) model, count(*) filter (where condition = 'new') n, count(*) filter (where condition = 'demo') d,
          min(asking_price) filter (where method = 'classified' and price_type <> 'poa')::int least,
          (array_agg((select path from lot_photos p where p.lot_id = l.id order by p.sort limit 1) order by published_at desc nulls last))[1] picture, (array_agg(kind order by published_at desc nulls last))[1] kind from l group by md),
  b as (select distinct on (model_slug) model_slug md, model, year, kind, price_state, (select min((v->>'price')::int) from jsonb_array_elements(variants) v) least from new_cars_fresh() where make_slug = p_make order by model_slug, year desc),
  c as (select md from a union select md from b)
  select case when exists (select 1 from c) then jsonb_build_object('slug', p_make,
    'make', coalesce((select make from new_cars_fresh() where make_slug = p_make limit 1), (select mode() within group (order by make) from l)),
    'new', (select count(*) from l where condition = 'new'), 'demo', (select count(*) from l where condition = 'demo'),
    'used', (select count(*) from lots where status = 'live' and category = 'cars' and coalesce(condition, 'used') = 'used' and dealer_make_slug(make) = p_make),
    'models', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('model', coalesce(b.model, a.model), 'slug', c.md, 'kind', coalesce(b.kind, a.kind), 'year', b.year, 'new', coalesce(a.n, 0), 'demo', coalesce(a.d, 0),
        'here_from', a.least, 'from', b.least, 'state', case when b.least is not null then b.price_state end, 'picture', a.picture)) order by coalesce(a.n, 0) + coalesce(a.d, 0) = 0, lower(coalesce(b.model, a.model)))
      from c left join a on a.md = c.md left join b on b.md = c.md),
    'latest', coalesce((select jsonb_agg(id order by published_at desc nulls last, id desc) from (select id, published_at from l order by published_at desc nulls last, id desc limit 8) t), '[]'::jsonb)) end
$$;

-- one model: what's here (the cheapest first, then the ones without a price to go by), its versions if a data company has them,
-- and how many used ones there are
create or replace function public.new_cars_model(p_make text, p_model text) returns jsonb
language sql stable security definer set search_path = public as $$
  with l as (select * from new_car_listings() where dealer_make_slug(make) = p_make and dealer_make_slug(model) = p_model),
  m as (select * from new_cars_fresh() where make_slug = p_make and model_slug = p_model order by year desc limit 1)
  select case when exists (select 1 from l) or exists (select 1 from m) then jsonb_strip_nulls(jsonb_build_object('make_slug', p_make, 'slug', p_model,
    'make', coalesce((select make from m), (select mode() within group (order by make) from l)), 'model', coalesce((select model from m), (select mode() within group (order by model) from l)),
    'new', (select count(*) from l where condition = 'new'), 'demo', (select count(*) from l where condition = 'demo'),
    'used', (select count(*) from lots where status = 'live' and category = 'cars' and coalesce(condition, 'used') = 'used' and dealer_make_slug(make) = p_make and dealer_make_slug(model) = p_model),
    'ids', coalesce((select jsonb_agg(id order by price nulls last, published_at desc) from (
      select id, published_at, nullif(coalesce(asking_price, greatest(current_bid, start_price)), 0) price from l order by 3 nulls last, 2 desc limit 48) t), '[]'::jsonb),
    'versions', (select jsonb_build_object('year', year, 'state', price_state, 'source', source, 'at', loaded_at, 'rows', variants) from m))) end
$$;

-- what the sitemap lists of it, while it's ours: every model there's a page for, as its make's and its own name in an address
create or replace function public.new_cars_sitemap() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when new_cars_state()->>'show' = 'ours' then coalesce((select jsonb_agg(x.ms || '/' || x.md order by x.ms, x.md) from (
    select dealer_make_slug(make) ms, dealer_make_slug(model) md from new_car_listings() union select make_slug, model_slug from new_cars_fresh()) x), '[]'::jsonb) end
$$;

-- the showroom's page for the car a piece is about: its model's, else its make's, while there is one and the showroom's ours
create or replace function public.new_cars_place(p_make text, p_model text) returns text
language sql stable security definer set search_path = public as $$
  select case when new_cars_state()->>'show' = 'ours' then (select x.ms || case when x.md = p_model then '/' || x.md else '' end from (
    select dealer_make_slug(make) ms, dealer_make_slug(model) md from new_car_listings() union select make_slug, model_slug from new_cars_fresh()) x
    where x.ms = p_make order by x.md is distinct from p_model limit 1) end
$$;

-- What a data company sends, a part at a time (each run its own number). The last part takes what wasn't in it away; but if
-- more of what we had is missing than came, it's half an answer: nothing's taken away, and Site health says so
create or replace function public.new_car_load(p_rows jsonb, p_run bigint, p_source text, p_done boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_in int; v_had int; v_gone int := 0;
begin
  insert into new_car_models (id, make, model, year, kind, price_state, variants, source, run, loaded_at)
  select r.id, btrim(r.make), btrim(r.model), r.year, nullif(r.kind, ''), r.price_state, coalesce(r.variants, '[]'::jsonb), p_source, p_run, now()
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) r(id text, make text, model text, year smallint, kind text, price_state text, variants jsonb)
  on conflict (id) do update set make = excluded.make, model = excluded.model, year = excluded.year, kind = excluded.kind, price_state = excluded.price_state, variants = excluded.variants,
    source = excluded.source, run = excluded.run, loaded_at = excluded.loaded_at;
  if p_done then
    select count(*) filter (where run = p_run), count(*) filter (where run <> p_run) into v_in, v_had from new_car_models;
    if v_had > v_in then raise exception 'new_cars_short: % models came, and % we had weren''t among them', v_in, v_had; end if;
    delete from new_car_models where run <> p_run;
    get diagnostics v_gone = row_count;
    insert into health_marks (key, at, value) values ('new_cars', now(), jsonb_build_object('models', v_in, 'gone', v_gone, 'source', p_source))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  end if;
  return jsonb_build_object('models', (select count(*) from new_car_models where run = p_run), 'gone', v_gone);
end $$;

-- ---- our team's
create or replace function public.admin_new_cars() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object('settings', coalesce((select value from settings where key = 'new_cars'), '{}'::jsonb), 'state', new_cars_state(),
    'new', (select count(*) from new_car_listings() where condition = 'new'), 'demo', (select count(*) from new_car_listings() where condition = 'demo'),
    'businesses', (select count(distinct seller_id) from new_car_listings()),
    'models', (select count(*) from new_cars_fresh()), 'makes', (select count(distinct make_slug) from new_cars_fresh()),
    'mark', (select jsonb_build_object('at', at, 'value', value) from health_marks where key = 'new_cars'));
end $$;
create or replace function public.admin_new_cars_set(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_show text := coalesce(p->>'show', ''); v_name text := btrim(coalesce(p->>'name', '')); v_url text := btrim(coalesce(p->>'url', ''));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_show not in ('auto', 'on', 'off', 'partner') then raise exception 'new_cars:choose what the menu opens'; end if;
  if v_show = 'partner' and (char_length(v_name) not between 2 and 60 or v_url !~ '^https://[^\s"<>]+$' or char_length(v_url) not between 12 and 500) then
    raise exception 'new_cars:give the partner''s name, and the full https:// address of their showroom';
  end if;
  insert into settings (key, value) values ('new_cars', jsonb_strip_nulls(jsonb_build_object('show', v_show, 'name', nullif(v_name, ''), 'url', nullif(v_url, ''))))
  on conflict (key) do update set value = excluded.value;
  return admin_new_cars();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what: anyone reads through the API; writing one is our team's, and a feed is the API's alone
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['lot_condition_rules()', 'article_card(articles)', 'article_get(text)', 'articles_home()', 'articles_list(jsonb)', 'articles_about(text, text, int)', 'articles_sitemap()',
      'article_slug(text, bigint)', 'article_staff_doc(articles)', 'article_ready(bigint, text, text, text, jsonb, text, text, boolean)', 'article_feeds_due(timestamptz)', 'article_feed_known(bigint, text[])',
      'article_feed_put(bigint, jsonb)', 'article_feed_read(bigint, text)', 'article_pictures_gone(text[])', 'article_feeds_mark()', 'new_car_listings()', 'new_cars_fresh()', 'new_cars_state()', 'new_cars_home()', 'new_cars_make(text)',
      'new_cars_model(text, text)', 'new_cars_sitemap()', 'new_cars_place(text, text)', 'new_car_load(jsonb, bigint, text, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_articles(jsonb)', 'admin_article(bigint)', 'admin_article_save(jsonb)', 'admin_article_do(bigint, text, text)', 'admin_article_feed_save(jsonb)',
      'admin_article_feed_end(bigint, text)', 'admin_new_cars()', 'admin_new_cars_set(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array['condition_limits()', 'condition_word(text)', 'article_limits()', 'article_sections()', 'article_topics(text)'] loop
    execute format('grant execute on function public.%s to anon, authenticated, service_role', f);
  end loop;
end $$;

-- The terms say what new and a demonstrator are (seller terms section 3), and the website terms what our articles are (section 5)
update public.settings set value = value || '{"buyer_version": "2026-12-31", "seller_version": "2026-12-31"}'::jsonb where key = 'terms';
