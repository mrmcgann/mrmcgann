# What the launch-day test found (30 December 2026)

A copy of Tyrebiter the size of a busy one (150,000 listings for sale, as many that have closed, 600,000 members) was hit
with far more people than it could take. The numbers are in [results/before.json](results/before.json) and
[results/after.json](results/after.json).

**Read them as "how much work is each one", not as "how many can we take".** The crowd, the API and the database all ran
on one small machine with two processors between them. In production the API has two processors to each server and up to
forty servers, the database has a machine of its own, and Fastly answers most of what anyone can see before it reaches us.

## Before and now

Processor time for each answer, in thousandths of a second:

| | before: database + API | now: database + API |
| --- | --- | --- |
| A search | 425 + 31.6 | 0.9 + 4.6 |
| A listing | 156 + 10.9 | 4.9 + 3.5 |
| A live price | 0.45 + 0.13 | 0.06 + 0.06 |
| A bid, with the price it's asked against | 13.6 + 0.8 | 3.0 + 0.5 |
| Who I am (every page a member opens) | 3.1 + 0.8 | 0.7 + 0.3 |
| My side of a listing | 6.5 + 0.4 | 0.35 + 0.1 |
| A look counted | 5.0 + 0.55 | 0.05 + 0.06 |
| My watchlist | 6.5 + 0.65 | 4.3 + 0.8 |

What the same small machine could do:

| | before | now |
| --- | --- | --- |
| 48 people looking round | 8 answers a second | 499 a second, the slowest a third of a second |
| 48 members looking, watching and bidding | 44 a second | 771 a second, the slowest a third of a second |
| 300 members bidding on one listing in its last seconds | 850 a second | 2,737 a second, and nobody else held up |
| Thousands of auctions closing at the same moment | 1,000 closed in 3.5 s, but that minute's clock took 154 s and three nightly jobs gave up | 3,000 closed in 16 s, everyone told (12,477 messages) in 49 s, while people went on searching |
| 1,500 people at once on one server | not tried: 48 had stopped it | everyone answered, half within 5.5 s; back to normal 2 s after they left |
| A new server ready for visitors | not measured | 3.2 s, with everything that's for sale already in its memory |

The website's own server, a page at a time (it shares the machine too): the home page, joining, the watchlist and Help are
served from memory (8,700 to 15,500 a second, where each took 14 to 41 thousandths of a second to draw); a search page
56 a second, from 14; a listing 43 a second, from 33.

Afterwards `check.mjs` looked at every auction anybody had bid on (7,492 bids on 5,383 listings): the right person leads
each one, at the right price, nothing's sold twice, nobody's told the same thing twice, and the books add up.

## What gave way, and what was done

1. **Searching read half a gigabyte.** A listing is a wide row, and a search that had to look through many read them all.
   What a search looks at is now in a small table of its own (`live_lots`), kept in the same transaction as the listing,
   and each API server has all of it in memory, a second behind. Searches, counts and suggestions no longer ask the
   database at all. The database's rules are still the rules: `LiveIndexTests` hold the one to the other.
2. **A listing's page asked for far more than it showed.** Its "other listings you might like" read every listing of its
   make. It's found by its price on both sides now, and each listing's card is read once, whatever page it's on.
3. **Every look wrote to the listing**, the same row a bid has to change. Looks, visits and ad views are added up on each
   server and written together, once a second.
4. **A bid was written into two dozen indexes as well.** They were only there for searching, so they've gone, and a bid
   writes one row.
5. **Everyone shared one queue for the database.** A rush of searches held up bids; bidders waiting on one listing held up
   everyone. Public reads, members and the clock have connections of their own now, and bidders on one listing wait their
   turn without holding one.
6. **Too many servers for the database.** The settings allowed 200 servers with 50 connections each: ten times what the
   database takes. It's 40 with 15 now, and Terraform refuses settings that don't add up.
7. **The night's jobs ran in front of closing auctions.** The clock has two lanes: what people are waiting for, and what can
   wait.
8. **Saved searches' alerts, dealers' packages and the nightly check of what's on show** each went through everything one at
   a time. Each looks once now.
9. **Texts, emails and alerts went one at a time**, and one a company was too busy to take was given up on after half an
   hour. They go together, back off when they're asked to, and are tried for a day.
10. **When the database went away, the site did too**, and stayed away. Pages anyone can see are answered with the last copy,
    everything else says it's very busy for a moment, and it's all back a second after the database is.
11. **The website drew every page for every visitor.** One that's the same for everyone is drawn once.

## When the database goes away in the middle of it

Tried with `break` once everything in build 24 was in ([results/break.json](results/break.json)): 48 people looking round, watching and
bidding, and the database gone, stuck, then slow for 20 seconds each. Gone or stuck, everyone was answered or told within 31 thousandths
of a second, and more than nine searches in ten were still answered. Slow (0.3 seconds more each way), nearly everyone was answered, half
the searches within 2.3 seconds. Each time, everybody was answered again the moment it was mended. It used to log every one of those people
as a fault, 13.6 MB of it in 40 seconds from one server; it says so once now, and how many.

The rest was run again with it, and costs the same as above.

## Live prices, and closing on the second (31 December 2026)

Everyone with an auction open is asking what's new and is kept waiting until something is. The same small machine, now with the server
that answers them on it as well ([results/live.json](results/live.json)):

| | Half of them had it after | 95 in 100 | The last of them |
| --- | --- | --- | --- |
| 900 people watching one auction, each asking for themselves, a bid every 0.4 seconds | 48 thousandths of a second | 77 | 108 |
| The same, with 8 of them bidding on it at once, two or three times a second each | 45 | 82 | 130 |
| 600 watching, 60 of them bidding at once | 36 | 59 | 100 |
| 5,000 people watching through the stand-in edge, which asks once for all of them | 182 | 354 | 508 |

That's from the bidder pressing the button to the price on somebody else's screen, everything between them on this one machine but the
internet itself. Everybody had the right price at the end, every time. Through the edge a bid costs live prices 4 thousandths of a second
of processor however many people are watching; without it, 0.08 for each of them.

With everybody's price a moment old instead of up to a second, more bids go in: of 8 people pressing "Place bid" at once, 6 in 10 bids were
taken and the rest were told it had just gone up. With 60 at once it's 15 in 100, since only one of them can be next.

Auctions that all close on the same second, and how long after it each was closed on every screen (the first second is on purpose, so a bid
that reached us in time is in first):

| | Half after | The last after | Everyone emailed or told |
| --- | --- | --- | --- |
| 200, while people search as fast as this machine can answer them | 1.9 s | 2.1 s | 5 s |
| 3,000, with nothing else going on | 4.5 s | 7.1 s | 29 s |
| 3,000, while people search as fast as this machine can answer them | 9.2 s | 15.6 s | 42 s |

It was the clock's next minute before, up to a minute late, and then 16 seconds for the 3,000. The ones with bids on them go first. On this
machine the database closes about 400 a second with both processors to itself; production's has at least twice as many.

Two things made it slow at first and were put right: each few it closed began by looking through everything that was due for a kind of sale
we don't have, and one at a time was closing them where the database can take three.

The rest of the rush was run again with live prices on: each answer costs within a tenth of what it did, and the machine gave about a tenth
fewer of them a second, since it had one more server to run.

## What's left

- The same test on the real thing, in Google Cloud, before launch: this machine can't say how many people production takes.
