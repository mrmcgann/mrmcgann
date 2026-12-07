// The parts of the site that need a signed-in member (the middleware sends everyone else to /signin).
// Matched by whole path segments: "/security" covers /security/two-step but never the public /security-policy.
export const PROTECTED = ["/account", "/watchlist", "/admin", "/sell/dashboard", "/security"];

export const needsSignIn = (path: string) => PROTECTED.some((p) => path === p || path.startsWith(p + "/"));
