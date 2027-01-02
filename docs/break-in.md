# When somebody's got in, or you think they have

For whoever's just been woken up. It assumes you know nothing but how to open the staff pages. Start at the top and work down; don't skip ahead to
finding out who did it.

Two owners each keep this page printed, with the numbers in the last table filled in by hand. They're never written in this repository: anybody can
read it.

## The first ten minutes

1. **Say you're on it** (Admin → On call, or reply to the text). **Ring an owner.** Nobody does this alone.
2. **Shut the door that fits** (Admin → Alarms). Each one works everywhere within a second or two. If you don't know what they've got, log everybody
   out and stop cash-outs: nobody loses anything by it.
3. **Don't delete, turn off or tidy up anything they've touched.** What's left behind is how we'll know what they took and whose it was.
4. **Write down what you see, and when**, on paper or somewhere that isn't ours. You'll be asked for it for months.

| What went off | What it most likely means | Shut first |
| --- | --- | --- |
| "Somebody has read our secrets", or a secret read by hand | They're in our Google Cloud with somebody's log-in, or have copied what's there | Everybody's log-in, cash-outs, other companies' software. Then "Change every key", below |
| "Somebody has the key our log-ins are signed with" | The same. By itself that key opens nothing (each log-in's looked up), so nobody's been into an account with it; but they may have the others too | The same |
| "Somebody has a copy of our database" | Names, emails, mobiles and addresses are out. Passwords and account numbers aren't (they're sealed with a key it doesn't hold) | Everybody's log-in. Then find how: which backup, which job, which person |
| "Somebody has a list of our members" | The same, or a company that has our members' addresses has been broken into (Resend, which sends our emails, first) | Nothing yet. Ask that company now |
| "Our pages aren't as we built them" | Somebody's changed what people are given, which is how card numbers are taken on other sites | **Put the version before back** (Admin → Updates). If the pages are still wrong in five minutes, shut the whole site at the edge, below |
| "One of the website's servers isn't running what we built" | Something was put up that didn't come from our own code | The same |
| "N members say somebody's been in their accounts" | One or two: their own password, from somewhere else. Three or more: look for what they share | Cash-outs. Everybody's log-in, if they logged in the same way |
| "Far more money than usual is being cashed out" | A real busy day, or many accounts taken | Cash-outs, until somebody's looked at whose they are |
| "Somebody's trying stolen passwords" | A script, with a list from another site. It's being held off | Nothing |
| Anything else from Google Cloud: access changed, a key made, the database opened, a log turned off | One of us, or somebody who has one of our log-ins. **Ring whoever it says did it.** If it wasn't them, their Google account has been taken | Take that account off the project (below). Then everybody's log-in |
| Somebody on the team did something they'd never do | Their log-in's been taken, or they've been talked into something | The staff pages, then Admin → Staff → "Log them out everywhere" and take their passkey off |

### If our own pages can't be trusted

- **The version before**: Admin → Updates → "Put the version before back"; or, with nothing of ours working, GitHub → Actions → **Put it live** → "Put the
  version before back".
- **The whole site, shut at the edge**: Fastly → the service → Resources → Dictionaries → `doors` → change `shut` to `yes`. Everybody gets our own page
  that says we'll be back, within a minute, whatever our servers are saying. Only what other computers have to tell us still comes through. Change it
  back to `no` to open it.
- **Tell people**: GitHub → Actions → **Post to the status page**. It needs nothing of ours.

### If somebody's Google account has been taken

1. Google Workspace's admin page → Users → that person → Security → sign them out of everything, and reset their sign-in.
2. Google Cloud → IAM → take them off the project. Look for anybody else you don't know, and for keys under each service account (there should be none).
3. Cloud Run → each service → Revisions: nothing there that our updater didn't put up (Admin → Updates says what it did, and when).

## What did they do?

Take copies before anything's changed: Google Cloud → AlloyDB → **Create backup**, and Logging → the bucket **kept** → download everything from a day before
the first thing you know of.

| Where | What it says | How far back |
| --- | --- | --- |
| Logging → the bucket `kept` | Who did what in Google Cloud itself, every secret read and everything asked of the database by hand. Nobody can change or delete it, us included | 400 days |
| Admin → Security | Everything our team did on the staff pages, and who looked at which member | 7 years; who looked, 12 months |
| Admin → Alarms | What went off, and what's been shut and opened | 2 years |
| A member's staff page | Their changes, log-ins' places, bids, sales and cash-outs | as the page says |
| Fastly → Next-Gen WAF | What was tried at the front door | 30 days |
| GitHub → Settings → Audit log; the history of `main` | Who changed the code, and who could have | 180 days |
| Stripe, Twilio, Resend | Each has its own record of who used its key, from where | as each says |

You're trying to answer five questions, and it's fine for the answer to be "we don't know yet": **How did they get in? Are they still in? What did they
see? What did they change? Whose was it?**

## Change every key

Only once you know how they got in, or they'll take the new ones too. In this order, because each is worth more than the one after it. "Put up the
settings" is GitHub → Actions → **Put it live** → "Put up settings Terraform has changed": a server reads its secrets as it starts.

1. **The people.** Every owner: Google, GitHub, Fastly, Stripe, Twilio, Resend, the domain's registrar, Apple and Google Play. Log out everywhere,
   change the password, take off any passkey, phone number or recovery email that isn't theirs.
2. **Log-ins**: a new `auth-signing-key` (`infra/README.md`, step 4), and **don't** keep the old one in `Auth__RetiredSigningKey` this time: everything signed
   with it stops. Then `auth-factor-key` only if you know it was read: everybody's authenticator app has to be set up again.
3. **The database**: a new password for each of its log-ins (`terraform apply -replace=random_password.database_api -replace=random_password.database`),
   which fills `database-url` and `database-admin-url`.
4. **Money**: Stripe → Developers → roll the restricted key and the webhook's secret (`stripe-secret-key`, `stripe-webhook-secret`). Look at Stripe's own
   payouts: the bank account is still ours?
5. **Between our own parts**: `edge-secret`, `link-secret`, `watch-secret`, `alarm-secret` (`terraform apply -replace=random_password.…`; the watcher's copy in
   GitHub's and Cloudflare's secrets too).
6. **The rest**: `twilio-auth-token`, `resend-api-key`, `anthropic-api-key`, `github-token`, `apns-private-key`, `courier-api-key`, `search-url`.
7. **Members' shops**: a new `shop-token-key`. Every connected shop has to be joined up again, and each shop told to turn our old access off.
8. **The vault's key** (`vault-key`): a new one in front of the old (step 4). Everything's sealed again by the next morning.

## Who has to be told, and by when

Get a lawyer on the phone before the first of these. This isn't advice; it's so that nothing's forgotten.

| Who | When | How |
| --- | --- | --- |
| The Australian Cyber Security Centre | As soon as you can: they help, day and night, for nothing | 1300 CYBER1 (1300 292 371), and cyber.gov.au → Report |
| The Office of the Australian Information Commissioner | If somebody could be seriously harmed by what was taken: as soon as you know that. If you only suspect it, you have 30 days at the very most to find out, and days is what's expected (Privacy Act 1988 (Cth), Part IIIC) | oaic.gov.au → Report a data breach |
| The members it's about | At the same time, in words anybody can follow: below | Email, and a notice in Tyrebiter. Never a text with a link in it |
| Everybody else | When members have been told, not before | The status page |
| Stripe and our bank | The same day, if money or a key of theirs is part of it | Their support lines |
| The insurer | Before paying anybody to help: many policies only cover who they've said yes to | The number on the policy |
| New Zealand's Privacy Commissioner | If any of the members are in New Zealand and could be seriously harmed: within 72 hours of knowing it (Privacy Act 2020 (NZ)) | privacy.org.nz → NotifyUs |

**If they ask for money**: don't answer, and don't pay, until a lawyer, the insurer and the Cyber Security Centre have been spoken to. Paying can be a crime in
itself, and hardly ever gets everything back. If it's ever paid, it has to be
reported within 72 hours at cyber.gov.au once we turn over $3 million a year (Cyber Security Act 2024 (Cth), Part 3), and is best reported before then too.

### What to say to members

Say what you know, what you don't, and what they should do. Never "we take security seriously", "sophisticated", or "no evidence that" when nobody's looked.

> **Somebody got into Tyrebiter**
>
> On [day] somebody we don't know got into [what]. They saw [exactly what, in everyday words: your name, email address and mobile number].
>
> They did not see [your password, your card, or the account you're paid into: only what's true].
>
> What to do now: [one or two things. If there's nothing, say so.] Be careful of anybody who rings or writes about this. We will never ask for your password, a
> code, or for you to move money.
>
> What we've done: [the door's been shut, how; who's been told].
>
> We'll write again by [a day], even if there's nothing new. Write to us at [address], or ring [number]. If you're worried about your identity, IDCARE
> helps for free: 1800 595 160.

## Opening up again

An owner opens each door, and only when each of these is true:

- You know how they got in, and it's shut.
- Every key above that they could have read has been changed.
- Our pages are as we built them (Admin → Early warning, "Our own rounds"), and every server's on a version our updater put up.
- Everybody on the team, every passkey and every connected piece of software is one somebody can vouch for.
- Somebody's watching for the next two days. They come back.

Cash-outs last of all.

## The week after

Write it down, for us and for anybody who asks: what happened, minute by minute; how we knew, and how long it took; what worked; what's being changed, by whom
and by when. Nobody's blamed: whoever pressed the wrong link tells us the next one wasn't good enough at looking wrong. Add what would have caught it sooner
to `tests/attacks`, and watch it catch it.

## Keep these true

- Two owners, at least, each with a passkey on their phone and another on a key in a drawer.
- Nobody rings, writes or messages to say they're from Tyrebiter, Google, Stripe or Apple and need your screen, a code or something installed. If it's
  urgent, that's how you know it isn't real. Hang up, and ring them on a number you already had.
- Twice a year an owner picks a row from the first table and rings whoever's on call with it, unannounced. They work down this page until the doors are shut.

## The numbers (by hand, on paper)

| | Name | Number |
| --- | --- | --- |
| Owner | | |
| Second owner | | |
| Lawyer | | |
| Insurer, and the policy's number | | |
| Who'd help us (an outside security firm) | | |
| Our bank's business line | | |
| The domain's registrar | | |
