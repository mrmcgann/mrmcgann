import { HttpErrorResponse } from '@angular/common/http';
import { TROUBLE, noAnswer } from '@/lib/steady';

const TRY_AGAIN = "That didn't work. Try again.";

/** What went wrong, in the API's own words ({ error }), or a plain "try again". */
export function errorText(e: unknown, fallback = TRY_AGAIN): string {
  if (e instanceof HttpErrorResponse) {
    const said = (e.error as { error?: unknown } | null)?.error;
    if (typeof said === 'string' && said) return said;
    if (noAnswer(e.status, e.error)) return TROUBLE.unreached;
  }
  return fallback;
}

/** Each field's problem, when the API sent them ({ errors: { field: words } }). */
export function fieldErrors(e: unknown): Record<string, string> | null {
  const errors = e instanceof HttpErrorResponse ? (e.error as { errors?: unknown } | null)?.errors : null;
  return errors && typeof errors === 'object' ? (errors as Record<string, string>) : null;
}

/** Whether something pressed was never answered, however often it was sent: it may have been done (core/steady.ts). */
export const unanswered = (e: unknown): boolean => e instanceof HttpErrorResponse && (e.error as { unanswered?: unknown } | null)?.unanswered === true;

/** The refusal's code ({ code }: "confirm_email", "link_elsewhere" and the like). */
export function errorCode(e: unknown): string | null {
  const code = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null)?.code : null;
  return typeof code === 'string' ? code : null;
}

/** Whether it's the Terms they've to agree to first: a 409 that's about nothing else (one still being done, or done already, says so by its code). */
export const termsFirst = (e: unknown): boolean => e instanceof HttpErrorResponse && e.status === 409 && errorCode(e) === null;

/** "We sent a code to {email}." split around its blank, so the blank can be shown in bold. */
export function around(text: string, blank: string): [string, string] {
  const i = text.indexOf(`{${blank}}`);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + blank.length + 2)];
}
