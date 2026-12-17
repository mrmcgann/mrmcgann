"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Compare up to four side by side (src/lib/compare.ts, both websites'). The picks live in this browser only (nothing is
// sent anywhere until the compare page is opened); a tray at the bottom of the screen shows how many are picked.
import { COMPARE_KEY as KEY, COMPARE_MAX, COMPARE_WORDS as W, cleanPicks, type ComparePick as Pick } from "@/lib/compare";
import { COMPARE_PAGE } from "@/lib/pageWords";

export { COMPARE_MAX };

function read(): Pick[] {
  try { return cleanPicks(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { return []; }
}
function write(list: Pick[]) {
  try { localStorage.setItem(KEY, JSON.stringify(cleanPicks(list))); } catch { /* private mode: it just won't be remembered */ }
  window.dispatchEvent(new Event("tb-compare"));
}
function usePicks() {
  const [list, setList] = useState<Pick[]>([]);
  useEffect(() => {
    const sync = () => setList(read());
    sync();
    window.addEventListener("tb-compare", sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener("tb-compare", sync); window.removeEventListener("storage", sync); };
  }, []);
  return list;
}

export function CompareToggle({ id, title, small }: { id: number; title: string; small?: boolean }) {
  const list = usePicks();
  const [msg, setMsg] = useState("");
  const on = list.some((p) => p.id === id);
  function flip() {
    setMsg("");
    if (on) return write(list.filter((p) => p.id !== id));
    if (list.length >= COMPARE_MAX) { setMsg(W.full); return; }
    write([...list, { id, title }]);
  }
  return (
    <span className={small ? "cmp cmp-sm" : "cmp"}>
      <label className="cmp-l"><input type="checkbox" checked={on} onChange={flip} aria-label={W.tickLabel(title)} data-testid={`compare-${id}`} />{W.tick}</label>
      {msg && <span className="errmsg" style={{ fontSize: 13 }} role="status">{msg}</span>}
    </span>
  );
}

export function CompareTray() {
  const list = usePicks();
  const path = usePathname() || "";
  if (!list.length || path.startsWith("/compare") || path.startsWith("/admin")) return null;
  return (
    <div className="cmp-tray" role="region" aria-label={W.trayLabel} data-testid="compare-tray">
      <span><b>{list.length}</b> {W.tray(list.length)}</span>
      <button className="linkbtn" style={{ color: "#FFFFFF", opacity: 0.8, fontSize: 14 }} onClick={() => write([])}>{W.clear}</button>
      {list.length >= 2 && <Link className="btn btn-blue" style={{ height: 40, fontSize: 15, padding: "0 18px" }} href={`/compare?ids=${list.map((p) => p.id).join(",")}`}>{W.open}</Link>}
    </div>
  );
}

/** On the compare page: remove one (and keep the browser's list in step). */
export function CompareRemove({ id, ids }: { id: number; ids: number[] }) {
  return (
    <Link className="linkbtn" style={{ fontSize: 14 }} href={ids.length > 1 ? `/compare?ids=${ids.filter((x) => x !== id).join(",")}` : "/auctions"}
      onClick={() => write(read().filter((p) => p.id !== id))}>{COMPARE_PAGE.remove}</Link>
  );
}
