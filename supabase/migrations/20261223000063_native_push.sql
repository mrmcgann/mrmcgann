-- The native apps' push alerts (phase 3 of the rebuild, docs/rebuild-plan.md). The iPhone app's device tokens go to
-- Apple's own push service (APNs) and the Android app's to Google's (Firebase Cloud Messaging), straight from the API's
-- sender, the way Trade Me's apps get theirs; Expo's push service keeps the first app's tokens until that app is
-- retired. Each device records which service its token belongs to, and a development build's iPhone token goes to
-- Apple's sandbox.

alter table public.push_devices add column if not exists service text;
update public.push_devices set service = 'expo' where service is null;
alter table public.push_devices alter column service set default 'expo';
alter table public.push_devices alter column service set not null;
alter table public.push_devices drop constraint if exists push_devices_service_check;
alter table public.push_devices add constraint push_devices_service_check check (
  service in ('expo', 'apns', 'apns_sandbox', 'fcm')
  -- an Apple token is an iPhone's, a Google one an Android phone's
  and (service = 'expo' or (service in ('apns', 'apns_sandbox') and platform = 'ios') or (service = 'fcm' and platform = 'android')));

-- Registers (or moves) a device for the member signed in on it, with its service. Called by the API's /api/push; the
-- four-argument one stays for the first app (Expo's tokens).
create or replace function public.register_push_device(p_user uuid, p_token text, p_platform text, p_version text, p_service text)
returns void language sql security definer set search_path = public as $$
  insert into push_devices (user_id, token, platform, app_version, service)
  values (p_user, p_token, p_platform, left(p_version, 20), p_service)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, app_version = excluded.app_version,
    service = excluded.service, last_seen_at = now(), disabled_at = null;
$$;
revoke execute on function public.register_push_device(uuid, text, text, text, text) from public, anon, authenticated;

-- The first website's sender (src/lib/push.ts) sends through Expo only, so it's given only Expo's tokens.
create or replace function public.push_targets(p_users uuid[])
returns table (user_id uuid, token text) language sql stable security definer set search_path = public as $$
  select d.user_id, d.token from push_devices d where d.user_id = any(p_users) and d.disabled_at is null and d.service = 'expo'
$$;

-- The API's sender: every device the members have, newest first, with its service and how many of the member's
-- notifications are unread (the number on the app's icon).
create or replace function public.push_device_targets(p_users uuid[])
returns table (user_id uuid, token text, service text, unread int) language sql stable security definer set search_path = public as $$
  select d.user_id, d.token, d.service,
         (select count(*) from notifications n where n.user_id = d.user_id and n.read_at is null)::int
    from push_devices d
   where d.user_id = any(p_users) and d.disabled_at is null
   order by d.user_id, d.last_seen_at desc, d.id desc
$$;
revoke execute on function public.push_device_targets(uuid[]) from public, anon, authenticated;
grant execute on function public.register_push_device(uuid, text, text, text, text), public.push_device_targets(uuid[]) to service_role;
