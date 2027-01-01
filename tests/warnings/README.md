# Quiet faults, rehearsed

The worst faults don't make a sound. A bid button does nothing, codes stop arriving, a rule turns everybody away: no machine of ours is in any
trouble, and the first we'd know of it is a member writing in. Early warning is for those (CLAUDE.md, "Early warning"). These break things on
purpose, one at a time, and tell nobody: the real API, live prices and website here, the clock coming round each minute, and a small town of
people on them, about four a second, looking round, searching, bidding, logging in and having codes sent. How long until it's said? Is it the
right thing that's said? Is what did it at the top of the list? And with nothing wrong, is nothing said?

Nothing here touches a real Tyrebiter: it's a made-up one in test mode, and nobody's texted or emailed. Claude isn't asked, as there's no key
here, so "what did it" is only as far as our own rules get. What's usual is made up from the town's own first few minutes, as if the last five
weeks had all been like them, give or take a third.

## Doing it

```sh
(cd api && dotnet build src/Tyrebiter.Api) && (cd web && npx ng build)
bash tests/updates/db.sh                              # its own small database, once (Postgres 16 on this machine; PGHOST, PGUSER)
node --experimental-strip-types --no-warnings tests/warnings/rehearse.mjs               # every one: about two and a half hours
node --experimental-strip-types --no-warnings tests/warnings/rehearse.mjs bids terms    # only these
```

`--loud` says everything as it happens, and what each person's asking came to; `--keep` leaves one up to look at. Whatever ends a rehearsal, all
it started is stopped with it, and none begins while something else is answering on one of its ports. What each came to is left in
`WARNINGS_WORK` (`web/dist/warnings`). GitHub does the quick ones whenever something that decides what's said has changed
(`.github/workflows/rehearse-warnings.yml`), and no new version goes up until they've gone as they should.

The rules themselves are also tried on months of made-up days, big sites and small, in a few seconds: `JourneyRulesTests` (each kind of fault, at
any hour, and ordinary weeks with nothing wrong in them, holidays and the clocks changing included). Run both after changing a rule.

## What's what

| | |
| --- | --- |
| `town.mjs` | The people: what they do, how often, from the website and both apps, and what each of them was told |
| `rehearse.mjs` | The site they're on, what goes wrong with it, and how each should end |

## How each went

