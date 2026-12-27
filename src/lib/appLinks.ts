// The files that let website links open our phone apps, and security.txt, for the new website (web/src/server.ts;
// the first website has its own in src/app/.well-known). One list of the pages both native apps open: Android's App
// Links (android/app/src/main/AndroidManifest.xml) and the iPhone app's Route.fromLink, held to them by tests.

export const APP_ID = "au.com.tyrebiter.app";

/** The website's pages the apps open: an exact page, or a whole section when it ends in "/". */
export const APP_LINK_PATHS: readonly string[] = [
  "/account", "/account/balance", "/account/cards", "/account/chats", "/account/chats/", "/account/notifications", "/account/invoices/", "/account/recently-viewed", "/auctions", "/compare", "/finance", "/help",
  "/insurance", "/join", "/lot/", "/members/", "/privacy", "/sell/dashboard", "/sell/new", "/seller-agreement", "/signin", "/stores",
  "/stores/", "/terms", "/watchlist", "/website-terms",
];

/** Pages under those that stay on the website, which both apps open in the browser: a dispute report's form
 *  (migration 96). Apple's file leaves them out first; the Android app reads no route for them and opens the browser. */
export const APP_LINK_EXCLUDED: readonly string[] = ["/account/invoices/*/dispute"];

/** Apple's file (apple-app-site-association) for the team id, or null until it's a real one (Apple caches a bad file). */
export function appleAppSiteAssociation(teamId: string | null | undefined): object | null {
  const team = (teamId || "").trim();
  if (!/^[A-Z0-9]{10}$/.test(team)) return null;
  const app = `${team}.${APP_ID}`;
  return {
    applinks: { details: [{ appIDs: [app], components: [...APP_LINK_EXCLUDED.map((p) => ({ "/": p, exclude: true })),
      ...APP_LINK_PATHS.map((p) => ({ "/": p.endsWith("/") ? p + "*" : p }))] }] },
    webcredentials: { apps: [app] },
  };
}

/** Android's file (assetlinks.json) for the app's signing fingerprints (comma separated), or null until there's one. */
export function assetLinks(fingerprints: string | null | undefined): object[] | null {
  const prints = (fingerprints || "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
  if (!prints.length) return null;
  return [{
    relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
    target: { namespace: "android_app", package_name: APP_ID, sha256_cert_fingerprints: prints },
  }];
}

/** security.txt (RFC 9116): how researchers report a hole to us privately. It runs out 180 days ahead, so it never
 *  goes stale the way the reference site's did. */
export function securityTxt(email: string, site: string, now: Date = new Date()): string {
  const root = site.replace(/\/$/, "");
  const expires = new Date(now.getTime() + 180 * 24 * 3600_000);
  expires.setUTCHours(0, 0, 0, 0);
  return [
    `Contact: mailto:${email}`,
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: en",
    `Canonical: ${root}/.well-known/security.txt`,
    `Policy: ${root}/security-policy`,
    "",
  ].join("\n");
}
