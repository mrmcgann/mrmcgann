-- Tyrebiter (Rory's decision, 6 December 2026): the name in the messages the database still sends under the old one.
-- Each function is its latest definition with the name changed, nothing else (the agent model's own words, kept for
-- switching back, stay as they were: the seller's appointment and the publish check's Form 9 steps).

-- admin_viewing: from 20261117000037_viewing_times_truck_specs.sql
create or replace function public.admin_viewing(p_id uuid, p_action text, p_starts timestamptz default null, p_host text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v record; v_when text; v_addr text; v_notes text; v_name text;
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  select w.*, l.title, l.suburb, l.state, l.status lot_status into v from viewings w join lots l on l.id = w.lot_id where w.id = p_id for update of w;
  if not found then raise exception 'viewing_not_found'; end if;
  if p_action = 'confirm' then
    if v.status not in ('requested', 'confirmed') then raise exception 'viewing_not_open'; end if;
    if p_starts is null or p_starts < now() then raise exception 'viewing_time'; end if;
    select seller_address, pickup_notes into v_addr, v_notes from lot_private where lot_id = v.lot_id;
    if coalesce(trim(v_addr), '') = '' then raise exception 'viewing_no_address'; end if;
    update viewings set status = 'confirmed', starts_at = p_starts, host = 'seller', staff_note = coalesce(left(p_note, 500), staff_note),
      reminded_at = null, address_sent_at = now(), status_at = now() where id = p_id;
    v_when := local_when(p_starts, v.state);
    select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) into v_name from profiles where id = v.user_id;
    perform queue_notice(v.user_id, 'account', 'Viewing booked: ' || v.title,
      v_when || ' at ' || v_addr || '.' || coalesce(' ' || nullif(trim(v_notes), ''), '')
        || ' Bring photo ID and this reference: ' || v.ref || '. Look it over and hear it run; no road test. Bring a mechanic if you like. '
        || case when platform_mode() then 'Keep the address to yourself. Anything the owner tells you that isn''t in the listing isn''t part of it unless they add it. '
                else 'Keep the address to yourself, and keep any talk of price for the auction: you agreed when you booked that every sale goes through Tyrebiter. ' end
        || 'Can''t make it? Cancel from the listing so nobody waits.' || coalesce(' ' || nullif(trim(p_note), ''), ''),
      '/lot/' || v.lot_id, 'viewing-confirm:' || p_id || ':' || extract(epoch from p_starts)::bigint);
    perform queue_seller_notice(v.lot_id, 'Viewing booked: ' || v.title,
      coalesce(nullif(v_name, ''), 'A verified member') || ' will come to view it on ' || v_when || ' (booking ' || v.ref || '). They''ll show photo ID. '
        || 'We introduced them to you, like everyone we send: section 2 of your agreement covers a sale to them. '
        || 'Let them look it over and hear it run; no road test. If they, or anyone, ask to buy it direct, say no and tell us. Can''t do that time? Call us straight away.',
      '/sell/dashboard', 'viewing-seller:' || p_id || ':' || extract(epoch from p_starts)::bigint);
  elsif p_action = 'decline' then
    if v.status not in ('requested', 'confirmed') then return; end if;
    update viewings set status = 'declined', staff_note = left(p_note, 500), status_at = now() where id = p_id;
    perform queue_notice(v.user_id, 'account', 'We couldn''t book your viewing',
      'For ' || v.title || ': ' || coalesce(nullif(p_note, ''), 'none of the times worked.') || ' You can ask for other times on the listing.',
      '/lot/' || v.lot_id, 'viewing-decline:' || p_id);
    if v.status = 'confirmed' then
      perform queue_seller_notice(v.lot_id, 'Viewing cancelled: ' || v.title,
        'The viewing for ' || local_when(v.starts_at, v.state) || ' is off. Nobody will come.',
        '/sell/dashboard', 'viewing-cancel:' || p_id);
    end if;
  elsif p_action in ('done', 'no_show') then
    if v.status <> 'confirmed' then raise exception 'viewing_not_confirmed'; end if;
    update viewings set status = p_action, staff_note = coalesce(left(p_note, 500), staff_note), status_at = now() where id = p_id;
  else
    raise exception 'viewing_action';
  end if;
end $$;

-- ask_for_review: from 20261115000036_super_trucker.sql
create or replace function public.ask_for_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text := nullif(trim((select value->>'review_url' from settings where key = 'business')), ''); v_title text;
begin
  if v_url is null then return null; end if;
  if tg_table_name = 'invoices' and new.collected_at is not null and old.collected_at is null then
    select title into v_title from lots where id = new.lot_id;
    perform queue_notice(new.buyer_id, 'review', 'How did it go?',
      'Thanks for buying the ' || coalesce(v_title, 'vehicle') || ' through Tyrebiter. Would you tell other buyers how it went, good or bad? It takes a minute: ' || v_url,
      '/account', 'review:buyer:' || new.id);
  elsif tg_table_name = 'seller_payouts' and new.paid_at is not null and old.paid_at is null and new.kind = 'sale' and new.seller_id is not null then
    perform queue_notice(new.seller_id, 'review', 'How did we do?',
      'Your payout is on its way. Would you tell other sellers how selling with Tyrebiter went, good or bad? It takes a minute: ' || v_url,
      '/sell/dashboard', 'review:seller:' || new.id);
  end if;
  return null;
end $$;

-- inspection_sweep: from 20261117000038_queensland_mechanic.sql
create or replace function public.inspection_sweep() returns int
language plpgsql security definer set search_path = public as $$
declare v record; n int := 0; v_admins uuid[];
begin
  for v in select i.*, l.title, l.state lot_state from mechanic_inspections i join lots l on l.id = i.lot_id
           where i.status = 'booked' and i.pay_by < now() order by i.pay_by limit 200 for update of i skip locked loop
    update mechanic_inspections set status = 'cancelled', staff_note = 'It wasn''t paid in time.', status_at = now() where id = v.id;
    perform queue_notice(v.user_id, 'account', 'Your inspection booking lapsed',
      'We didn''t receive the $' || to_char(v.fee, 'FM999,999,990') || ' for inspection ' || v.ref || ' in time, so the mechanic won''t go. '
      || 'If you''ve just paid, call us and we''ll sort it out.', '/lot/' || v.lot_id || '#inspect', 'inspection-lapsed:' || v.id);
    perform queue_seller_notice(v.lot_id, 'Inspection cancelled: ' || v.title,
      'The mechanic''s visit for ' || local_when(v.starts_at, v.lot_state) || ' is off. Nobody will come.', '/sell/dashboard',
      'inspection-off:' || v.id);
    n := n + 1;
  end loop;

  for v in select i.*, l.title, l.state lot_state from mechanic_inspections i join lots l on l.id = i.lot_id
           where i.status = 'paid' and i.reminded_at is null and i.starts_at between now() and now() + interval '75 minutes'
           for update of i skip locked loop
    update mechanic_inspections set reminded_at = now() where id = v.id;
    perform queue_seller_notice(v.lot_id, 'Our mechanic is due soon: ' || v.title,
      'Our mechanic, ' || coalesce(v.mechanic, 'from Tyrebiter') || ', is due at '
      || to_char(v.starts_at at time zone state_tz(v.lot_state), 'FMHH12:MI am') || ' (booking ' || v.ref || '). '
      || 'No road test, and nothing taken apart. Running late or can''t make it? Call us.', '/sell/dashboard', 'inspection-soon:' || v.id);
    n := n + 1;
  end loop;

  select array_agg(id) into v_admins from profiles where role = 'admin';
  for v in select i.*, l.title, l.state lot_state from mechanic_inspections i join lots l on l.id = i.lot_id
           where i.status in ('requested', 'booked', 'paid')
             and (l.status not in ('live', 'scheduled') or coalesce(l.live_state, 'waiting') <> 'waiting')
             and (i.status <> 'paid' or i.starts_at > now())
           limit 200 for update of i skip locked loop
    update mechanic_inspections set status = 'cancelled', refund_due = case when v.status = 'paid' then v.fee end,
      staff_note = 'The vehicle is no longer open for inspection.', status_at = now() where id = v.id;
    perform queue_notice(v.user_id, 'account', 'Inspection cancelled: ' || v.title,
      'The ' || v.title || ' is no longer open for inspection, so the mechanic won''t go.'
      || case when v.status = 'paid' then ' We''ll refund your $' || to_char(v.fee, 'FM999,999,990') || ' to the account you paid from within 2 business days.' else '' end,
      '/lot/' || v.lot_id, 'inspection-closed:' || v.id);
    if v.status in ('booked', 'paid') then
      perform queue_seller_notice(v.lot_id, 'Inspection cancelled: ' || v.title,
        'The mechanic''s visit for ' || local_when(v.starts_at, v.lot_state) || ' is off. Nobody will come.', '/sell/dashboard',
        'inspection-off:' || v.id);
    end if;
    if v.status = 'paid' and v_admins is not null then
      perform queue_notice_many(v_admins, 'staff', 'Refund due: inspection ' || v.ref,
        'The ' || v.title || ' closed before the inspection. Refund $' || to_char(v.fee, 'FM999,999,990.00')
        || ' to the account the member paid from, then mark it refunded in Admin → Viewings.', '/admin/viewings', 'inspection-refund:' || v.id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- profile_role_alert: from 20261115000036_super_trucker.sql
create or replace function public.profile_role_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and (new.role = 'admin' or old.role = 'admin') then
    insert into admin_audit (actor, actor_email, action, target, detail, outcome)
    values ((select auth.uid()), (select email from profiles where id = (select auth.uid())),
      case when new.role = 'admin' then 'admin added' else 'admin removed' end, 'profile:' || new.id,
      jsonb_build_object('email', new.email, 'from', old.role, 'to', new.role), 'ok');
    perform queue_health_alert(
      case when new.role = 'admin' then 'New admin: ' || coalesce(new.email, new.id::text) else 'Admin removed: ' || coalesce(new.email, new.id::text) end,
      case when new.role = 'admin'
        then 'This account now has full admin access to Tyrebiter. If you didn''t expect this, remove it in Admin → Members straight away and change your password.'
        else 'This account no longer has admin access.' end,
      '/admin/security', 'role:' || new.id || ':' || new.role || ':' || extract(epoch from now())::bigint, new.role = 'admin');
  end if;
  return new;
end $$;
