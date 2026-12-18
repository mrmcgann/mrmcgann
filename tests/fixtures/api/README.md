# The API's own answers, saved

`home.json` (`GET /api/home`) and `lot.json` (`GET /api/lots/10716`), saved from the API running on the seed data
(trimmed to a few listings). `lot-asking.json` is `lot.json` as the API answers for the same listing put up with an asking
price instead (migration 64): `method` "classified", `asking_price` (with `start_price` the same), `near_offer`,
`show_phone`, no reserve, Buy Now, bids or run days, and 90 days from when it went up. Both native apps read them in their tests and screenshots, so a change to the API's
shape that would break an app shows up there first. Save them again when the shape changes on purpose.

A member's own answers, as the apps get them (no `Origin` header, so the session comes in the answer), saved from the
API on the seed data for a member who joined, checked their mobile, topped up (by card in test mode, and by bank
transfer, still waiting), watched three listings (one with a note, one without a reminder), bid on one, saved a
search, saved a favourite seller and got three notifications:

- `session.json`: `POST /api/auth/join/verify` (the tokens replaced with stand-ins)
- `me.json`: `GET /api/me?watched=1`
- `watchlist.json`: `GET /api/watchlist`
- `notifications.json`: `GET /api/notifications`
- `balance.json`: `GET /api/balance`
- `notify-settings.json`: `GET /api/notify-settings`
- `delete-blockers.json`: `GET /api/account/delete`

The member's id and email are replaced with stand-ins too.
