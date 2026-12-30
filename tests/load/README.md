# The launch-day test

A made-up Tyrebiter the size of a busy one, and far more people than it should ever get, through the real API and the
real website. It answers four questions: how many people can one server look after, what gives way first, what does
everyone else get while it does, and is every auction still right afterwards. What it found, and the numbers now, are in
[RESULTS.md](RESULTS.md).

Nothing here touches a real Tyrebiter. It has a database of its own, made-up members and listings, and test mode on
(nobody's texted, emailed or charged).

## How big

150,000 listings for sale, as many that have closed, 600,000 members (half of them can bid), 2,000 businesses with a
store, 620,000 bids, 1.6 million things on watchlists, a million recently viewed, 200,000 saved searches, a million
notifications and 700,000 visits. Any of them can be changed: `LIVE=20000 USERS=80000 node … build.mjs`.

## Setting it up

You need Postgres 16, .NET 10 and Node 22, about 6 GB of disk, and ten minutes the first time (four of them the database being
filled).

1. A Postgres of its own, on port 5433, so nothing else is slowed down or touched:

   ```sh
   initdb -D /var/tmp/pgload -U postgres -A trust
   cat >> /var/tmp/pgload/postgresql.conf <<CONF
   port = 5433
   unix_socket_directories = '/tmp'
   shared_buffers = 1GB
   max_wal_size = 4GB
   shared_preload_libraries = 'pg_stat_statements'
   CONF
   pg_ctl -D /var/tmp/pgload -l /var/tmp/pgload.log -w start
   ```

2. The API, as it runs in production, and the database, made by our own database job:

   ```sh
   dotnet build -c Release api/src/Tyrebiter.Api
   bash tests/load/fresh.sh
   ```

3. The API on it, in one window, and the rush in another:

   ```sh
   bash tests/load/api.sh
   bash tests/load/api.sh live     # and live prices, in another
   node --experimental-strip-types tests/load/rush.mjs look members snipe watching closing flood --save after
   node --experimental-strip-types tests/load/check.mjs
   ```

Other places: `LOAD_PGHOST`, `LOAD_PGPORT`, `LOAD_PGUSER`, `LOAD_PGDATABASE`, `LOAD_API`, `LOAD_LIVE`, `LOAD_SITE`.

## What each one does

| | |
| --- | --- |
| `rush.mjs` | the rush itself. `look`: people browsing; `members`: people logged in, watching and bidding; `snipe`: hundreds bidding on one listing in its last seconds; `watching`: hundreds of people with one auction open while others bid on it, and how long until each bid is on every one of their screens (`--watching`, `--every`, or `--rush 8` for that many of them bidding at once; with `LOAD_LIVE` at the stand-in edge, `tests/breaks/edge.mjs`, thousands of them); `closing`: thousands of auctions closing on the same second while people look round, and how long after it each is closed on every screen; `flood`: many more people than one server can take, then whether it recovers; `break`: its database gone, stuck and slow in the middle of it, with the API on a cable (`tests/breaks/README.md`); `each`: what one of each kind of page costs. Its first twelve seconds aren't counted, as a server that's just started costs several times as much (`--cold yes` counts them). `--seconds`, `--people`, `--bidders`, `--closings`, `--flood`, `--save name` |
| `check.mjs` | afterwards, every auction anybody bid on is held to the rules: the right person leads, nobody paid more than they said they would, each sale has one invoice, nobody's told twice, what searches read is what's for sale |
| `site.mjs` | the website's own server (`cd web && npx ng build`, then `API_ORIGIN=http://127.0.0.1:5080 PORT=4300 node web/dist/web/server/server.mjs`) |
| `pages.mjs` | every page's data, one at a time: which are slow, and which have grown too big. Run it after adding a page |
| `queries.mjs` | which statements cost the database most since `queries.mjs clear` |

Each measures the processor time the API and the database use for each answer. That's the number to compare: how many a
second depends on the machine (and here the crowd, the API and the database share one).

With `TEST_SCALE_PG` set to this database's address, the API's tests also hold the searches answered from memory to the
database's own, on every one of its 150,000 listings (`LiveIndexTests`).

## When to run it

Before launch, and after a change to how listings are read, searched, bid on or closed, or to how the database is asked: a page that gets a few thousandths
of a second dearer is a page the whole site can give fewer people.
