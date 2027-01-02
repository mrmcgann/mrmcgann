# What we keep about people, and for how long

One list of every table in the database: what's in it, how long it's kept, and what takes it away. The database's own test
(`npm run test:db`, "what we keep") holds this page to the database, table for table: **a new table isn't finished until it's
on this page**, and something about a person never goes under "About nobody". Privacy ("How long we keep it") says the same to members, in their
words. Why it's done this way, with the law and the sources: `docs/legal-basis.md` section 134.

The rule is to keep as little as we can, for no longer than it's needed, and to keep what's most private in a form that's no use to whoever might
steal it.

## What a thief would want most

| What | How it's kept | Who can open it |
| --- | --- | --- |
| Passwords | bcrypt, and that sealed again with the vault's key (`Security/Vault.cs`), which the database never has: a copy of the database has nothing in it to try guesses against, however weak a password was | Nobody. The API can only check one |
| Where sellers are paid, and where cash-outs go | The account number and PayID sealed with the same key, each to whose it is, so one put in another member's row doesn't open; a mark to compare with; the last three digits | The seller; a buyer who still has to pay them; whoever pays a cash-out, one at a time, and that's kept |
| Dates of birth | They aren't. We ask once, see they're 18, and keep a mark that says whether the same one's given again | Nobody |
| Card numbers | They never reach us: Stripe has them. We keep Stripe's code for a card, its brand and last four digits | – |
| Papers that say who somebody is | They never reach us either: Stripe looks at them and tells us yes or no | – |
| Codes, recovery codes, sessions, device keys, other programs' keys to an account | Hashes only, each good for a short time. Authenticator apps' keys sealed; passkeys' public halves | Nobody |
| A connected online shop's keys | Sealed with a key of their own (`Services/ShopVault.cs`) | The API, to talk to that shop |
| What tells us two accounts are one person's (`identity_keys`), and who we've closed (`banned_identities`) | Marks made with a key outside the database, never the details | Nobody |
| Everything, in a backup | Google's own are encrypted by Google, and have all of the above in them only as it's kept here; any kept by another company is sealed on our side first | Ours to put back; the other company's copy, only a person with a key nobody else has |

The vault's key is in Secret Manager alone, made by hand (`infra/README.md`, step 4). Whoever has a copy of the database without it, or the key
without the database, has neither.

## A member's account

| What | Where | How long |
| --- | --- | --- |
| Who they are: name, email, mobile, address, business, what they've agreed to, their alerts | `profiles` | While the account's open. Emptied as it's deleted (`delete_account()`) |
| The mark of their date of birth | `member_ages` | The same (`member_ages_forget()`) |
| Their member name | `member_names` | For good: it's what their feedback and questions are under, and it's all that's left of a deleted account |
| How they log in: email, password (sealed), second steps, recovery codes (hashes) | `signin.accounts` `signin.factors` `signin.recovery_codes` | While the account's open (`signin.delete_user()`) |
| Where they're logged in, and devices we've seen them on | `signin.sessions` `signin.refresh_tokens` `signin.devices` | A session 30 days after it ends, a device 400 days after it was last used (`signin.prune()`) |
| Codes and links we've sent them | `signin.challenges` | A day after they've run out (`signin.prune()`) |
| Changes to how they log in and where their money goes, for "This wasn't me" | `signin.changes` `signin.lifts` `seller_bank_was` | 12 months; what it was before the change, 31 days (`signin.prune_locks()`) |
| Accounts that were locked, and what our team found | `account_locks` | 2 years (`kept_prune()`) |
| Wrong passwords, by network address (a mark), and what stops a script trying more | `signin.guesses` `signin.guess_minutes` `signin.puzzles` | 8 days; the totals, 30 days (`signin.prune_locks()`) |
| How many times somebody's asked for something, so nobody asks too often | `rate_limits` | 8 days (`kept_prune()`) |
| What we answered when they pressed something (a bid, say), so the same press twice is done once | `once_answers` | A day, and never an answer with something in it we've said we don't keep (`once_prune()`) |
| Their devices' alerts | `push_devices` | While the account's open (`delete_account()`) |
| What they've said yes and no to being sent | `email_consents` `suggest_emails` | 2 years after the account's deleted, as proof (`suggest_emails_prune()`) |
| Which advertisement or site brought them here as they joined | `member_attribution` | With the account |
| Marks of what accounts share, and who we've closed | `identity_keys` `banned_identities` | Gone with the account, unless we closed it for fraud or not paying (`patterns_prune()`) |
| Which days of a week they used Tyrebiter | `member_weeks` | 25 months, or the account's deleted (`member_weeks_prune()`) |

