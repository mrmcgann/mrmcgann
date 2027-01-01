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
