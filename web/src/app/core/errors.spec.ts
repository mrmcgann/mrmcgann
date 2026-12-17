import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { around, errorCode, errorText, fieldErrors } from './errors';

const refused = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe("the API's words", () => {
  it('says what went wrong in its own words, or asks to try again', () => {
    expect(errorText(refused(400, { error: "That email and password don't match." }))).toBe("That email and password don't match.");
    expect(errorText(refused(500, null))).toBe("That didn't work. Try again.");
    expect(errorText(refused(0, null))).toContain("can't be reached");
    expect(errorText(new Error('x'), 'Fallback.')).toBe('Fallback.');
  });

  it("names each field's problem, and the refusal's code", () => {
    expect(fieldErrors(refused(400, { errors: { email: 'Enter a valid email.' } }))).toEqual({ email: 'Enter a valid email.' });
    expect(fieldErrors(refused(400, { error: 'x' }))).toBeNull();
    expect(errorCode(refused(403, { error: 'Confirm your email first.', code: 'confirm_email' }))).toBe('confirm_email');
    expect(errorCode(refused(400, { error: 'x' }))).toBeNull();
  });

  it('splits words around a blank', () => {
    expect(around('We sent a 6-digit code to {email}. Tap the link.', 'email')).toEqual(['We sent a 6-digit code to ', '. Tap the link.']);
    expect(around('No blank here.', 'email')).toEqual(['No blank here.', '']);
  });
});