## What they look at, save and are told

| What | Where | How long |
| --- | --- | --- |
| Watchlist, saved searches, favourite sellers | `watchlist` `saved_searches` `search_alert_mail` `favourite_sellers` `favourite_seller_alerts` | Until they take them off, or the account's deleted (`delete_account()`) |
| Recently viewed | `recently_viewed` | The last 50, 90 days each, or they turn it off (`recently_viewed_prune()`) |
| Alerts in Tyrebiter | `notifications` | 12 months (`kept_prune()`) |
| Emails and app alerts we've sent | `outbox` | What one said, and who to, 90 days; that it went stays, so it never goes twice (`kept_prune()`) |
| Emails about a business whose listing they watched | `discover_mores` | 90 days (`promotions_prune()`) |
| Visits: pages, never words typed, with a code for the visitor that changes every day | `web_events` `web_visitors` | 90 days, never with a network address (`prune_web_events()`) |
| Number plates looked up as somebody listed something | `rego_lookups` | 90 days (`prune_rego_lookups()`) |
| Number plates they asked the value of | `plate_values` | The plate and who asked, 30 days; what it cost us, 2 years (`plate_values_prune()`) |

## Buying and selling

| What | Where | How long |
| --- | --- | --- |
| Listings: what's for sale, its photos, video and spin, where it is (the suburb), what was asked and answered, how it changed | `lots` `lot_photos` `lot_questions` `lot_corrections` `lot_snapshots` `lot_flaws` `lot_listing_offers` `lot_daily` `lot_looks` | For good, as a public record of what was sold for how much; the details of who sold it aren't on it |
| A spin of the outside, of the inside, and its hotspots | `lot_spins` `lot_spin_insides` `lot_spin_spots` | 90 days after its listing ends (`spins_prune()` `insides_prune()`) |
| A listing's private half: the reserve, where to pick it up | `lot_private` | The address 12 months after it ends, or the account's deleted (`kept_prune()` `kept_forget()`) |
| What the seller agreed to for it, and from which network address | `seller_agreements` | 7 years, as proof of what was agreed (`kept_prune()`) |
| Bids, and the most somebody would pay | `bids` `max_bids` `bid_removals` | With the listing. Nobody on our team can see a maximum, and a bidder's name is never public |
| Offers, either way | `price_offers` `fixed_offers` `fixed_offer_asks` `fixed_offer_members` `watch_offers` `watch_offer_recipients` | 90 days after they end; a business's offers to watchers, 12 months, and who got one 30 days (`price_offers_prune()` `fixed_offers_prune()` `watch_offers_prune()`) |
| A sale: who, what, how much, how it's getting there | `invoices` | 7 years, as the tax law asks. The address it was sent to, 12 months (`kept_prune()`) |
| Where a seller's paid | `seller_bank` | While the account's open, sealed (`delete_account()`) |
| A sale that fell through | `sale_problems` `seller_decisions` | With the sale |
| A dispute report: what each said, and their pictures | `trade_disputes` `trade_dispute_messages` `trade_dispute_pictures` | 2 years after it closes (`disputes_prune()`) |
| Feedback | `member_feedback` | For good, under the member name that left it |
| Couriers booked: from where to where, who and which phone | `courier_bookings` `courier_quotes` | Names, streets and phones 12 months after it arrives; the rest 7 years (`courier_prune()`) |
| A vehicle's background check, and what paid for it | `background_checks` `background_credits` | A year after its listing ends (`background_prune()`) |
| A vehicle history report somebody's bought | `vehicle_reports` | 7 years, so they can open it again, or the account's deleted (`reports_prune()`) |
| Shipping templates | `shipping_templates` | Until they're deleted |
| Who was shown a seller's number, and who emailed one | `lot_calls` `lot_enquiries` | 12 months (`kept_prune()`) |
| Chats with businesses | `chats` `chat_messages` `chat_reports` `chat_blocks` `chat_agents` | 12 months after the last word, or the account's deleted (`chats_prune()`) |

