# Breaking it on purpose

Everything Tyrebiter leans on will be slow, stuck or gone at some time: the database, one of our own servers, the company that
takes the card payments. These break each one for real, on one machine, to see what somebody using it gets. What each part does about
it is in CLAUDE.md, "When something breaks".

Nothing here touches a real Tyrebiter: it's a sample database and test mode (nobody's texted, emailed or charged).

## Trying it

```sh
(cd api && dotnet build) && (cd web && npx ng build)
BREAKS_DB=<a sample database> bash tests/breaks/up.sh
```

Then open http://127.0.0.1:8090, which is the site as the edge gives it, and break a line. Each is a cable between two parts:

| Line | Between |
| --- | --- |
| `5434` | the API and its database |
| `5081` | the API and everyone who asks it (the website's server, and the edge) |
| `4301` | the website's server and the edge |
| `5091` | live prices and the edge |
| `5435` | live prices and its database |

```sh
curl -X POST 127.0.0.1:5098/5434/hang          # stuck: takes everything, answers nothing
curl -X POST 127.0.0.1:5098/5434/cut           # gone: refused straight away
curl -X POST '127.0.0.1:5098/5434/slow?ms=800' # slow: everything arrives that much later
curl -X POST 127.0.0.1:5098/5434/ok            # mended
curl -X PURGE 127.0.0.1:8090/                  # the edge forgets what it's kept
```

`edge.mjs` reads its times and its words from `infra/fastly.tf`, and says what it did in `X-Edge`: "asked", "kept", "old copy" or
"our page".

In the middle of a rush, on the full-size database (`tests/load`):

```sh
node tests/breaks/cable.mjs 5434=/tmp/.s.PGSQL.5433
LOAD_PGHOST=127.0.0.1 LOAD_PGPORT=5434 bash tests/load/api.sh
node --experimental-strip-types tests/load/rush.mjs break
```

## What somebody gets

| What's away | Before | Now |
| --- | --- | --- |
| The database, gone or stuck | Waits of 4 to 20 seconds, then an error | Told in a few thousandths of a second. Searches of what's for sale are still answered from memory (19 in 20 of them in a rush), pages anyone has just looked at still open, and say when they're from. Back the moment it is |
| The API, gone or stuck | Pages said nothing was for sale, or that a listing wasn't there, and the edge kept them that way. Members were sent to log in | The edge's last good copy, or a page of ours that opens the one they wanted by itself. The page they're on stays as it was, says so across the top, and carries on. Nobody's logged out |
| The website's own server | An error page of the edge's | The same: the last good copy, or our page |
| Live prices, gone, stuck or no longer hearing of bids | (There weren't any: every page asked every few seconds) | Every page looks for itself instead, so a bid's on it within 5 seconds, and it's told straight away again once they're back. Nothing on the page says anything's wrong, because nothing is |
| Auctions due to close while nobody could bid | Closed as soon as it was back | Nothing closes; they get an hour to a day more, and everyone's told |
| A press whose answer is lost (a bid, a purchase, a message) | Could be done twice when it's pressed again | Sent again by itself, and only ever done once. If we can't say yet, we say that, and then how it ended |
| Stripe | "Something went wrong" after 80 seconds; a card that may have been charged was told it hadn't started | Told in seconds that cards aren't working and what does; a payment nobody answered about is found out about, and they're told |
| Codes to mobiles | "That number can't get codes" | That it's us, not their number, and another way to log in |
| Emails and alerts | Tried over and over, holding up the ones another company sends | They wait, and go when the company's back, and the rest go as usual |
| Photos, couriers, Claude, YouTube and the rest | A long wait, then an error of its own kind | Told what isn't working and to try again in a few minutes; the rest of the page carries on |
| A phone with no signal | "We couldn't reach Tyrebiter" and an empty screen | What they last looked at, with when it's from, and it carries on once there's a signal |

## In a rush (30 December 2026)

48 people looking round, watching and bidding on the full-size copy, and its database taken away for 20 seconds in the middle:

| | People were answered or told in | Searches still answered | Everyone answered again |
| --- | --- | --- | --- |
| Gone | 14 thousandths of a second or less for 19 in 20, 25 at worst | 92% | straight away |
| Stuck | 12 or less for 19 in 20, 30 at worst | 95% | straight away |
| Slow (0.3 seconds more each way) | everything was answered, slowly: half the searches within 2.2 seconds | all | straight away |

A three-hour outage on a busy evening, with 994 auctions due to close in it or soon after: found at the clock's next minute, all moved
and everyone told in 3 seconds, no auction locked for more than a fifth of a second.

## Live prices (31 December 2026)

A bid made by somebody else, and how long until it was on an auction's page that was open the whole time, with an hour to go (in its last
two minutes a page looks for itself every few seconds as well, whatever it's told):

| Live prices | A bid was on the page after | Straight away again |
| --- | --- | --- |
| Working | 26 to 127 thousandths of a second | |
| Gone | 1.4 to 5.0 seconds | 1.8 seconds after they were back |
| Not hearing of bids, their line to the database gone | 1.4 to 4.8 seconds | 11.8 seconds |
| The same line stuck | 1.4 to 5.8 seconds | 6.8 seconds |
| Stuck: they take the question and never answer | 26 seconds for the first, which is how long a page waits before it gives up on an answer; then 0.7 to 5.5 seconds each | straight away |
| Gone, and the database with them | it says across the top that it can't reach us | found within 5 seconds of being back, and told straight away 17 seconds after |
| Working, with the API gone | nobody can bid, and nothing is said until the page needs something | straight away |

Two things this found, both put right: with their line to the database gone, live prices went on saying nothing had changed, so nobody looked
for themselves; and a page went back to waiting on a stuck answer again and again, with one look between each.
