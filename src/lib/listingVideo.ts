// A listing's video, the reference site's way (migration 124; register section 72). The reference site takes a YouTube video's link, never
// the video itself (it can't be uploaded there): any seller on a car listing (in the listing's Photos & video), and for
// everything else only its top sellers and stores, so here a car part or car
// stereo's video is a business's with a store. One a listing, and it counts as one of its photos and videos (the seller
// terms' "up to 10 photos and videos"). It plays on the listing from YouTube, in its privacy-enhanced player, only once
// a buyer presses Play; the apps open it in YouTube. Pure: the website, the API (shared.json "video", the patterns run
// with JavaScript's meaning) and both apps (shared.json words.video). tests/unit/video.test.mjs; app.json's and the
// API's youtubeId cases.

/** The patterns, as their sources (the API reads them through shared.json with JavaScript's meaning). */
export const VIDEO_RX = {
  /** a YouTube video's own id: 11 letters, numbers, "-" and "_" */
  id: "^[A-Za-z0-9_-]{11}$",
  /** the reference site's bulk listing tool writes a video's key code as "v=6rPHrjJ1Hyo" */
  key: "^v=([A-Za-z0-9_-]{11})$",
  /** a link with the video in its path: /embed/, /shorts/, /live/, /v/ or /e/ and the id */
  path: "^/(?:embed|shorts|live|v|e)/([A-Za-z0-9_-]{11})/?$",
  /** youtu.be's: the id is the path */
  short: "^/([A-Za-z0-9_-]{11})/?$",
} as const;

/** YouTube's own hosts, where /watch?v= or the id's path is read; youtu.be's, where the path is the id. */
export const VIDEO_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"] as const;
export const VIDEO_SHORT_HOSTS = ["youtu.be"] as const;

/** Where a video plays from on the website: YouTube's privacy-enhanced player, the only thing a page frames (the
 *  content security policy's frame-src, src/lib/webSecurity.ts). */
export const VIDEO_ORIGIN = "https://www.youtube-nocookie.com";

const ID = new RegExp(VIDEO_RX.id);
const KEY = new RegExp(VIDEO_RX.key);
const PATH = new RegExp(VIDEO_RX.path);
const SHORT = new RegExp(VIDEO_RX.short);

/**
 * The YouTube video a seller pasted: its link from YouTube's Share button (youtu.be/…), the page's own address
 * (youtube.com/watch?v=…, with or without https:// and www.), a Short, a live stream or the player's address, or the id
 * itself (the reference site's key code, with or without "v="). Null for anything else: only the id is ever kept, and every link
 * to it is written from that.
 */
export function youtubeId(text: unknown): string | null {
  const t = String(text ?? "").trim();
  if (!t || t.length > 300) return null;
  if (ID.test(t)) return t;
  const key = KEY.exec(t);
  if (key) return key[1];
  const lower = t.toLowerCase();
  let u: URL;
  try {
    u = new URL(lower.startsWith("https://") || lower.startsWith("http://") ? t : "https://" + t);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if ((VIDEO_SHORT_HOSTS as readonly string[]).includes(u.hostname)) return SHORT.exec(u.pathname)?.[1] ?? null;
  if (!(VIDEO_HOSTS as readonly string[]).includes(u.hostname)) return null;
  if (u.pathname === "/watch") {
    const v = u.searchParams.get("v") ?? "";
    return ID.test(v) ? v : null;
  }
  return PATH.exec(u.pathname)?.[1] ?? null;
}

/** The video's page on YouTube (where the apps open it, and "Watch on YouTube"). */
export const youtubeWatch = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** The player a listing page loads once a buyer presses Play: privacy-enhanced (no cookies until it plays), starting
 *  straight away (they've just asked it to), and only the same channel's videos at the end. */
export const youtubeEmbed = (id: string) => `${VIDEO_ORIGIN}/embed/${id}?autoplay=1&rel=0&playsinline=1`;

/** Who can add one (the reference site's rule): any seller of a vehicle; a car part or car stereo only a business with a store on
 *  show. The database's lot_youtube_rules() says the same. */
export const videoOpen = (parts: boolean, store: boolean) => !parts || store;

export const VIDEO_WORDS = {
  // List an item's photos, and changing a listing's
  title: "Video",
  lede: "A YouTube video of it, shown with your photos. One a listing, and it counts as one of them.",
  field: "Link to the YouTube video",
  placeholder: "https://youtu.be/…",
  hint: "Upload it to YouTube first, as Public or Unlisted (with Allow embedding on). Then press Share, Copy, and paste the link here.",
  rules: "Show the item itself and any faults, as your photos do: no phone numbers, emails, website addresses or other advertising, and only your own video, or one you're allowed to use.",
  add: "Add video",
  adding: "Checking it…",
  remove: "Remove video",
  removing: "Removing…",
  added: "Your video's on the listing. It plays from YouTube.",
  removed: "The video's off the listing.",
  open: "Watch it on YouTube",
  noRoom: (max: number) => `A listing can have ${max} photos and videos in all: remove a photo to add a video.`,
  parts: "A video can go on a car part or car stereo listing from a business with a store.",
  notYouTube: "That isn't a YouTube link. In YouTube, press Share, then Copy, and paste it here.",
  cantPlay: "We can't play that video: it's private or deleted, or it doesn't allow playing on other sites. In YouTube Studio, make it Public or Unlisted, with Allow embedding on.",
  // the listing
  tag: "Video",
  play: "Play video",
  playLabel: (title: string) => `Play the video of the ${title}`,
  from: "It plays from YouTube. Nothing loads from YouTube until you press Play; then YouTube gets your IP address and may set cookies.",
  watch: "Watch on YouTube",
  app: "Opens in YouTube.",
} as const;
