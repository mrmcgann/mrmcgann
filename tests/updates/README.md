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

`--loud` says everything as it happens, and `--keep` leaves one that didn't end as it should up to look at. It keeps its copies of the
website in `UPDATES_WORK` (`/tmp/tyrebiter-updates`): delete them after building the website again. GitHub does all of them whenever something
that puts versions up has changed (`.github/workflows/rehearse.yml`), and nothing goes up until they've gone as they should.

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

RESULTS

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
  go without having been told to are enough.
- **The same version handed over twice went up twice.**
