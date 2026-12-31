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

On GitHub's machines, 31 December 2026. People asked for 35,206 things in all, and none of them went wrong: a page that couldn't be drawn was the
last good copy of it, and a press waited and was done once. For real it takes longer, and everything that couldn't be sent waits that much
longer: Google's stand-in changes two databases over in a second and a half, and whatever might be left of a city that's gone is given 14 seconds
to stop here, where it's a minute and a half (`Pace.Lease`).

| What happened | How long nothing could be sent | Things people asked for | Bids and top-ups that weren't kept |
| --- | --- | --- | --- |
| Everyone moved to Melbourne, and home again | 6 seconds each way | 1,905 | None |
| Sydney unplugged, everyone in Melbourne; Sydney back, and everyone home again | 17 seconds from somebody saying it had gone; 6 seconds going home | 6,710 | 10 of the 139 in its last minute: those of its last second |
| The same with no copy of the database in Melbourne, only a backup | 20 seconds from somebody saying so; 6 seconds going home | 3,914 | Everything since the backup (118, in 16 seconds) |
| Sydney cut off from everything, but still going inside | 17 seconds from somebody saying so | 1,579 | None |
| Sydney goes while everyone's being moved out of it | 17 seconds from somebody saying so | 1,428 | None |
| The job that moves everyone is stopped half way: four times there and back, and three more as it takes over | 19 and 21 seconds | 9,550 | None |
| The two databases won't change places | Everyone stays; 6 seconds the next time it's asked for | 1,873 | None |
| Melbourne's website is on an older version: it's put right first, and that version's put back once everyone's there | 6 seconds | 1,289 | None |
| Things that shouldn't be done, and aren't | Never | 2,454 | None |
| Every kind of backup taken, put back and looked through; broken ones found out; all of it opened again with nothing of Google's | Never | 4,504 | None |

Two more were added that evening, and these are from the machine they were written on:

| What happened | How long nothing could be sent | Things people asked for | Bids and top-ups that weren't kept |
| --- | --- | --- | --- |
| Sydney goes while Melbourne's copy is still being made bigger, for everyone to be moved to it | 28 seconds from somebody saying it had gone: Google won't let go of a copy until it's finished with it, and it had most of 30 still to go | 1,641 | None |
| Sydney's in trouble and nobody can wait: everyone's moved with an auction about to close, and the database is made bigger once they're there | 6 seconds, 8 after it was asked for | 3,526 | None |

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

And these by reading it all again once it was done. The rehearsals look for each of them now (what every one leaves costing, a look that's being
made while everyone's moved, a copy kept as big as Sydney's, one that Google won't delete, Terraform run as if everyone were in Melbourne, and
Sydney going while Melbourne's copy is still being made bigger):

- **A move that was put back left Melbourne's copy as big as Sydney's database**, for as long as nobody noticed: nearly US$900 a month. The daily
  look puts to rest whatever's been left going there.
- **A copy kept as big as Sydney's took over with nothing beside it to carry on from if it stopped.** Only one that had to be made bigger was given
  another.
- **A daily look that was being made while everyone was moved could have stopped the clock of the city they'd just been moved to.** It changes
  nothing once a move's begun.
- **A backup that was put back to be looked through, and then couldn't be done away with, was only said to be costing us in a log** nobody reads.
- **Forgetting to tell Terraform where everyone is would have let the servers they were using sleep whenever it was quiet**, until somebody
  noticed. The daily look sees that they're kept going, too.
- **If Sydney went early on in a planned move, nobody could take over until that one had found out**: it could be minutes, waiting for Google to
  make Melbourne's database bigger, and GitHub would have held the second one back until it had finished watching the first (or a daily look, or a
  new copy: hours). That's just when it would happen, as the guide says to begin one when Google says Sydney's in trouble. The second takes over at
  once now, and asks Google again until it's finished with the database.
- **And one that can't wait needn't**: asked for with *anyway*, everyone's moved first and the database is made bigger once they're there.
