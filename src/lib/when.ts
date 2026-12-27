// When something happened, on the reader's own clock, said the same way everywhere: a chat's messages (chatWhen() in
// chatWords.ts), a listing's bid history (bidWhen() in buyWords.ts). No imports; the apps' copies are held to it by app.json.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The date and time of a time on a clock, as numbers. */
function onClock(t: Date, zone: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(t).reduce<Record<string, string>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: x.value }), {});
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: p.minute, sec: p.second };
}

/** "3:04 pm" today ("3:04:17 pm" with `seconds`), "Yesterday, 3:04 pm", "22 Dec, 3:04 pm" this year, "22 Dec 2025, 3:04 pm"
 *  before. */
export function whenOn(iso: string | null | undefined, zone: string, now: number = Date.now(), seconds = false): string {
  const t = new Date(iso ?? "");
  if (!iso || Number.isNaN(t.getTime())) return "";
  const a = onClock(t, zone), n = onClock(new Date(now), zone);
  const day = (x: { y: number; m: number; d: number }) => Date.UTC(x.y, x.m - 1, x.d) / 86_400_000;
  const back = day(n) - day(a);
  const time = `${a.h % 12 || 12}:${a.min}${seconds && back === 0 ? `:${a.sec}` : ""} ${a.h < 12 ? "am" : "pm"}`;
  if (back === 0) return time;
  if (back === 1) return `Yesterday, ${time}`;
  return a.y === n.y ? `${a.d} ${MONTHS[a.m - 1]}, ${time}` : `${a.d} ${MONTHS[a.m - 1]} ${a.y}, ${time}`;
}
