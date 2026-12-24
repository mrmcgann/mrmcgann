// Search by photo's words and limits (register section 82; src/lib/photoSearch.ts has its prompt and rules), apart from
// the rules so the panel and the results page load only these; the camera's own name is photoButton.ts (every page's
// header carries it). The website, the API (shared.json "photo") and both apps (words.photo) read the same words. Pure.
import { PHOTO_BUTTON } from "./photoButton.ts";

/**
 * How big a photo is and how often: the longest side a photo is redrawn to before it's sent (Claude's own advice for a
 * quick answer, 1,568 pixels), the most Claude is sent (5 MB a photo is Anthropic's limit), the most a request can
 * carry, the searches a network makes in an hour and a day, and the whole site's in a day (each is a call to Claude
 * we pay for), how long a search waits for Claude, and how many words of a search are kept.
 */
export const PHOTO_LIMITS = {
  side: 1568, bytes: 5_000_000, upload: 8_000_000, hour: 20, day: 60, site: 3000, seconds: 25, words: 6, chars: 60,
} as const;

/** What the button, the panel and the results page say. */
export const PHOTO_SEARCH = {
  button: PHOTO_BUTTON,
  title: "Search with a photo.",
  lede: "Take a photo of what you’re after, or choose one, and we’ll find listings like it.",
  take: "Take a photo",
  choose: "Choose a photo",
  tips: "Get the whole thing in, in good light. Just the vehicle, boat or part: nobody needs to be in it.",
  privacy: "Your photo goes to Anthropic’s Claude to work out what’s in it, and we don’t keep it.",
  privacyLink: "How we use it",
  looking: "Looking at your photo…",
  another: "Try another photo",
  close: "Close",
  from: "From your photo:",
  notQuite: "Not quite right? Change it with Refine, or try another photo.",
  widened: "Nothing’s listed that matches all of that right now, so we’ve searched for {now} instead.",
};

/** Why a photo search didn't work (the API's answers, and the website's and apps' own before it's sent). */
export const PHOTO_SAID = {
  noPhoto: "Choose a photo.",
  notImage: "That photo can’t be read. Use a JPEG, PNG or WebP photo.",
  tooBig: "That photo is too big. Use a smaller one.",
  notFound: "We couldn’t tell what’s in that photo. Try one closer up, in good light, with the whole thing in view.",
  hour: "You’ve searched with a lot of photos. Try again in an hour, or search by typing.",
  day: "You’ve searched with a lot of photos today. Try again tomorrow, or search by typing.",
  busy: "Searching with a photo is busy right now. Try again later, or search by typing.",
  off: "Searching with a photo isn’t available right now. Search by typing instead.",
  failed: "We couldn’t look at your photo just now. Try again, or search by typing.",
};

/** The line when the search had to be wider to find anything ("…we’ve searched for Toyota, Ute instead."). */
export const photoWidenedLine = (parts: readonly string[]): string => PHOTO_SEARCH.widened.replace("{now}", parts.join(", "));
