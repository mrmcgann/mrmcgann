# The outside test: what to send a firm

Before the launch, people who break into things for a living try to break into Tyrebiter, with our permission. Everything here has been tried already by
whoever built it (`tests/attacks/README.md`), which is exactly why somebody else has to: nobody finds the holes in their own thinking.

The first part is for whoever books it. The second is the page to send, as it is, to three firms for a price.

## Booking it

- **When**: about six weeks before the launch, once the site's up on Google Cloud, behind Fastly, with everything in `infra/README.md` step 32 done. A test
  takes two or three weeks, then there has to be time to mend what they find and for them to look again.
- **Who**: a firm that does nothing else. Ask each for: the names of the people who'd do it and what they're certified in (CREST is the one to look for; its
  website lists the firms it's been through); a report they've written for somebody else, with the names taken out; what insurance they have; where they'd keep
  what they find, and when they'd destroy it; and a fixed price that has looking again at what's been mended in it.
- **In writing, before they start**: our permission, signed by an owner, naming what they may touch and the dates. Without it, what they're about to do is a crime.
  Tell Fastly and Google first, or theirs will take it for the real thing (each has a page about testing what you have with them).
- **Who's told here**: whoever's on call, and nobody else. Whether our alarms notice is part of what's being tested.
- **Afterwards**: everything they found goes in as work, the worst first, and nothing launches with one left that's "high" or worse. Each gets a try of its own in
  `tests/attacks`, so it can't come back. Then once a year, and after anything big changes.

## The page to send

> **Tyrebiter: a security test before launch**
>
> Tyrebiter is an Australian marketplace where people sell vehicles, boats, aircraft, parts and gear by auction, Buy Now or an asking price. Buyers pay sellers directly.
> We take our own fees (cards through Stripe) and hold a balance members pay those fees from. It opens in June 2027 and has no members until then.
>
> **What we'd like tested**
>
> 1. The website and its API: about 400 addresses, as nobody, as a member, as a business and its team, and as software a business has connected.
> 2. Our own team's pages: as somebody with each role, and as somebody who shouldn't be there.
> 3. The iPhone and Android apps, and what they keep on a device.
> 4. What's in front of it and under it: Fastly's rules and firewall, and how our Google Cloud project is set up (to read, not to change).
> 5. How a new version gets from our code to the site: GitHub, what it may do, and what signs it.
> 6. If you do it: ringing or writing to our support as a member who's locked out, or as one of us.
>
> You'd have the code, all of it, and somebody who knows it to ask. We'd sooner you spent your time on the hard parts than on finding your way in.
>
> **What you'd have to work on**
>
> A copy of all of it, of your own, on Google Cloud behind Fastly, with a made-up town of members in it: two members' accounts, a business with a store and three
> people on its team, and one person in each of our own team's seven roles, each with a passkey. Nobody real is in it, and nobody else will be using it.
>
> **What we'd most like to hear about**
>
> - One member seeing or changing anything of another's: who they are, what they've bid at most, where they live, the account they're paid into.
> - Anybody ending up with money on a balance, a promotion or a sale that wasn't paid for.
> - Getting into an account with its password, its email, a copy of its browser's cookies or its phone, and how much that would get you before its owner was told.
> - One person on our team doing what's meant to take two, or reading through members without being stopped.
> - A bid, an offer or a close that isn't fair: seen early, placed late, or changed.
> - Anything of yours running in front of our members, in a page, an email, an app or a version we put up.
> - What a copy of the whole database would be worth.
> - Anything you did for longer than ten minutes that none of our alarms noticed.
>
> **What we've tried ourselves**
>
> Sixteen ways in, nearly six thousand tries, again on every change; you'd have what each of them does and what came of it. We hold ourselves to OWASP's ASVS 5.0 at its
> highest level, and to its MASVS for the apps: tell us where you think we don't meet them.
>
> **What's not in it**
>
> The companies we use (Stripe, Twilio, Resend, Shopify and the like), anybody else's site, and knocking anything over by sheer weight without asking first.
>
> **What we'd like back**
>
> A call the same day for anything serious. Then a report: each thing you found, how to do it again, how bad it is and why, and what you'd do about it; what you tried
> that held; and what you couldn't get to. Once we've mended them, another look at each, and a letter of a page we can show the companies we work with.
>
> **What to tell us**
>
> Who would do it, how many days each part would have, when you could start, a fixed price with the second look in it, and what you'd need from us first.
