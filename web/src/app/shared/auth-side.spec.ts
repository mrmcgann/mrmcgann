import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { JOIN_NOTE, SIDE_HEADINGS } from '@/lib/memberWords';
import { AuthSide } from './auth-side';

describe('AuthSide', () => {
  it("lists joining's four steps, the one they're on and the ones done", async () => {
    const f = TestBed.createComponent(AuthSide);
    f.componentRef.setInput('heading', SIDE_HEADINGS.join);
    f.componentRef.setInput('step', 3);
    f.componentRef.setInput('done', [1, 2]);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const steps = [...el.querySelectorAll('[data-testid="join-steps"] li')];
    expect(steps.map((s) => s.querySelector('b')?.textContent)).toEqual(['Account', 'Your details', 'Verify mobile', 'Get authenticated']);
    expect(steps[2].getAttribute('aria-current')).toBe('step');
    expect(steps.filter((s) => s.querySelector('svg')).length).toBe(2);
    expect(el.textContent).toContain('Top up your balance with $10 or more');
    expect(el.textContent).toContain(JOIN_NOTE);
  });

  it('shows what a free account gives, beside signing in', async () => {
    const f = TestBed.createComponent(AuthSide);
    f.componentRef.setInput('heading', SIDE_HEADINGS.signin);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="join-steps"]')).toBeNull();
    expect(el.querySelectorAll('.perks div').length).toBe(4);
    expect(el.textContent).toContain('Welcome');
  });
});
