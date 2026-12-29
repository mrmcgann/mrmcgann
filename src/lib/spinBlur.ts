// The background blur for 360° spins (migration 144; register section 93): the reference site's 360° spins add-on that
// "automatically applies a blur to the background of all your exterior 360° Spins" (its guide), to keep all eyes on what's
// for sale. Ours is drawn by our own servers, so it's the same from the website and both apps, and a phone never sends its
// pictures twice (build 17; register section 121): small copies of some of the spin's pictures go to Google Cloud Vision's
// object localization, which says where things are in each (boxes, nothing kept); the API picks the box round what's listed,
// works it out for every picture between them, and blurs everything outside it, with room round it and the ground under it
// (api/src/Tyrebiter.Api/Services/SpinBlurer.cs). The blurred pictures are kept beside the spin's own, so the blur can be
// taken off. Its limits and words go to the API through shared.json "spinBlur" (Words/SpinBlur.cs). Pure.

export const BLUR_LIMITS = {
  /** the pictures sent to find it: at most 24 of the spin's, evenly round it, each at most 640 pixels on its longer side */
  pictures: 24, side: 640,
  /** what's found: things Google is 40% or more sure of; found in at least half the pictures sent, or it isn't blurred */
  score: 0.4, found: 0.5,
  /** kept sharp round what's found: this share of the picture's width either side and of its height above, and the ground
   *  below */
  around: { side: 0.03, top: 0.04, ground: 0.08 },
  /** as shares of the picture's width: how far the blur spreads, how soft the edge of the sharp part is, and how round its
   *  corners are */
  blur: 0.0125, soft: 0.03, corner: 0.05,
  /** how many each member can blur (an hour, a day) and the whole site a day: each costs us Google's price for the
   *  pictures sent */
  hour: 20, day: 60, site: 600,
} as const;

/** What the API says (its own checks; the database says the rest in its words, as for a spin). */
export const BLUR_WORDS = {
  signIn: "Log in to blur your business's spins.",
  notReady: "The background blur isn't available at the moment.",
  noSpin: "This listing has no spin yet. Make one first.",
  notFound: "We couldn't find what's listed in enough of the pictures to blur round it. It works best with it in the middle of each, with room round it.",
  hour: "Too many blurs in an hour. Try again soon.",
  day: "Too many blurs today. Try again tomorrow.",
  busy: "The background blur is busy. Try again soon.",
  failed: "We couldn't blur the background just now. Try again soon.",
  noSetting: "Say whether new spins are blurred.",
} as const;

/** The words for the blur on the dealer dashboard's page and in both apps: the business's setting, a spin's, and making one. */
export const BLUR_PAGE = {
  setting: "Blur the background of new spins",
  settingHint: "Keeps all eyes on what you're selling: the background round it is blurred, the ground under it isn't. You can take the blur off any spin.",
  settingTeam: "Your business's owner or a manager can change this.",
  settingOn: "New spins are blurred.",
  settingOff: "New spins aren't blurred.",
  blurred: "Background blurred",
  blur: "Blur the background",
  off: "Take the blur off",
  offDone: "The blur's off: its own pictures show again.",
  tick: "Blur the background",
  how: "Small copies of some of its pictures go to Google Cloud Vision, which finds where it is in each (nothing's kept). We blur the rest, and keep its own pictures so you can take the blur off.",
  blurring: "Blurring the background. It takes about 10 seconds…",
  plain: "Show it without the blur",
  saved: "The background's blurred.",
  notBlurred: (why: string) => `The spin's saved, but its background isn't blurred. ${why}`,
} as const;