On 1 January 2027, with everything on one machine with two cores (the quick ones on GitHub's too: in brackets). The clock comes round once a
minute, so each can be up to a minute sooner or later. The people here do about 220 things a minute between them: with fewer, it's our own robot,
every five minutes, that finds most of it.

| | Said after | What was said | What our own rules put first | What the checks there were before said |
| --- | --- | --- | --- | --- |
| `scripts` The scripts of a new version aren't there | 41 s (60 s) | "Pages can't get their scripts: 42 in the last 10 minutes" | The new version | Nothing |
| `held` Something left open that every bid waits for | 42 s (27 s) | "Something left open in the database is holding others up (1 waiting)" | That, whose it is and since when | That there was a new kind of error |
| `bids` One listing in four can't be bid on | 1 min 49 s (2 min 26 s) | "Bids and purchases are failing: 5 of 61 in the last 10 minutes" | The fault itself, in the database's words | That there was a new kind of error |
| `night` Nobody can log in, and nobody's about to try | 3 min (3 min) | "Our own robot can't log in" | The fault itself | After two minutes, that there was a new kind of error |
| `terms` New Terms that nobody's told to accept | 4 min 25 s (4 min 31 s) | "Nobody can bid or buy: 53 of 54 tries in the last 5 minutes were turned away" | That they're all told the same thing, then who changed the Terms | Nothing |
| `button` A new version whose bid button does nothing | 9 min 13 s | "Far fewer bids and purchases than usual: 1 in the last 10 minutes" | The new version | Nothing |
| `codes` Codes that never arrive | 9 min 32 s | "Codes aren't getting through by text: 11 sent, and none typed in since 4:29 pm" | That it can't tell: nothing of ours did it | Nothing |
| `slow` The database gets slow to answer | 1 min, a word | "Listings are slow to open", and two minutes later "The database is slower to answer than usual (603 ms; it's usually about 1)" | The database | Nothing |
| `guessing` Somebody trying other people's passwords | 1 min 7 s, a word | "Logging in: far more turned away than usual (159 of 182 in the last hour)" | Nobody's paged, so it isn't looked into | Nothing |
| `prowler` The same at three in the morning, and somebody trying every address there is | 41 s, a word | The same, and "Opening listings: far more turned away than usual" | Nobody's got up, in 12 minutes of it | Nothing |
| `calm` Nothing wrong, then six times as many people | | Nothing, in 20 minutes | | |

Our team was told within a second or two of it being said, by its own name, though small things had been wrong for hours. Once it was mended it
was over in 9 min 30 s (`bids`) and 6 min 26 s (`codes`), and how that was going was said from the first minute.

## What they found

These were wrong in what we'd built, or thought we knew, and wouldn't have been found by reading it:

- **A fault of ours that was put politely was counted as somebody being told no.** One listing in four couldn't be bid on, and nothing said so:
  "Couldn't place your bid. Try again." looks just like a bid that was too low. Anything broken in the database is noticed now in the one place
  everything goes through, whatever's said to the person who pressed; and a new version that breaks things politely is put back like any other.
- **About twenty-five places that put a fault politely told nobody else**, and what the database only warns of was in a log nobody reads. Both are
  written down with every other fault.
- **It took ten minutes to hear that everybody was being turned away.** Five leave no doubt, when enough of them have tried.
- **Codes that stopped arriving took nearly half an hour to notice**, however many people were waiting for one: those typed in just before it began
  were still being counted. How long it's been since anybody typed one in is what says so now, in about ten minutes. And when it's only one phone
  company, or one kind of email address, that they don't get through to, that's a word in the day, where nothing was said of it at all.
- **Somebody guessing passwords at three in the morning was "Nobody can log in".** By day it was a word, as members were logging in all the same; at
  night there's hardly a member about to show that they can, and somebody would have been got up for it most nights of the year. So would a
  scanner asking for a hundred addresses there never were. We only saw it because a rehearsal had left its guesser going into the next one. What our
  own robot has just done isn't said to be something nobody can do, and search engines, other people's scripts and addresses there never were
  aren't counted among what people do.
- **Something small that had been wrong for days hid whatever broke next.** There's only ever one problem open at a time, so a bid button that
  broke was one more thing wrong with last week's. "I'm on it" holds for an hour now, each new one is told from the start, and each look into why
  is about what's failed since the last.
- **And while nobody had said they were on the small one, what broke behind it was only ever told by the small one's name**: the texts said pictures
  were slow to draw, and it was the bids. What members feel is said first now, by its own name, and everyone who was told hears when it's over.
- **A look into why that couldn't tell held up the next one for half an hour**, whatever had broken by then.
- **What was failing was given the reason other people were being turned away**, as the two were added up together. A problem that came back was told
  by the name of whatever had broken first, not what was broken.
- **Something left open in the database was only ever "we can't tell".** Somebody's console, left half way through a change, holds up every bid that
  needs the same row, and nothing of ours is at fault. It's found within a minute now, with who and since when, and one press lets the rest past.
- **A line to the database that gets slow was only "pages are slow"**: nothing said which part. How long it usually takes to answer is known now.
- **When nobody did something any more, it couldn't tell when they'd stopped**, as a minute nobody asks in leaves nothing behind. So the version that
  went up as they did was only thought to be ten minutes too early.
- **A fault in only what our own robot can't do wasn't put first** among what might have done it, though nobody else had tried at three in the morning.
- **Nobody fixing something could see whether they had.** It was still said a quarter of an hour after it was mended, as the last of those who
  couldn't had to drop out of the count first. It's over now once so many have got through since that there'd surely have been another, and how
  that's going is beside it from the first minute.
- **A company that couldn't be asked in the morning was written down as a fault of ours every minute, all day.** What it said last stands until
  tomorrow's look, and it's said once nobody's been able to ask it for three days.
- **Six times as many people writing to us six times as often was said to be a worry**, and so was a busy Tuesday lunchtime. What's usual goes by how
  many people are here, as well as by the hour.