## Money

| What | Where | How long |
| --- | --- | --- |
| Balances, top-ups, fees, AutoPay, refunds | `balance_entries` `balance_topups` `listing_fees` `service_sales` `fee_refunds` `autopay` `autopay_charges` | 7 years, as the tax law asks |
| Cash-outs | `balance_withdrawals` | 7 years. The account number, sealed, 90 days after it's paid; then only its last three digits (`kept_prune()`) |
| Monthly invoicing | `billing_accounts` `billing_charges` `billing_invoices` `billing_payments` | 7 years |
| Cards saved to pay us with (Stripe's code, brand, last four, expiry) | `saved_cards` | Until they're taken off, or the account's deleted (`saved_cards_forget()`) |
| What Stripe said about a card payment's risk | `payment_cards` `card_blocks` | 2 years for the ones it blocked (`card_blocks_prune()`); the rest with the payment |
| Payments we didn't get an answer about | `payment_waits` | 90 days after it's settled (`payment_waits_prune()`) |
| The books, and what the bank and Stripe say | `ledger_journals` `ledger_lines` `bank_files` `bank_lines` `stripe_lines` `month_closes` | 7 years |
| A price test's members | `price_test_seen` `price_test_told` | 2 years after it ends (`price_tests_prune()`) |

## Businesses

| What | Where | How long |
| --- | --- | --- |
| A store: its page, its licence, its payments, its offers and the lenders it uses | `stores` `store_private` `store_payments` `listing_offers` `listing_offer_versions` `store_lenders` `store_makes` `boosts` | While there is one; how to ring it goes with the account (`kept_forget()`). An offer's old versions 2 years (`listing_offers_prune()`), a make that's ended 12 months (`store_makes_prune()`) |
| Its team, and what they did | `store_team` `store_activity` | 12 months after they leave, and after it was done (`dealer_leads_prune()`) |
| Its leads: who wrote, and what | `dealer_leads` | 12 months, or the buyer's account is deleted (`dealer_leads_prune()` `dealer_leads_forget()`) |
| Its other locations | `store_groups` `store_group_members` `store_location_asks` | An ask 12 months after it's answered (`store_locations_prune()`) |
| Stock files and feeds | `stock_feeds` `stock_imports` `stock_photos` | 180 days for a file, 7 for the software's, 30 for its photos' record (`stock_prune()`) |
| Its dealer software's connections | `partner_clients` `partner_tokens` | A token's hash a day after it's run out (`stock_prune()`) |
| A connected online shop: its products and the sales sent to it | `shop_links` `shop_items` `shop_orders` | 30 days after it's disconnected; a sale's record a year (`shops_prune()`) |
| Programs a member's let use their account | `api_apps` `api_grants` `api_codes` `api_tokens` | Until they stop it; a program that's deleted, 2 years (`api_prune()`) |
| Our partners (lenders, insurers), and how we reach them | `partners` `partner_private` | While they're one |
| Creators who send us members, and what they're owed | `creators` `creator_referrals` `creator_commissions` `creator_payments` | While they're one; what they're paid, 7 years |
| Advertisers, and what they booked | `ad_campaigns` `ad_banners` `ad_banner_private` `ad_complaints` | The booking as a money record; a report about an ad a year after it's dealt with (`ad_complaints_prune()`) |

## Writing to us, and looking after members

| What | Where | How long |
| --- | --- | --- |
| Contact us, and reports about a listing | `contact_messages` `reports` | 2 years after they're dealt with (`kept_prune()`) |
| Somebody asking one of our partners to ring them | `partner_leads` `partner_clicks` | Their details 2 years, a click 12 months (`kept_prune()`) |
| Our team's notes about a member | `member_notes` | Until the account's deleted; 2 years after, if we closed it (`member_notes_prune()`) |
| What's found under Linked accounts, and the risk score | `member_patterns` `member_risks` | 2 years after somebody's said it's fine; the score with the account (`patterns_prune()` `risk_on_profile_gone()`) |
| What the automatic checks found | `screen_checks` `screen_samples` | 12 months (`screen_prune()`) |
| Which messages read like a known scam, and what whoever they were written to said about it: never the words | `message_warnings` | 12 months, or either account's deleted (`message_warnings_prune()` `message_warnings_forget()`) |
| What's waiting on our team, and who's on it | `queue_claims` `queue_waits` | 25 months, and never whose it was (`queue_waits_prune()`) |

## Our own team

| What | Where | How long |
| --- | --- | --- |
| Who's on it, and which passkeys open the staff pages | `staff_members` `staff_had` `staff_keys` | While they're on it; the passkeys' record for good |
| What they did | `admin_audit` | 7 years. Nobody can change it or take anything out sooner (`kept_prune()`) |
| What needed two of them, and what they've moved | `staff_asks` `staff_money` | 2 years; the sums 30 days (`staff_prune()`) |
| Each time one looked at a member, or asked to see something hidden | `staff_looks` | 12 months (`staff_prune()`) |
| What's gone off that shouldn't have, what each turned out to be, and what's been shut in a hurry, by whom and why | `security_alarms` `security_door_log` | 2 years after (`security_look()`) |
| Who's on call, and how problems went | `oncall_shifts` `oncall_replies` `incidents` `incident_events` `incident_causes` | 2 years; a shift a year, a reply 30 days (`oncall_prune()` `early_prune()`) |

## About nobody

Kept for as long as they're useful. Where one says who on our team made a change, that's all it says about anyone.

`ad_stats` `ad_videos` `app_error_hours` `app_errors` `app_secrets` `article_feeds` `articles` `backup_runs` `catalogue_prices` `catalogue_products`
`city_moves` `clock_lanes` `clock_runs` `closing_extension_lots` `closing_extensions` `courier_estimates` `fix_requests` `fuel_figures` `health_checks`
`health_events` `health_marks` `insights` `journey_days` `journey_minutes` `journey_reasons` `journey_slots` `journey_usual` `kept_dates` `ledger_accounts`
`live_changes` `live_lots` `lot_failures` `lot_flaw_changes` `market_benchmarks` `market_demand` `market_months` `member_groups` `metric_values` `new_car_models`
`once_claims` `outages` `outside_spells` `places` `price_tests` `promotion_days` `public_holidays` `rounds`
`safety_ratings` `search_alert_lots` `search_queue` `seo_issues` `seo_search_daily` `settings` `site_built` `site_minutes` `status_posts` `status_updates` `update_events` `updates`
`value_steps` `version_servers` `version_slots` `vin_patterns`

One of them is worth a word. `app_errors` is what broke, with anything that could be somebody's taken out first (`Words/ErrorTrack.cs`).

## Switched off

From when Tyrebiter was going to sell things for people (CLAUDE.md, "the agent model"). Nothing writes to any of them in the marketplace, so they
hold nothing about anybody.

`appraisals` `bidder_deposits` `card_holds` `claims` `collections` `consultants` `depot_private` `depots`
`inspections` `listing_audits` `lot_videos` `mechanic_inspections` `offers` `ownership_transfers` `payment_requests` `quote_requests` `sale_entries` `sales` `second_chance_offers`
`seller_payouts` `transport_jobs` `video_upload_slots` `viewings`

## What isn't in the database

- **Photos and files**: listing photos, stores' pictures and spins are public and are deleted with what they belong to. Each has where and when it was
  taken, and by what, taken out before it's kept (`Services/ImageMetadata.cs`).
- **Logs**: what a server says about itself, 30 days, never with a member's words, email or address in it (`docs/break-in.md` says which are kept
  longer, so that whoever broke in can't take out what they did).
- **Backups**: each for up to 60 days, so what's deleted here is gone from them by then.
- **Companies that do something for us** keep what they need for that, as Privacy lists them: Stripe (payments), Twilio (codes), Resend (emails),
  Google, Apple, Anthropic (checking listings) and the courier.

## Still to come

What the tax law asks for is kept for 7 years from when it happened, so nothing here is old enough to go before June 2034. What takes it away then
(the rows that say "7 years" without naming a function) isn't written yet: it needs to leave the books adding up.
