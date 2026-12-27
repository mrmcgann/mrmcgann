// The two looks both apps have, light and dark: whichever the phone is set to (Display on Android, Display & Brightness on
// iPhone), changing with it. The reference site's apps follow the phone the same way. The website stays light.
//
// Light is the website's own design: bright white, near-black words and the "flavour" colours. Dark is the same design at
// night: the greys trade places, and the flavours stay exactly as they are, with dark words on them in both looks, because
// they're what makes it ours. So a bright box (a notice, "You pay the seller", a listing with no photo) looks the same day
// and night, and everything around it changes.
//
// scripts/export-native-art.mjs writes them into both apps (Android's ui/Looks.kt and its window colours, the iPhone's
// Generated/Looks.swift, launch screen and accent), so neither app keeps a colour of its own; tests/unit/applooks.test.mjs
// holds the light ones to the website's and every pair of words and what's behind them to WCAG's contrast.
// A colour is "#RRGGBB", or "#RRGGBBAA" for one that's laid over what's under it.

/** One look's colours. */
export interface Look {
  /** the page, and a box on it with an edge of its own */
  bg: string;
  /** what's raised above a grey box or floats over the page: a white box by day, a lighter grey one at night */
  card: string;
  /** a grey box, a text box, a chip that isn't chosen */
  panel: string;
  /** a deeper grey */
  panel2: string;
  /** a hairline, a box's edge */
  line: string;
  /** words */
  ink: string;
  /** words a step back */
  ink2: string;
  /** quiet words: labels, hints */
  muted: string;
  /** words on something filled with ink: a dark button, a chosen chip */
  onInk: string;
  /** a box with white words on it in both looks: the loan's sums, a label on a photo, a tray over the page */
  night: string;
  /** links, and what's drawn in blue */
  blue: string;
  /** a blue button (white words on it) */
  blueFill: string;
  /** a page's small line above its heading, where it's in colour (the legal pages, a member's) */
  grapeInk: string;
  /** the last minutes, and what needs doing now */
  urgent: string;
  /** the dot beside someone who's there now (live chat) */
  online: string;
  /** a problem: its box, its words, and a button that can't be undone (white words on it) */
  badBg: string;
  badInk: string;
  badFill: string;
  /** done: its box and its words */
  okBg: string;
  okInk: string;
  /** a flavour thinned out behind ordinary words: a note, a highlighted listing, a question, a watched heart, a chosen package */
  sunSoft: string;
  sunFaint: string;
  skySoft: string;
  berrySoft: string;
  blueSoft: string;
}

export const LOOKS: { light: Look; dark: Look } = {
  light: {
    bg: "#FFFFFF", card: "#FFFFFF", panel: "#F5F5F7", panel2: "#EDEDF0", line: "#E3E3E8",
    ink: "#1D1D1F", ink2: "#424245", muted: "#6E6E73", onInk: "#FFFFFF", night: "#1D1D1F",
    blue: "#2F5BFF", blueFill: "#2F5BFF", grapeInk: "#7A42E0", urgent: "#C2410C", online: "#16A34A",
    badBg: "#FFE3EA", badInk: "#B4123E", badFill: "#B4123E", okBg: "#DDF7EA", okInk: "#0B6B43",
    sunSoft: "#FFC93C40", sunFaint: "#FFC93C29", skySoft: "#33C4F240", berrySoft: "#FF4F792E", blueSoft: "#2F5BFF14",
  },
  dark: {
    bg: "#121214", card: "#2C2C31", panel: "#1D1D20", panel2: "#2A2A2E", line: "#38383E",
    ink: "#F5F5F7", ink2: "#D2D2D7", muted: "#A1A1A6", onInk: "#1D1D1F", night: "#2A2A2E",
    blue: "#8FA8FF", blueFill: "#2F5BFF", grapeInk: "#B79CFF", urgent: "#FF9466", online: "#4ADE80",
    badBg: "#3D1822", badInk: "#FF9DB2", badFill: "#C92E56", okBg: "#123325", okInk: "#7FE3B5",
    sunSoft: "#3D331B", sunFaint: "#2A2418", skySoft: "#18323C", berrySoft: "#3D1D26", blueSoft: "#1A2344",
  },
};

/** A sheet or a dialog at night: its greys a step lighter, so it stands off the page it's over. By day it's white, as the page is. */
export const RAISED: Partial<Look> = {
  bg: "#1D1D20", card: "#38383E", panel: "#2A2A2E", panel2: "#36363C", line: "#46464D", night: "#36363C",
};

/** The flavours, the same in both looks: a listing's backdrop, a tag, a notice. */
export const FLAVOURS = {
  tangerine: "#FF7A2F", sun: "#FFC93C", lime: "#B8E62E", sky: "#33C4F2", grape: "#7A42E0",
  berry: "#FF4F79", mint: "#3DDC97", lilac: "#A98BF5", coral: "#FF9E80", blueberry: "#3558F0",
} as const;

/** A link on one of the bright flavours, day and night: the website's darker blue, since the ordinary one is too pale on them. */
export const BRIGHT_LINK = "#1D3FCC";

/** The two flavours white words go on; dark words go on the rest. */
export const DEEP_FLAVOURS: readonly (keyof typeof FLAVOURS)[] = ["grape", "blueberry"];
