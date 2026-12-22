-- =====================================================================================================================
-- Every email we send for a business names it, by its legal name and ABN (register sections 33 and 38)
-- =====================================================================================================================
-- Rory (22 December 2026, "Okay next" after watchlist offers in the apps). When someone sends a message for a business,
-- the message must still name that business as the one that authorised it: by its correct legal name, or by its name
-- and ABN (ACMA, "Avoid sending spam"; Spam Act 2003 (Cth) s 17). The watchlist offer has ended "Sent by Tyrebiter for
-- <its legal name>, ABN <its ABN>." since migration 84. The automatic reply (migration 79) named the business by its
-- store's name only: now it ends with the same line, made in one place (store_sender_line()), and the Enquiry forms
-- page shows the line in its preview (store_forms()'s sender).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The line: the business by the name and ABN on its owner's account (a business membership's, migration 87), else by
--    its store's name. Word for word with watch_offer_send()'s own (migration 84): tests/unit/enquiries.test.mjs holds
--    the two together, and the DB test checks an offer and a reply from the same business end the same way.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_sender_line(p_owner uuid, p_store text) returns text
language sql stable set search_path = public as $$
  select 'Sent by Tyrebiter for ' || coalesce(nullif(btrim(coalesce(pr.company_name, '')), ''), p_store)
      || coalesce(', ABN ' || regexp_replace(nullif(regexp_replace(coalesce(pr.abn, ''), '\D', '', 'g'), ''), '^(\d{2})(\d{3})(\d{3})(\d{3})$', '\1 \2 \3 \4'), '') || '.'
    from profiles pr where pr.id = p_owner
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The whole reply: the business's message, its signature, what it is, then who it's sent for (word for word with
--    replyBody() in src/lib/enquiries.ts). p_sender is store_sender_line()'s; without one, nothing more.
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.dealer_reply_body(text, text, text, text, text, text, text, text);
create or replace function public.dealer_reply_body(p_message text, p_name text, p_store text, p_phone text, p_suburb text, p_state text,
  p_website text, p_title text, p_sender text default null) returns text
language sql immutable as $$
  select btrim(coalesce(p_message, ''), E' \t\n') || E'\n\n'
    || concat_ws(E'\n', coalesce(nullif(btrim(coalesce(p_name, '')), ''), p_store),
         case when nullif(btrim(coalesce(p_name, '')), '') is not null and btrim(p_name) <> p_store then p_store end,
         nullif(btrim(coalesce(p_phone, '')), ''),
         nullif(concat_ws(', ', nullif(btrim(coalesce(p_suburb, '')), ''), nullif(btrim(coalesce(p_state, '')), '')), ''),
         nullif(btrim(coalesce(p_website, '')), ''))
    || E'\n\n' || 'This is an automatic reply from ' || p_store || ' to your email about their ' || p_title
    || ' on Tyrebiter. Reply to this email to reach them.'
    || coalesce(E'\n' || nullif(btrim(coalesce(p_sender, ''), E' \t\n'), ''), '')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. "Email the seller": migration 79's, unchanged but for its automatic reply, which now ends with the line
-- ---------------------------------------------------------------------------------------------------------------------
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
                          sp.reply_name, s.name, s.phone, s.suburb, s.state, s.website, l.title, store_sender_line(l.seller_id, s.name)),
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
-- 4. The business's settings carry the line, so the Enquiry forms page's preview ends as the reply does (migration 80's
--    door first: only the owner and a manager have the settings right)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_forms() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings');
begin
  return store_forms_core() || jsonb_build_object('sender', store_sender_line((a->>'owner')::uuid, a->>'name'));
end $$;

-- the line and the reply are made by the server only (store_forms() and send_enquiry() keep their own grants)
revoke all on function public.store_sender_line(uuid, text) from public, anon, authenticated;
grant execute on function public.store_sender_line(uuid, text) to service_role;
revoke all on function public.dealer_reply_body(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.dealer_reply_body(text, text, text, text, text, text, text, text, text) to service_role;
