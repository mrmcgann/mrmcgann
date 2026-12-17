// Compare up to four listings side by side, both websites'. The picks live in this browser only (localStorage, nothing is
// sent anywhere until the compare page opens), and a tray at the bottom of the screen shows how many are picked. Kept
// small, with no imports: every listing card carries the "Compare" tick. The compare page's rows are compareRows.ts.

export const COMPARE_KEY = "tb-compare";
export const COMPARE_MAX = 4;
export interface ComparePick { id: number; title: string }

/** What's in the browser's list, cleaned: whole listing numbers, each once, at most four. */
export function cleanPicks(v: unknown): ComparePick[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<number>();
  const out: ComparePick[] = [];
  for (const p of v) {
    const id = (p as { id?: unknown })?.id;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title: String((p as { title?: unknown }).title ?? "") });
    if (out.length === COMPARE_MAX) break;
  }
  return out;
}

/** The compare page's listings, from its address (?ids=1,2,3): whole numbers, each once, at most four. */
export function compareIds(raw: string | null | undefined): number[] {
  const ids = String(raw ?? "").split(",").map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].slice(0, COMPARE_MAX);
}

export const compareHref = (ids: number[]) => `/compare?ids=${ids.join(",")}`;

export const COMPARE_WORDS = {
  tick: "Compare",
  tickLabel: (title: string) => `Compare ${title}`,
  full: `Compare up to ${COMPARE_MAX}. Remove one first.`,
  trayLabel: "Listings to compare",
  tray: (n: number) => `to compare${n === 1 ? ": pick one more" : ""}`,
  clear: "Clear",
  open: "Compare",
};
