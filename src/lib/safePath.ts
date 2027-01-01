// Where to send someone after signing in or joining. Only a path on this site: never another website
// ("https://…", "//evil.example", "/\evil.example"), never a script ("javascript:…"). Shared with the app.
export function safePath(next: string | null | undefined, fallback = "/account"): string {
  const s = String(next ?? "").trim();
  if (!s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\\]/.test(s)) return fallback;
  try {
    const u = new URL(s, "https://tyrebiter.invalid");
    if (u.origin !== "https://tyrebiter.invalid") return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}

// An address written as one is, whatever was put in it. What's written that way already stays as it was ("%20" is a space, never a percent sign,
// a 2 and a 0); null for half a letter, which no address has.
export function asAddress(typed: string): string | null {
  try {
    return encodeURI(typed).replace(/%25/g, "%");
  } catch {
    return null;
  }
}

// A page of ours that's been kept where anything could have changed it since (the browser's own store: the searches it remembers): only ever
// one of ours, which starts with one slash, and null for anything else.
export function ourPage(kept: unknown): string | null {
  return typeof kept === "string" && /^\/(?!\/)/.test(kept) && !/[\u0000-\u001f\\]/.test(kept) ? asAddress(kept) : null;
}
