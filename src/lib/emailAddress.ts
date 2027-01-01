// What an email address looks like, one way for everything that asks (the API's copy is AuthWords.EmailOk; the apps read
// the pattern from shared.json). No imports.

/** The longest an address can be (RFC 5321's path, less its brackets). Asked first, so nothing ever reads a page of it. */
export const EMAIL_MAX = 254;

/**
 * Something, one @, then names with single dots between them, and no spaces. Each character can only be one part of it,
 * so however it's written it's read once through: a pattern that can read the same dots two ways (\S+\.\S+) takes the
 * square of what it's given, and anybody could hand it a million dots.
 */
export const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export const emailOk = (email: string) => email.length <= EMAIL_MAX && EMAIL_RE.test(email);
