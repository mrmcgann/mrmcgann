-- Who's who (build 29 of the comparison): a name is a name, and nobody's says it's us.
--
-- A member's first name, a business's name and a store's go in emails we send to other people: "Tia sent you a message about your HiLux", "Join
-- the Westside Trucks team on Tyrebiter". Whoever typed "Tyrebiter Security" there, or "Your account is locked", would have us send it for them,
-- from our own address, to anybody they liked. So:
-- * nobody's name says it's Tyrebiter, or our team, in letters that only look like ours either;
-- * a person's name is one: letters, spaces, hyphens and apostrophes, and none of the words these things are made of;
-- * a business's or a store's has no web address, email address or phone number in it;
-- * a store keeps the name our team looked at until they've looked at another (Admin, Stores);
-- * a listing's title can't say it's from us: it goes to everybody whose saved search it's in.
--
-- The emails with somebody else's words in them say so themselves (src/lib/outboxWords.ts).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What a name looks like to somebody reading it
-- ---------------------------------------------------------------------------------------------------------------------

-- Small letters without their marks; each letter of another alphabet, number or sign that passes for one of ours as that one (y and l as i, so
-- "tirebiter" and "tyreblter" are read as ours is); nothing else; and no letter twice running. Only as far into it as any of our names goes
-- (the longest is 120): reading a whole book for letters twice running would take the database all day.
create or replace function public.name_seen(p text) returns text
language sql immutable parallel safe as $$
  select regexp_replace(regexp_replace(translate(lower(left(normalize(left(coalesce(p, ''), 200), NFKD), 400)),
    'аАαΑᴀ4@вВьЬбБβΒʙ8сСϲᴄԁđᴅеЕэзЗεΕᴇ3€ɡ9нНһΗħʜіІӏɪΙιıɩ1!|lŀłʟуУυΥʏyјЈкКκΚᴋмМΜᴍпПηΝɴоОοΟσøᴏ0рРρΡᴘгГʀѕЅ5$ꜱтТτΤŧᴛ7+νωᴡхХχΧᴢ2',
    'aaaaaaabbbbbbbbbbccccdddeeeeeeeeeegghhhhhhiiiiiiiiiiiiiiiiiiiiijjkkkkkmmmmnnnnnooooooooppppprrrsssssttttttttvwwxxxxzz'), '[^a-z]', '', 'g'), '(.)\1+', '\1', 'g')
$$;

create or replace function public.says_its_us(p text) returns boolean
language sql immutable parallel safe as $$ select public.name_seen(p) like '%tirebiter%' $$;

-- What's wrong with a person's name (either of them), in words, or nothing.
create or replace function public.person_name_problem(p text) returns text
language sql immutable parallel safe as $$
  select case
    when public.says_its_us(v) or public.name_seen(v) = any (select public.name_seen(x) from unnest(array['admin', 'administrator', 'moderator', 'support',
      'support team', 'staff', 'official', 'help desk', 'customer service', 'customer support', 'customer care', 'security', 'security team', 'trust and safety',
      'trust & safety', 'fraud team', 'the team', 'accounts team', 'billing team', 'payments team']) x)
      then 'That name is kept for Tyrebiter''s own team.'
    when char_length(v) > 40 then 'A name is 40 characters at most.'
    when v ~ '[][0-9@:/\\<>{}()|"#$%^&*_+=~!?;,[:cntrl:]]' or v ~ '\.[^ .]{2,}' or cardinality(string_to_array(v, ' ')) > 5
      or exists (select 1 from regexp_split_to_table(lower(v), '[^a-z]+') w where w = any (array['account', 'accounts', 'password', 'passcode', 'verify', 'verified',
        'verification', 'locked', 'suspended', 'urgent', 'warning', 'payment', 'payments', 'refund', 'payid', 'login', 'invoice', 'whatsapp', 'telegram', 'www', 'http', 'https']))
      then 'Use your own name: letters, spaces, hyphens and apostrophes.'
  end from (select btrim(regexp_replace(left(coalesce(p, ''), 1000), '[ \t\n\r]+', ' ', 'g')) as v) x
$$;

-- And with a business's, or a store's.
create or replace function public.business_name_problem(p text) returns text
language sql immutable parallel safe as $$
  select case
    when public.says_its_us(v) then 'That name is kept for Tyrebiter.'
    when v ~ '[<>[:cntrl:]]' or v ~* '(https?:|//|\mwww\.|[^ @]@[^ @]+\.[a-z])' or regexp_replace(v, '[ ().+-]', '', 'g') ~ '[0-9]{8,}'
      then 'A business''s name can''t have a web address, an email address or a phone number in it.'
  end from (select btrim(left(coalesce(p, ''), 1000)) as v) x
$$;

-- As a refusal's written: the pages put its capital letter and its full stop back.
create or replace function public.name_refusal(p text) returns text
language sql immutable parallel safe as $$ select lower(left(p, 1)) || rtrim(substr(p, 2), '.') $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Members' names, and their businesses'
-- ---------------------------------------------------------------------------------------------------------------------

-- As each is written, by whoever writes it: never ours. And what a member types themselves is a name.
create or replace function public.profiles_names() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text; own boolean := auth.uid() = new.id;
begin
  foreach v in array array_remove(array[case when tg_op = 'INSERT' or new.first_name is distinct from old.first_name then new.first_name end,
                                        case when tg_op = 'INSERT' or new.last_name is distinct from old.last_name then new.last_name end], null) loop
    if says_its_us(v) or own and person_name_problem(v) is not null then raise exception 'membership:%', name_refusal(person_name_problem(v)); end if;
  end loop;
  if (tg_op = 'INSERT' or new.company_name is distinct from old.company_name) and business_name_problem(new.company_name) is not null then
    raise exception 'membership:%', name_refusal(business_name_problem(new.company_name));
  end if;
  return new;
