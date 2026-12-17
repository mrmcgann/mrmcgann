-- Watchlist reminders by email for every new member, the way Trade Me sends them (Rory, 12 December 2026: email and
-- push only). The first default (migration 1) sent the closing reminder by text and not by email; since the
-- marketplace never texts a member (migration 55), a member without the app got no reminder at all, while the alert
-- settings said "We remind you this long before something on your watchlist closes". Members who've chosen keep their
-- choice; the other kinds are unchanged.
alter table public.profiles alter column notify set default '{
  "outbid":{"sms":true,"email":true},
  "ending":{"sms":true,"email":true},
  "won":{"sms":true,"email":true},
  "searches":{"sms":false,"email":true},
  "marketing":{"sms":false,"email":false}
}'::jsonb;
