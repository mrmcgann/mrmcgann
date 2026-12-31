# Two cities, rehearsed

Tyrebiter runs in Sydney, and a second one in Melbourne is there to take over (CLAUDE.md, "The backup city"). These move everyone there and
home again before it's done for real: two cities here, each with its own database, the real API, live prices, website and jobs, and people on
them all the while, looking round, watching prices and bidding. Sydney is unplugged, cut off and brought back; the job that does the
moving is stopped half way; and every kind of backup is made, put back and looked through, then all of it opened again with nothing of Google's.

Nothing here touches a real Tyrebiter: it's a made-up one in test mode, and Google, the edge and the other company are stand-ins. So how long
Google itself takes over its part isn't here: it says nothing of that anywhere, and the first time it's done for real will show it.

## Doing it

```sh
(cd api && dotnet build src/Tyrebiter.Api) && (cd web && npx ng build)
bash tests/updates/db.sh && bash tests/cities/db.sh   # its own small database, once (Postgres 16 on this machine; PGHOST, PGUSER)
node --experimental-strip-types --no-warnings tests/cities/rehearse.mjs             # every one: about twenty minutes
node --experimental-strip-types --no-warnings tests/cities/rehearse.mjs lost cut    # only these
```

`--loud` says everything as it happens, and `--keep` leaves one that didn't end as it should up to look at. It keeps the two cities' databases
in `CITIES_WORK` (`web/dist/cities`). GitHub does all of them whenever something that moves everyone, or makes a backup, has changed
(`.github/workflows/rehearse-cities.yml`), and no new version goes up until they've gone as they should.

## What's what

| | |
| --- | --- |
| `world.mjs` | The two cities: each one's PostgreSQL (the second a real copy of the first, kept up by PostgreSQL itself), its servers, and a line between them that can be cut; unplugging one, and bringing it back as it was |
| `google.mjs` | The stand-in for Google: its databases and their backups (the two change places, a copy's let go of, one's put back), the clocks, the secrets, the bucket both cities share, and the edge's own list. `tests/updates/cloud.mjs` is its servers |
| `elsewhere.mjs` | The other company that sealed backups are sent to, checking each thing's signature as a real one does |
| `people.mjs` | The people, and everything each of them did: what was lost, what was done twice, how long anybody waited |
| `rehearse.mjs` | The rehearsals, and how each should end |

## How each went

RESULTS

## What they found

These were wrong in what we'd built, or thought we knew, and wouldn't have been found by reading it:

- **If Sydney went while everyone was being moved out of it, nobody could take over from it.** There's only ever one move at a time, and the one
  that had died with it was still written down as going. That's just when somebody would have begun one. Taking over closes whatever was half way.
- **A version couldn't be put back once everyone was in the other city**, as Google calls it something else there. It's put up again there now, from
  what was in it, and then everyone's sent back to it.
- **One press brought back a city that had been cut off.** It stops by itself when it can't read which city's in charge and nobody's being
  sent to it. One late press from some corner of the edge that hadn't heard yet was enough for it to think it was in charge again, a minute
  after the other one was. It now takes a minute of people on end.
- **A backup that had only just been put back took bids before it had been told to take over**, while its counters could still give out numbers
  somebody already had. A database that's never been told of the turn everyone's on now waits to be.
- **The second time the clock looked, it sent for a second job** to move everyone while the first was still starting.
- **A cut line was a crash.** .NET 10 throws something else for a connection that breaks half way than for one that's refused, and only the
  second was expected. Everything of ours that asks another company something takes both the same way now.
- **A sealed backup with a piece missing said only "the copy had already ended"**, not which piece, or that one was missing at all.
- **Two sealed in the same minute had one name**, so the second would have been written over the first.
- **Keeping the backup city asleep would have made every update look slower than it was**: how many servers are always kept going is now said
  for each city, and a new version nobody's on yet had none of its own.