end $$;
-- safe: a few words read as a name's written, which is hardly ever
create trigger aa_profiles_names before insert or update of first_name, last_name, company_name on public.profiles
  for each row execute function public.profiles_names();

-- The name they go by here: what it was held to already (set_member_name(), migration 48), and one that only looks like ours.
create or replace function public.member_names_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if says_its_us(new.name) then raise exception 'reserved_name:that name is kept for Tyrebiter''s own team'; end if;
  return new;
end $$;
-- safe: as above
create trigger aa_member_names_rules before insert or update of name on public.member_names
  for each row execute function public.member_names_rules();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Stores
-- ---------------------------------------------------------------------------------------------------------------------

-- Our team looks at who a store is before it's on show, so its owner can't be somebody else the day after. Capitals, spaces and dots are
-- theirs to change; anything else they ask us for.
create or replace function public.stores_name_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if business_name_problem(new.name) is not null then raise exception 'store_name:%', name_refusal(business_name_problem(new.name)); end if;
  if tg_op = 'UPDATE' and old.approval = 'approved' and auth.uid() = old.owner_id and name_seen(new.name) <> name_seen(old.name) then
    raise exception 'store_name:our team looked at your store''s name when it was approved, so write to us from Contact us with the new one and we''ll change it';
  end if;
  return new;
end $$;
-- safe: as above
create trigger aa_stores_name before insert or update of name on public.stores
  for each row execute function public.stores_name_rules();

-- Our team changing one, when its owner's asked. Its page's address stays as it is.
create or replace function public.admin_store_name(p_store bigint, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v text := btrim(regexp_replace(coalesce(p_name, ''), '[ \t\n\r]+', ' ', 'g'));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'store_name:there''s no store by that number'; end if;
  if char_length(v) < 2 or char_length(v) > 60 then raise exception 'store_name:the store''s name is 2 to 60 characters'; end if;
  if v = s.name then raise exception 'store_name:that''s its name already'; end if;
  update stores set name = v, updated_at = now() where id = p_store;
  perform queue_notice(s.owner_id, 'seller', 'Your store''s name has changed', 'Your store is called ' || v || ' on Tyrebiter now, where it was ' || rtrim(s.name, '.')
    || '. If you didn''t ask us for that, tell us from Contact us.', '/account/store', 'store-name:' || p_store || ':' || floor(extract(epoch from clock_timestamp()))::bigint);
  return jsonb_build_object('ok', true, 'slug', s.slug, 'name', v);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Listings, and other people's software
-- ---------------------------------------------------------------------------------------------------------------------

-- A listing's title is in the emails and alerts about it, to people who've never heard of its seller.
create or replace function public.lots_not_us() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' or new.title is distinct from old.title) and says_its_us(new.title) then
    raise exception 'listing_words:your title can''t have our name in it: say what you''re selling';
  end if;
  if (tg_op = 'INSERT' or new.subtitle is distinct from old.subtitle) and says_its_us(new.subtitle) then
    raise exception 'listing_words:your subtitle can''t have our name in it';
  end if;
  return new;
end $$;
-- safe: two short lines read as they're written, and a listing's row is written one at a time
create trigger aa_lots_not_us before insert or update of title, subtitle on public.lots
  for each row execute function public.lots_not_us();

-- An application asks members for the use of their account by its name.
create or replace function public.api_apps_not_us() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if says_its_us(new.name) then raise exception 'api_app:give it a name of its own: ours would tell people it''s from Tyrebiter'; end if;
  return new;
end $$;
-- safe: as above
create trigger aa_api_apps_not_us before insert or update of name on public.api_apps
  for each row execute function public.api_apps_not_us();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who has an account
-- ---------------------------------------------------------------------------------------------------------------------

-- Moving an account to an address that has one already is answered as any other is: that address's owner hears of it (OwnSignIn), and no code
-- that's typed is right. Joining and a forgotten password never said so either. (The version before says it's sent a code, and sends one that
-- opens nothing.)
create or replace function signin.email_start(p_user uuid, p_email text, p_code bytea, p_minutes int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_email text := lower(trim(p_email)); v_old text; v_taken boolean;
begin
  select email into v_old from signin.accounts where user_id = p_user;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  v_taken := exists (select 1 from signin.accounts where email = v_email and user_id <> p_user);
  update signin.challenges set used_at = now() where user_id = p_user and purpose = 'email' and used_at is null;
  insert into signin.challenges (user_id, purpose, code_hash, state, sends, expires_at)
  values (p_user, 'email', case when v_taken then sha256(convert_to(gen_random_uuid()::text, 'UTF8') || p_code) else p_code end, v_email, 1, now() + make_interval(mins => p_minutes));
  return jsonb_build_object('email', v_email, 'old', v_old) || case when v_taken then '{"taken": true}'::jsonb else '{}'::jsonb end;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who may ask for any of it
-- ---------------------------------------------------------------------------------------------------------------------

-- safe: only who may call each new function here, which takes no time and nothing calls yet
do $$
declare f text;
begin
  foreach f in array array['name_seen(text)', 'says_its_us(text)', 'name_refusal(text)', 'person_name_problem(text)', 'business_name_problem(text)', 'profiles_names()', 'member_names_rules()',
    'stores_name_rules()', 'lots_not_us()', 'api_apps_not_us()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  revoke execute on function public.admin_store_name(bigint, text) from public, anon;
  grant execute on function public.admin_store_name(bigint, text) to authenticated, service_role;
end $$;
