// The companies Tyrebiter asks things of (build 24, migration 176): who each one is, what stops while it isn't answering,
// and what members are told. The API stops asking one that isn't answering and tries it again every little while
// (Services/Outside.cs); after five minutes the status page says so by itself in the words here, and says when it's over.
// What anyone's told is never that they did something wrong, always says what still works, and never says more than we know.
// Pure: tests/unit/breaks.test.mjs holds the list to the API's, and the words to the status page's limits.

export interface OutsideCompany {
  key: string;
  /** who they are, and what stops without them (for our team, after "What stops:") */
  name: string;
  stops: string;
  /** what members would notice: the status page's post (its title, the parts of the site, what's happening, and that it's
   *  over), and what a page or an app says when somebody tries it */
  members?: { title: string; parts: string[]; body: string; over: string; line: string };
}

export const OUTSIDE: OutsideCompany[] = [
  {
    key: "stripe", name: "Stripe", stops: "card payments, refunds to cards and direct debits",
    members: {
      title: "Card payments aren't working", parts: ["payments"],
      body: "Stripe, who takes our card payments, isn't answering, so nobody can pay by card for now. PayID, bank transfer and the money on your Tyrebiter balance all still work.",
      over: "Card payments are working again.",
      line: "Card payments aren't working just now: Stripe, who takes them for us, isn't answering. PayID, bank transfer and your Tyrebiter balance still work.",
    },
  },
  {
    key: "verify", name: "Twilio Verify", stops: "codes sent to mobiles, for joining and logging in",
    members: {
      title: "Codes aren't being sent to mobiles", parts: ["login"],
      body: "Twilio, who sends our codes to mobiles, isn't answering, so nobody can finish joining or log in with a text code for now. If you're logged in already, nothing changes.",
      over: "Codes are being sent to mobiles again.",
      line: "We can't send or check codes just now: Twilio, who does it for us, isn't answering. There's nothing wrong with your number. Try again in a few minutes.",
    },
  },
  {
    key: "resend", name: "Resend", stops: "emails (they wait, and go once it's back)",
    members: {
      title: "Emails are arriving late", parts: ["messages"],
      body: "The company that sends our emails isn't answering, so they're waiting. They'll all go as soon as it's back. Everything's on your Notifications page in the meantime.",
      over: "Emails are going out again, with the ones that were waiting.",
      line: "We can't send emails just now: the company that sends them for us isn't answering. Try again in a few minutes.",
    },
  },
  {
    key: "photos", name: "Google Cloud Storage", stops: "adding photos, and photos that aren't at the edge already",
    members: {
      title: "Photos can't be added", parts: ["selling"],
      body: "The company that keeps our photos isn't answering, so photos can't be added for now and some may not show. Everything else still works.",
      over: "Photos can be added again.",
      line: "Photos aren't going through just now: the company that keeps them for us isn't answering. Try again in a few minutes.",
    },
  },
  {
    key: "login", name: "Supabase Auth", stops: "joining, logging in and new passwords",
    members: {
      title: "Logging in isn't working", parts: ["login"],
      body: "The company that looks after logging in for us isn't answering, so nobody can join or log in for now. If you're logged in already, you still are, and everything works.",
      over: "Logging in is working again.",
      line: "Logging in isn't working just now: the company that looks after it for us isn't answering. There's nothing wrong with your password. Try again in a few minutes.",
    },
  },
  {
    key: "apple-push", name: "Apple's push service", stops: "alerts on iPhones and iPads (they wait, and go once it's back)",
    members: {
      title: "Alerts on iPhones are arriving late", parts: ["messages"],
      body: "Apple, who delivers alerts to iPhones and iPads, isn't answering, so they're waiting. They'll go as soon as it's back. Everything's on your Notifications page in the meantime.",
      over: "Alerts are going to iPhones again.",
      line: "Alerts on iPhones are running late just now: Apple, who delivers them, isn't answering.",
    },
  },
  {
    key: "google-push", name: "Google's push service", stops: "alerts on Android (they wait, and go once it's back)",
    members: {
      title: "Alerts on Android are arriving late", parts: ["messages"],
      body: "Google, who delivers alerts to Android, isn't answering, so they're waiting. They'll go as soon as it's back. Everything's on your Notifications page in the meantime.",
      over: "Alerts are going to Android again.",
      line: "Alerts on Android are running late just now: Google, who delivers them, isn't answering.",
    },
  },
  {
    key: "courier", name: "The courier company", stops: "courier prices, bookings and tracking",
    members: {
      title: "Couriers can't be booked", parts: ["selling"],
      body: "Our courier company isn't answering, so there are no prices and nothing can be booked for now. A courier that's booked already is still coming.",
      over: "Couriers can be booked again.",
      line: "Courier prices and bookings aren't working just now: the courier company isn't answering. Try again in a few minutes.",
    },
  },
  { key: "twilio", name: "Twilio", stops: "texts to whoever's on call (they're emailed too)" },
  { key: "search", name: "The search engine", stops: "nothing members would notice: the servers and the database answer searches" },
  { key: "claude", name: "Claude", stops: "Ask Claude, the automatic checks (they wait), photo searches and written descriptions" },
  { key: "vision", name: "Google Cloud Vision", stops: "blurring a spin's background" },
  { key: "youtube", name: "YouTube", stops: "checking a listing's video can play (it's kept without)" },
  { key: "pwned", name: "Have I Been Pwned", stops: "checking a new password against ones that have leaked (it's taken without)" },
  { key: "github", name: "GitHub", stops: "Claude Code's fixes" },
  { key: "osv", name: "OSV", stops: "the morning look at what's known against anything we're built from" },
];

export const OUTSIDE_TROUBLE = {
  /** somebody's just tried to pay by card, and we know it never got there */
  notCharged: "Card payments aren't working just now: Stripe, who takes them for us, isn't answering. Your card hasn't been charged. PayID, bank transfer and your Tyrebiter balance still work.",
  /** beside a card's line, where the balance would do instead */
  topUp: "Top up by PayID or bank transfer ›",
  /** a card payment nobody knows the end of yet */
  checking: "Stripe, who takes our card payments, didn't answer, so we don't know yet whether your card was charged. We're checking with them and will let you know within a few minutes. Don't pay again: if it went through, it counts.",
  /** and pressed again before we know */
  stillChecking: "We're still checking with Stripe whether your last payment went through. We'll let you know within a few minutes, so there's no need to pay again.",
  /** back from Stripe's page, and it isn't answering us */
  waiting: "Stripe isn't answering us just now. If you've paid, it's safe: it's added as soon as they do. There's no need to pay again.",
  /** a business's ID check, which Stripe does too */
  identity: "We can't check your ID just now: Stripe, who does it for us, isn't answering. Try again in a few minutes.",
} as const;

/** What the status page posts say, by company: what outside_tell() takes. */
export const outsidePosts = () => Object.fromEntries(OUTSIDE.filter((c) => c.members).map((c) => {
  const { title, parts, body, over } = c.members!;
  return [c.key, { title, parts, body, over }];
}));
