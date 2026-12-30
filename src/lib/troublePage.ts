// The page somebody gets when there's nothing else to give them (build 24): the website's own server couldn't get an answer
// about what they asked for, and the edge has no copy of it. It opens what they wanted by itself as soon as it can. One page,
// on its own (nothing in it is fetched: what's fetched might not come either), sent by the website's server
// (web/src/server.ts) and by the edge when it can't reach that (infra/trouble.html, written by scripts/export-trouble-page.mjs).
// Pure: tests/unit/steady.test.mjs.

export const TROUBLE_PAGE = {
  title: "Tyrebiter isn't answering just now",
  lede: "We can't show you this page just now. It opens by itself as soon as we can, so there's no need to keep trying.",
  bidding: "Bidding on something? An auction that was due to close while nobody could bid gets more time.",
  again: "Try now",
  status: "See what's happening",
} as const;

const RING = ["#FF7A2F", "#FFC93C", "#B8E62E", "#33C4F2", "#7A42E0", "#FF4F79"];

/** Asks for this same page again now and then, later each time, and opens it once there's an answer. */
export const TROUBLE_SCRIPT = `(function () {
  var n = 0;
  function later() {
    n += 1;
    setTimeout(look, Math.min(5 + 5 * n, 30) * 1000 * (0.75 + Math.random() / 2));
  }
  function look() {
    fetch(location.href, { cache: 'no-store', headers: { Accept: 'text/html' } }).then(function (r) { if (r.status < 500) location.reload(); else later(); }, later);
  }
  later();
})();`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page. `status`: where to see what's happening (the page kept apart from the site), or none. `scriptHash`: the script's SHA-256, for the page's own rules. */
export function troublePage(o: { status: string | null; scriptHash: string }): string {
  const ring = RING.map((c, i) => `<circle cx="13" cy="13" r="10" fill="none" stroke="${c}" stroke-width="5" stroke-dasharray="9.47 53.36" stroke-dashoffset="${(-10.47 * i).toFixed(2)}"/>`).join("");
  const w = TROUBLE_PAGE;
  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${o.scriptHash}'; connect-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex">
<title>${esc(w.title)}</title>
<noscript><meta http-equiv="refresh" content="30"></noscript>
<style>
:root { color-scheme: light }
* { box-sizing: border-box }
body { margin: 0; background: #FFFFFF; color: #1D1D1F; font: 17px/1.55 'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif }
header { padding: 18px 20px; border-bottom: 1px solid #E3E3E8 }
.logo { display: inline-flex; align-items: center; gap: 9px; color: inherit; text-decoration: none; font-weight: 800; font-size: 20px; letter-spacing: -.02em }
main { max-width: 620px; margin: 0 auto; padding: 56px 20px 72px }
h1 { font-size: clamp(30px, 6vw, 44px); line-height: 1.1; letter-spacing: -.03em; margin: 0 0 18px; text-wrap: balance }
p { margin: 0 0 16px }
.bid { background: #FFC93C; border-radius: 20px; padding: 16px 20px; margin: 26px 0 }
.go { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 22px; margin-top: 28px }
.btn { background: #1D1D1F; color: #FFFFFF; border-radius: 999px; padding: 13px 26px; font-weight: 700; text-decoration: none }
.see { color: #2F5BFF; font-weight: 600 }
a:focus-visible { outline: 3px solid #2F5BFF; outline-offset: 3px }
</style>
</head>
<body>
<header><a class="logo" href="/" aria-label="Tyrebiter home"><svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">${ring}</svg>tyrebiter</a></header>
<main>
<h1>${esc(w.title)}</h1>
<p>${esc(w.lede)}</p>
<p class="bid">${esc(w.bidding)}</p>
<p class="go"><a class="btn" href="">${esc(w.again)}</a>${o.status ? `<a class="see" href="${esc(o.status)}">${esc(w.status)}</a>` : ""}</p>
</main>
<script>${TROUBLE_SCRIPT}</script>
</body>
</html>
`;
}
