# Everybody can use it

A robot opens every page of the website in a real browser and goes through each the way somebody would who can't see it, can't use a mouse, needs it big, or can't
have it moving. Then it does what a member comes here for with a keyboard alone. It runs on every change (`.github/workflows/access.yml`), in parts, and anything it finds
fails the change.

The whole of Tyrebiter is put up on this machine first, as `tests/attacks` does it, with people in it and something on every page (`everything.mjs`, and the API's
saved answers for what's hard to set up: `saved.mjs`). `tests/unit/access.test.mjs` fails when a page is added that the robot doesn't go to.

```
node --experimental-strip-types --no-warnings tests/access/robot.mjs                    every page (about twenty minutes here)
node --experimental-strip-types --no-warnings tests/access/robot.mjs listing home       only these (dealer* for all of a kind)
  … --part=2/4     the second quarter of them, as GitHub does it
  … --journeys     what people come here to do, with a keyboard alone (add a few words of one's name for only that one)
  … --read         what a screen reader says on each page, kept in web/dist/access/<page>.txt
  … --pictures     and how each looks, wide, on a phone and 320 across
  … --maybe        and what the checks couldn't decide, for a person to look at
  … --stay         stays up, and goes round again for each line it's given, on the website as it's been built since
```

It needs Postgres and the website built (`cd web && npx ng build`), and the rehearsals' database (`tests/updates/db.sh`). It uses the same ports as `tests/attacks`: never at once.

## What it looks for

- **The rules** (`axe-core`): WCAG 2.2's A and AA, and what's simply good practice, on a computer and on a phone.
- **A keyboard alone** (`walk()`): Tab from the top of the page to its end. Wrong: a place nobody can see they are, something hidden or behind something else, somewhere it can't
  get out of, and something that can be pressed with a mouse and never reached (`onlyClicked()`).
- **What things are called** (`names()`): a name that leaves out the words on the button, so that saying them to the phone doesn't press it.
- **What's heard** (`heard()`): nothing twice (a hint that's part of what a box is called and said after it too), and no list of nothing.
- **Narrow** (`narrow()`): 320 across, which is a computer's screen at four times its size. Nothing's wider than the page.
- **Spread** (`spread()`): more room between lines, words and letters than we give, as some people need. Nothing's cut off.
- **Still** (`moving()`): nothing moves for somebody who's asked their device for that.
- **The outline** (`outline()`): one main heading, and headings in order.

## With a keyboard alone

`journeys.mjs` does what people come for (finding something and bidding, listing something, topping up, emailing a seller, logging in) through `hands.mjs`: somebody who gets to things
with Tab, and knows them only by what they're called. They hear what's said as it changes, and the keyboard is never left on nothing. If there's no way to do one of them,
it fails where they got stuck, with what they went past.

## What it can't do

A robot finds about half of what's wrong. It can't tell whether a name makes sense, whether the order is the one anybody would want, or whether something is said twice. So after a page
changes a good deal, read what a screen reader says on it (`--read`) and look at its pictures; and before the launch, people who use these every day try all of it, on their
own devices, paid for their time (the plan, "Before launch").

The apps have their own: Android's screens are checked on every change (`AccessTest`), and the iPhone's with its pictures (`ios/Pictures`), since those need a Mac.
