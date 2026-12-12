-- Alerts the Trade Me way (Rory, 12 December 2026): in the marketplace, members hear from us by email and push only,
-- the way Trade Me sends its alerts, and never by text: watchlist reminders, outbid, won, questions, saved searches,
-- favourite sellers, price drops, and the account and selling messages too (each text costs us money, and Trade Me
-- sends none). Texts stay for staff: an urgent Site health alert (kind 'health') still texts the admins. Phone
-- verification codes don't go through the outbox (Twilio Verify), so they're unaffected. The agent model (switched
-- off) keeps its texts: selling.model 'agent' restores them exactly.
--
-- One place decides, whichever function queued the message: an SMS row a member would get is never written to the
-- outbox, and a notification never claims it went by SMS.

create or replace function public.member_sms_off(p_kind text) returns boolean
language sql stable set search_path = public as $$
  select platform_mode() and p_kind is distinct from 'health'
$$;

create or replace function public.outbox_member_sms() returns trigger
language plpgsql set search_path = public as $$
begin
  if member_sms_off(new.kind) then
    return null; -- not written: the email and push rows for the same message still go
  end if;
  return new;
end $$;

drop trigger if exists aa_outbox_member_sms on public.outbox;
create trigger aa_outbox_member_sms before insert on public.outbox
  for each row when (new.channel = 'sms') execute function public.outbox_member_sms();

create or replace function public.notifications_member_sms() returns trigger
language plpgsql set search_path = public as $$
begin
  if member_sms_off(new.kind) then
    new.channels := array_remove(new.channels, 'sms');
  end if;
  return new;
end $$;

drop trigger if exists aa_notifications_member_sms on public.notifications;
create trigger aa_notifications_member_sms before insert on public.notifications
  for each row when ('sms' = any(new.channels)) execute function public.notifications_member_sms();

-- texts already waiting for members when this goes live aren't sent either
update public.outbox set status = 'skipped', last_error = 'members get email and push only (migration 55)'
  where channel = 'sms' and status = 'queued' and member_sms_off(kind);

revoke execute on function public.member_sms_off(text) from public, anon, authenticated;
revoke execute on function public.outbox_member_sms() from public, anon, authenticated;
revoke execute on function public.notifications_member_sms() from public, anon, authenticated;
grant execute on function public.member_sms_off(text) to service_role;
