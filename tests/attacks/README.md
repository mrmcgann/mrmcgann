# Attacks, rehearsed

Somebody will try. These do it first: the whole of Tyrebiter put up on this machine as it'll be when it's live (built for it, with its real
cookies, our own sign-in, its pages and the edge's own rules, behind https), a few members with something worth stealing, and then each way that
sites like ours have been broken into, done to it on purpose. What got through? How soon did somebody of ours know? (CLAUDE.md, "Security".)

**It can only ever be pointed at this machine.** Every address in it is one of its own, and there's no setting for another. The companies we lean on
are played by this machine too (`world.mjs`): an email that's sent is read here, a code to a mobile goes nowhere, and anybody else our servers try to
reach is turned away and written down.

## Doing it

```sh
(cd api && dotnet build src/Tyrebiter.Api) && (cd web && npx ng build)
bash tests/updates/db.sh                             # the rehearsals' small database, once, and again whenever a migration changes
node --experimental-strip-types --no-warnings tests/attacks/rehearse.mjs --loud           # all of them
node --experimental-strip-types --no-warnings tests/attacks/rehearse.mjs cookies inside   # only these
```

It wants Postgres 16 (`PGHOST`, `PGUSER`), `openssl`, `pg_dump` and Chrome (`CHROME`, or wherever it usually is). `--loud` says everything as it's tried;
`--keep` leaves it up to look at (https://localhost:8543, which only the browsers it opens believe). What each came to is left in `ATTACKS_WORK`
(`web/dist/attacks`), with what every server said. GitHub does all of them whenever something that decides them has changed
(`.github/workflows/rehearse-attacks.yml`), and no new version goes up until they've held.

To try one more: write it in `scenes/`, name it in `scenes.mjs`, and say what came of it with `score.tried()` (something nobody should manage: how many
times, and how many got through), `score.holds()` (something that has to be so), `score.knew()` (how soon we heard) and `score.still()` (what they'd get
all the same, said plainly). An alarm it's meant to set off goes in its `rings`: one that rings and isn't there fails it, since an alarm that wakes
somebody over nothing is soon an alarm that nobody gets up for.

## What's what

| | |
| --- | --- |
| `stage.mjs` | All of Tyrebiter as it'll be when it's live, and members made the way anybody joins |
| `world.mjs` | The companies we lean on, played here |
| `people.mjs` | Somebody at the door: a browser's cookies or an app's tokens, an address of their own, a passkey in software |
| `browser.mjs` | A real Chrome, for what only a browser can say |
| `scenes/` | What's done: `accounts` (`passwords`, `cookies`, `inbox`), `private` (`others`, `copy`), `pages` (`typed`, `pages`), `inside` (`inside`, `traps`, `doors`), `cunning` (`atonce`, `cheats`, `forged`), `edges` (`software`, `flood`, `edges`) |


## What they've shown (2 January 2027)

One machine with two processors: a whole Tyrebiter on it, a town of 1,200 members already there, and the sixteen scenes one after another in six
minutes. Nothing gets through now. What did the first time, and was closed, is below.

| | What's tried | What came of it |
| --- | --- | --- |
| `passwords` | Finding out who has an account, from what we say and how long it takes; then 2,000 stolen passwords from 300 places, five of them right; then the same by something that does the sums | Nothing said who has one: never more than 6 milliseconds between somebody who has and somebody who hasn't, while emails took nearly a second. None of the passwords opened anything. Once 60 had been wrong every new device had a sum to do first (half a second of a computer each: a million would be six days of it). A right one still wants the code from its member's email, and they're told. Members on their own computers never noticed. Our team heard in 5 seconds |
| `cookies` | Everything a browser keeps, copied, the minute after its owner logged in: Chrome's, then one that can't tie a log-in to a computer, then shown from overseas | Chrome's carries on nowhere else. None of the nine things that matter could be changed with either. The second ends as soon as it's used in two places, or from another country, and its member's told. What could be read for up to a quarter of an hour still can be |
| `inbox` | Somebody who reads a member's email, so every code we send is theirs | They're in, as if they were her: an email address is what an account is. Her money waits three days, she's logged out and told why, and one call to us shuts them out |
| `others` | Every address there is, as nobody and as another member with her numbers in hand: 1,998 tries at reading and 501 at pressing | Nothing of hers |
| `typed` | Script in everything there is to type into, looked at in a real browser by everybody who'd see it, in our emails and in the spreadsheets | It never ran |
| `pages` | Something that copies what's typed put into a page on its way, three ways; one of our own files changed; and the edge itself in somebody else's hands | The browser ran none of it, and told us within seconds. With the edge itself, our robot saw they weren't ours the next time it went round (every five minutes), and said what had been put in them |
| `copy` | The whole database, walked off with | Nothing in it opens anything, and its passwords can't even be guessed at. Who our members are is in it, in words |
| `inside` | Somebody of ours talked out of a password and a code; their browser copied while they're at work; somebody in support reading through members; somebody in finance paying a friend; anybody making themselves an owner | The staff pages never opened. A hundred members, and no more. $300 of the $7,050 asked for. Nobody can read what a bidder would pay |
| `traps` | A key from our database, a member who isn't real, a secret read by hand | Each was heard of in under a second |
| `atonce` | The same thing pressed by up to 400 hands in the same instant: cash-outs, promotions, the last one there is, an offer, our fee, a code | Once each, and our books come out |
| `cheats` | 20 things only we can say, sent with a form; 32 numbers that aren't, in everything that takes one; somebody buying from himself | Not read, refused, and nobody's any richer |
| `forged` | 21 passes made up at home, some signed with our own key as if it had been read; a link out of an email with somebody else in it; somebody calling himself "Tyrebiter Security", in letters that only look like ours too, wherever we'd send it on for him | None opened anything, and he goes by his own name |
| `software` | A dealer software's key, stolen | Good for what it was given and nothing else, until it's switched off: then at once |
| `flood` | One machine asking for everything as fast as it can; emails and texts to somebody by the hundred | 300 searches and 240 pages in a minute, and 33,000 turned away. Everybody else was served as they were (19 in 20 inside 80 ms). A handful of emails |
| `edges` | Other sites pressing for her, our pages in a frame, 80 ways to spoil a page for the next person, odd requests, files that aren't what they say, addresses inside | None of them |
| `doors` | Every door shut with one press, and the whole site at the edge | Each in under a second, for everybody |

What got through the first time, or nobody would have heard about:

- a browser's cookies, copied in the quarter of an hour after its owner logged in, could change what matters (they'd only just shown it was them), and a
  staff member's opened the staff pages on another computer. Showing it now counts on that page and no other, and the staff pages on that network;
- a log-in that had been used in two places was ended, but its member wasn't told why;
- a script trying passwords that wouldn't do the sum was turned away, but it was never counted as trying, so our team wasn't told;
- our own rule against words turning into script stopped our own page, when it was gone to from another one;
- one machine could ask for 20,000 searches a minute and be given them all;
- a page at our name that came without https could press things for somebody;
- a photo 60,000 across, a few hundred bytes as a file, was taken as a listing's: it would have stopped whatever opened it;
- a member could call himself "Tyrebiter Security", or "Your account is locked", and whoever he wrote to had it from our own address. An approved store
  could change its name to anything the day after;
- nobody was told who has an account, but how long a forgotten password took said so: somebody who has one was written to before they were answered. So did
  asking to move an account to somebody else's address. Every answer about an address takes half a second now, whoever it's about, and the emails go after it;
- and the other way about: our robot took a word of our own, on an ad space in the search results, for somebody's script, and would have got whoever's on
  call out of bed for it. None of this had noticed: the attack on our pages was pleased to hear an alarm, whatever it was about. It was found by looking
  at the page it was on. Each of them fails now if anything rings that it didn't set off, and the robot looks at every page that matters each time
  it goes round, not at one;
- an email address with a hundred thousand dots in it kept a server busy for a second each time somebody sent it, logged in or not, and a shop
  connected to us could have kept one busy for hours with the words of one product. Everything that reads words now reads them once through
  (`PatternTests`), and a hundred thousand characters in any place there is hold nobody up (`DoorsTests`, which caught our own new check on names doing the same).

Not tried here, because there's nothing here to try it on: Fastly's firewall and its protection from floods, Google's own locks and alarms, and our apps on a real
phone (`infra/README.md`, step 32). And it's all been thought of by whoever built it: a firm that does nothing else tries it before the launch.
