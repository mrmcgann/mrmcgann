import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { Partner } from '@/lib/types';
import { Session, type Me } from '../core/session';
import { LeadForm } from './lead-form';

const lender = { id: 'p1', kind: 'finance', slug: 'lend-co', name: 'Lend Co', licence: 'ACL 123456', commission_note: 'We may receive $150', referral_url: 'https://lend.example', accepts_leads: true, privacy_url: null } as unknown as Partner;
const config = { stripe: false, testMode: true, sms: false, payId: false, payMode: 'direct', bank: { name: '', bsb: '', account: '', payId: null } };

async function form(me: Partial<Me>) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const session = TestBed.inject(Session);
  session.load = () => Promise.resolve({ user: null, profile: null, memberName: null, missing: [1, 2, 3, 4], watched: [], config, ...me } as Me);
  const f = TestBed.createComponent(LeadForm);
  f.componentRef.setInput('partner', lender);
  f.componentRef.setInput('kind', 'finance');
  f.componentRef.setInput('details', { amount: 25000, term_months: 60 });
  f.componentRef.setInput('lotId', 10716);
  f.componentRef.setInput('about', '2018 Toyota HiLux SR5 (Listing #10716)');
  await f.whenStable();
  f.detectChanges();
  return f;
}

describe('LeadForm', () => {
  it('asks a signed-out visitor to sign in first, and offers the lender\'s own site', async () => {
    const el = (await form({})).nativeElement as HTMLElement;
    expect(el.textContent).toContain("Log in or sign up first. We only pass on details you've verified");
    expect(el.textContent).toContain("Or go straight to Lend Co's site");
    expect(el.querySelector('[data-testid="lead-form"]')).toBeNull();
  });

  it('shows a verified member what goes to the partner, the exact consent words, and sends it', async () => {
    const f = await form({ user: { id: 'u1', email: 'sal@example.com' }, profile: { first_name: 'Sal', last_name: 'Seller', mobile: '0412345678', postcode: '4000' } as Me['profile'], missing: [] });
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Sal Seller');
    expect(el.textContent).toContain("I agree that Tyrebiter can share my name, mobile, email, postcode, the item I'm looking at, the loan amount");
    (el.querySelector('[data-testid="lead-send"]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.textContent).toContain('Tick the box so we can pass your details on.');
    const agree = el.querySelector('[data-testid="lead-agree"]') as HTMLInputElement;
    agree.checked = true;
    agree.dispatchEvent(new Event('change'));
    (el.querySelector('[data-testid="lead-send"]') as HTMLButtonElement).click();
    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/api/leads'));
    expect(req.request.body).toEqual({ partnerId: 'p1', kind: 'finance', lotId: 10716, postcode: '4000', consent: true, details: { amount: 25000, term_months: 60 } });
    req.flush({ ok: true, ref: 'TB-L12345' });
    await f.whenStable();
    f.detectChanges();
    expect(el.querySelector('[data-testid="lead-sent"]')?.textContent).toContain('Lend Co will be in touch. Your reference is TB-L12345.');
  });
});
