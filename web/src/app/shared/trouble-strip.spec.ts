import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TROUBLE } from '@/lib/steady';
import { Session } from '../core/session';
import { Site } from '../core/site';
import { Steady } from '../core/steady';
import { TroubleStrip } from './trouble-strip';

const at = Date.UTC(2026, 11, 30, 11, 41);
function strip(publicOrigin = 'https://tyrebiter.com.au') {
  const steady = { browser: true, state: signal<'reaching' | 'some' | 'broken' | null>(null), offline: signal(false), from: signal<number | null>(null), now: () => at, tryNow: vi.fn() };
  const session = { stillIn: signal(false), signOut: vi.fn(() => Promise.resolve()) };
  TestBed.configureTestingModule({ providers: [{ provide: Steady, useValue: steady }, { provide: Session, useValue: session }, { provide: Site, useValue: { config: { publicOrigin } } }] });
  const f = TestBed.createComponent(TroubleStrip);
  const see = async () => { await f.whenStable(); f.detectChanges(); return f.nativeElement as HTMLElement; };
  const said = async (id: string) => (await see()).querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? null;
  return { steady, session, see, said };
}
afterEach(() => TestBed.resetTestingModule());

describe('the strip across the top', () => {
  it('says nothing while everything works, and is there for a screen reader to hear it when something does not', async () => {
    const { see, said } = strip();
    expect(await said('trouble')).toBeNull();
    expect((await see()).querySelector('[role="status"]')).not.toBeNull();
  });

  it("says we can't reach Tyrebiter, with where to see what's happening and a way to try now", async () => {
    const { steady, said, see } = strip();
    steady.state.set('reaching');
    expect(await said('trouble-line')).toBe(TROUBLE.reaching);
    expect(await said('trouble-old')).toBeNull();
    const link = (await see()).querySelector<HTMLAnchorElement>('[data-testid="trouble-status"]')!;
    expect(link.href).toBe('https://status.tyrebiter.com.au/');
    (await see()).querySelector<HTMLButtonElement>('[data-testid="trouble-again"]')!.click();
    expect(steady.tryNow).toHaveBeenCalledOnce();
  });

  it('says when what they can see is from, once it is a few minutes old', async () => {
    const { steady, said } = strip();
    steady.state.set('reaching');
    steady.from.set(at - 2 * 60_000);
    expect(await said('trouble-old')).toBeNull();
    steady.from.set(at - 25 * 60_000);
    expect(await said('trouble-old')).toMatch(/^What you can see is from .+, so prices may have moved on\.$/);
    // we're back, but the page isn't new: it's loaded again to be
    steady.state.set(null);
    expect(await said('trouble-line')).toBeNull();
    expect(await said('trouble-again')).toBe(TROUBLE.reload);
  });

  it("is about them when they're offline, and about one part of the page when it's only that", async () => {
    const { steady, said } = strip();
    steady.state.set('some');
    expect(await said('trouble-line')).toBe(TROUBLE.some);
    expect(await said('trouble-again')).toBe(TROUBLE.again);
    steady.state.set('broken');
    expect(await said('trouble-line')).toBe(TROUBLE.broken);
    expect(await said('trouble-again')).toBe(TROUBLE.reload);
    steady.state.set('reaching'); steady.offline.set(true);
    expect(await said('trouble-line')).toBe(TROUBLE.offline);
  });

  it("says when they couldn't be logged out, and tries that again", async () => {
    const { session, said, see } = strip('http://127.0.0.1:8090');
    session.stillIn.set(true);
    expect(await said('trouble-line')).toBe(TROUBLE.stillIn);
    (await see()).querySelector<HTMLButtonElement>('[data-testid="trouble-again"]')!.click();
    expect(session.signOut).toHaveBeenCalledOnce();
    expect(await said('trouble-status')).toBeNull();
  });
});
