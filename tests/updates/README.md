# Updates, rehearsed

A new version goes up beside the one everyone's using, a few people are sent to it, then more, then everyone; and when it's any worse,
they're all put back by themselves (CLAUDE.md, "Safe updates"). These do it here before it's done for real: the real API, live prices,
website, updater and database job, with people on them all the while, and versions that go wrong in every way we could think of.

Nothing here touches a real Tyrebiter: it's a made-up one in test mode, and Google is a stand-in.

## Doing it

```sh
(cd api && dotnet build src/Tyrebiter.Api) && (cd web && npx ng build)
bash tests/updates/db.sh                       # its own small database, once (Postgres on this machine; PGHOST, PGUSER)
node --experimental-strip-types --no-warnings tests/updates/rehearse.mjs            # every one: the best part of an hour
node --experimental-strip-types --no-warnings tests/updates/rehearse.mjs fails held # only these
```

`--loud` says everything as it happens, `--keep` leaves one that didn't end as it should up to look at, and `--real` goes as slowly as a
real one does. It keeps its copies of the website in `UPDATES_WORK` (`web/dist/updates`): delete them after building the website again.
GitHub does all of them whenever something that puts versions up has changed (`.github/workflows/rehearse.yml`), and nothing goes up until
they've gone as they should.

An update takes the best part of an hour and a half; here it's a few minutes (`Update__Pace__…` in `rehearse.mjs`), so everything is
asked to be noticed twenty times as quickly, with a few dozen things asked for at each step where the real site has thousands.

## What's what

| | |
| --- | --- |
| `cloud.mjs` | The stand-in for Cloud Run: each version of a service is a process of its own, who's sent where goes by its share, one with nobody on it is told to stop and stopped ten seconds later, one that crashes is started again. It counts what each answered and says so a little late, as Google does |
| `crowd.mjs` | The people: looking at pages and listings, searching, watching prices change, bidding, and somebody with a page left open from the version before. Anything that would look wrong to one of them is counted: an error, a wait of 15 seconds, a script that's gone, a bid that isn't there afterwards |
| `rehearse.mjs` | The rehearsals, and how each should end |
| `faults/` | What's wrong with a bad version, loaded into the real servers as they start: they're otherwise the same |
| `migrations/` | Changes to the database that are only in a rehearsal: a good one, one that can't be made, one to a busy table |
| `on-purpose.txt` | The tests of the version before that a change is meant to break, each with why (`scripts/version-before.mjs`) |

## How each went

On GitHub's machines, 31 December 2026, twenty times as quickly as a real one goes. 192,698 things were asked for in all, and only the bad ones lost
any of them: 35, before they were noticed.

| What went up | How it ended | In | Things people asked for | That went wrong |
| --- | --- | --- | --- | --- |
| A good version, with a change to the database | Everyone's on it | 3 min 32 s | 16,117 | None |
| One whose API can't answer 1 in 10 | Put back | 56 seconds | 4,625 | 14 |
| One that's fine until it's been up a while, then can't answer 1 in 4 | Put back | 1 min 33 s | 7,528 | 14 |
| One whose API takes 0.7 seconds longer over everything | Put back | 2 min 12 s | 8,958 | None |
| One whose API stops by itself while people are on it | Put back | 40 seconds | 3,494 | 1 |
| One where something new goes wrong behind answers that look fine | Put back | 23 seconds | 2,176 | None |
| One whose API won't start | Stopped, with nobody on it | 10 seconds | 1,339 | None |
| One that leaves out something pages and apps go by | Stopped, with nobody on it | 15 seconds | 1,723 | None |
| One whose change to the database can't be made | Stopped, with nobody on it | A second | 710 | None |
| A change to a busy table while somebody else has hold of it | Everyone's on it | 3 min 45 s | 16,851 | None |
| One whose website can't draw 1 page in 5 | Put back | 2 min 51 s | 12,871 | 2 |
| One whose website's fine until it's been up a while, then can't draw 1 page in 3 | Put back | 2 min 39 s | 12,101 | 4 |
| One whose website's scripts were never put up | Put back | 1 min 42 s | 7,957 | None |
| A good one, whose updater is stopped half way | Everyone's on it | 3 min 12 s | 14,603 | None |
| Put back by hand, from GitHub, half way up | Put back | 2 min 43 s | 12,656 | None |
| Put back by hand a while after it was done | Put back | 3 min 32 s | 15,987 | None |
| A good one, while Google's own controls can't be reached for a while | Everyone's on it | 4 min 21 s | 19,647 | None |
| The same version with a setting changed | Everyone's on it | 7 min 25 s | 33,355 | None |

A good one, with a change to the database, has gone up as slowly as a real one does too (`--real`): an hour and a quarter, half an hour of it
the watch at the end. 330,190 things were asked for and 25,002 bids made while it did, and nothing went wrong for anybody.

What each said as it went is kept on GitHub for a fortnight ("updates-rehearsed", on the run's page).

## What they found

These were wrong in what we'd built, and wouldn't have been found by reading it:

- **Nobody was looking at the API while the website went up.** One whose API went bad at that moment got 376 of 12,597 things wrong
  before it was put back. Everything that's changed so far is looked at until it's all over: 14 of 7,435.
- **A bad moment for both was put down to the new one.** Four failures against three of the version before's was called worse. It's now
  asked how likely that would be if there were nothing between them, and it takes less than one chance in two thousand.
- **A slower version went all the way up when it was quiet**: there were never enough answers to be sure of an average. It goes by how
  many took longer than they should, which forty can tell.
- **One whose API kept stopping by itself went all the way up.** A server that stops can't count what it was doing, and Google starts
  another so quickly that hardly anybody's told anything went wrong. Every server now says it's still here every few seconds, so two that
  go without having been told to are enough. Google counts what they took with them as failed, a few minutes later: when that's seen first
  and its own servers had counted none of them, why it was put back says so, and whoever has to mend it knows where to look.
- **A few failures at each step were forgotten at the next.** Two of 14 while 5 in a hundred were on it, then three of 32 at 25: neither was
  enough by itself, so half of everyone had it before it was put back. What it did at each step goes on counting now, each held to its own minutes.
- **One page in 31,096 never came.** The website's server closed any connection that had been quiet for five seconds, and so did the stand-in
  edge, which had done it at the very moment one was used again. Ours would have done the same to Google's front end. None of our servers
  closes a quiet one first any more, and one that's told to stop says which answer's the last on each, so it's gone in a second and a half
  where it had been seven.
- **The same version handed over twice went up twice.**
- **A search could be answered from a copy kept a moment before while a busy table was being changed.** The change waited up to a second for its
  turn, and everyone who wanted that table waited behind it. It now waits half a second, which is less than a search is given before that happens.
