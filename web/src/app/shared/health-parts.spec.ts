import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FixCard, HealthBus, HealthButton, Md, type Fix } from './health-parts';
import { Staff } from '../core/staff';
import { BarList, TrendChart } from './charts';

function setup() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  return TestBed.inject(HttpTestingController);
}

describe('Md', () => {
  it("shows Claude's answer as a little Markdown, never as HTML, and links only to the web", () => {
    setup();
    const f = TestBed.createComponent(Md);
    f.componentRef.setInput('text', '**Broken:** the clock <script>alert(1)</script>\n\n- one `code`\n- [Stripe](https://status.stripe.com) and [this](javascript:alert(1))\n\n1. first\n2. second');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('p')?.textContent).toContain('<script>alert(1)</script>');
    expect(el.querySelector('b')?.textContent).toBe('Broken:');
    expect(el.querySelectorAll('ul li').length).toBe(2);
    expect(el.querySelectorAll('ol li').length).toBe(2);
    expect(el.querySelector('code')?.textContent).toBe('code');
    const links = [...el.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://status.stripe.com']);
    expect(links[0].getAttribute('target')).toBe('_blank');
    expect(links[0].getAttribute('rel')).toBe('noreferrer');
    expect(el.textContent).toContain('[this](javascript:alert(1))');
  });
});

describe('HealthButton', () => {
  it('asks first when it has to, then posts the action to Site health and says what happened, at the bottom of the screen too', async () => {
    const http = setup();
    const f = TestBed.createComponent(HealthButton);
    f.componentRef.setInput('action', 'quick-fix');
    f.componentRef.setInput('payload', { fix: 'retry_messages' });
    f.componentRef.setInput('label', 'Retry them');
    f.componentRef.setInput('confirmText', 'Sends them again. Go ahead?');
    f.componentRef.setInput('testid', 'qf');
    const done: unknown[] = [];
    f.componentInstance.done.subscribe((x) => done.push(x));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const button = el.querySelector('[data-testid="qf"]') as HTMLButtonElement;
    button.click();
    f.detectChanges();
    expect(el.textContent).toContain('Sends them again. Go ahead?');
    expect(button.textContent?.trim()).toBe('Yes, go ahead');
    http.expectNone((r) => r.url.endsWith('/api/admin/health'));
    button.click();
    const req = http.expectOne((r) => r.url.endsWith('/api/admin/health'));
    expect(req.request.body).toEqual({ action: 'quick-fix', fix: 'retry_messages' });
    req.flush({ ok: true, message: '3 messages queued again.' });
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('[role="status"]')?.textContent).toBe('3 messages queued again.');
    expect(TestBed.inject(HealthBus).toastText()).toBe('3 messages queued again.');
    expect(done).toEqual([{ ok: true, message: '3 messages queued again.' }]);
  });

  it("shows a refusal in the API's words", async () => {
    const http = setup();
    const f = TestBed.createComponent(HealthButton);
    f.componentRef.setInput('action', 'run');
    f.componentRef.setInput('label', 'Run checks now');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    (el.querySelector('button') as HTMLButtonElement).click();
    http.expectOne((r) => r.url.endsWith('/api/admin/health')).flush({ error: 'Two-step sign-in is needed.' }, { status: 403, statusText: 'Forbidden' });
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('.errmsg')?.textContent).toBe('Two-step sign-in is needed.');
  });
});

describe('FixCard', () => {
  const fix: Fix = {
    id: 7, title: 'The listing page fails to load', status: 'pr', issue_number: 12, issue_url: null, branch: 'claude/fix-12', pr_number: 13, pr_url: null,
    last_update: null, last_update_at: null, created_at: '2026-12-24T01:00:00Z', updated_at: '2026-12-24T01:00:00Z', error_id: null,
    checks: { state: 'passing', failing: [] }, mergeable: true, head_sha: '0123456789abcdef',
  };
  function card(roles: string[]) {
    setup();
    TestBed.inject(Staff).roles.set(roles);
    const f = TestBed.createComponent(FixCard);
    f.componentRef.setInput('initial', fix);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('an owner puts a fix live; tech sees that an owner does', () => {
    const tech = card(['tech']);
    expect(tech.querySelector('[data-testid="fix-merge"]')).toBeNull();
    expect(tech.querySelector('[data-testid="fix-owner-live"]')?.textContent).toBe('An owner puts it live.');
    TestBed.resetTestingModule();
    const owner = card(['owner']);
    expect(owner.querySelector('[data-testid="fix-merge"]')).not.toBeNull();
    expect(owner.querySelector('[data-testid="fix-owner-live"]')).toBeNull();
  });
});

describe('charts', () => {
  it('draws a column for each day with something, the total in the caption, and the value under the arrow keys', () => {
    setup();
    const f = TestBed.createComponent(TrendChart);
    f.componentRef.setInput('title', 'Visitors per day');
    f.componentRef.setInput('points', [{ day: '2026-12-16', value: 0 }, { day: '2026-12-17', value: 40 }, { day: '2026-12-18', value: 20 }]);
    f.componentRef.setInput('fmt', 'count');
    f.componentRef.setInput('testid', 'chart');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('figcaption')?.textContent).toContain('60 in total');
    expect(el.querySelectorAll('svg path').length).toBe(2);
    const svg = el.querySelector('svg') as SVGSVGElement;
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    f.detectChanges();
    expect(el.querySelector('.viz-tip')?.textContent).toContain('40');
    expect(el.querySelector('.viz-tip')?.textContent).toContain('17 Dec');
  });

  it("says so when there's nothing yet, and a breakdown's bars are shares of the biggest", () => {
    setup();
    const f = TestBed.createComponent(TrendChart);
    f.componentRef.setInput('title', 'Sales value per day');
    f.componentRef.setInput('points', []);
    f.componentRef.setInput('fmt', 'money');
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).textContent).toContain('No data yet.');
    const b = TestBed.createComponent(BarList);
    b.componentRef.setInput('title', 'Devices');
    b.componentRef.setInput('rows', [{ label: 'Computer', value: 300 }, { label: 'iPhone app', value: 150 }]);
    b.componentRef.setInput('fmt', 'count');
    b.detectChanges();
    const el = b.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Computer');
    expect(el.textContent).toContain('300');
    expect([...el.querySelectorAll<HTMLElement>('.bf')].map((x) => x.style.width)).toEqual(['100%', '50%']);
  });
});
