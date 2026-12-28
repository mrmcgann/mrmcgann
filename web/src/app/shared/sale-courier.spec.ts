import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import type { CourierBooking, CourierCan } from '@/lib/courier';
import { booking } from '../../testing/courier';
import { SaleCourier } from './sale-courier';

function open(o: { courier?: CourierBooking | null; can?: CourierCan; seller?: boolean }) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
  const f = TestBed.createComponent(SaleCourier);
  f.componentRef.setInput('invoice', 'aaaa');
  f.componentRef.setInput('courier', o.courier ?? null);
  f.componentRef.setInput('can', o.can ?? null);
  f.componentRef.setInput('seller', o.seller ?? false);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, el, http: TestBed.inject(HttpTestingController), q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('A sale\'s courier (migration 162)', () => {
  it('a seller books one for a sale that\'s paid for, and sees what one costs while they still have to say', () => {
    let x = open({ can: 'book', seller: true });
    expect(x.q('sale-courier-book')!.textContent).toBe('Book a courier');
    expect(x.q('sale-courier-book')!.getAttribute('href')).toBe('/account/couriers/new?sale=aaaa');
    TestBed.resetTestingModule();
    x = open({ can: 'price', seller: true });
    expect(x.q('sale-courier-cost')!.textContent).toBe('See what a courier costs ›');
    expect(x.q('sale-courier-book')).toBeNull();
    TestBed.resetTestingModule();
    x = open({ courier: booking({ status: 'cancelled', title: 'Cancelled', tone: 'off', label: false }), can: 'book', seller: true });
    expect(x.q('sale-courier-book')!.textContent).toBe('Book another courier');
  });

  it('a buyer who\'d have to pick it up can send one', () => {
    const x = open({ can: 'book' });
    expect(x.q('sale-courier-book')!.textContent).toBe("Can't get there? Send a courier for it ›");
  });

  it('where the one that\'s booked is, with its tracking number; nothing at all without one', () => {
    const x = open({ courier: booking({ mine: false, label: false, price: undefined }) });
    expect(x.q('sale-courier')!.textContent).toContain('Courier booked');
    expect(x.q('sale-courier-line')!.textContent).toBe('Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.');
    expect(x.q('sale-courier-number')!.textContent).toBe('Tracking number: SW123456');
    expect(x.q('sale-courier-label')).toBeNull();
    expect(x.q('sale-courier-see')!.getAttribute('href')).toBe('/account/couriers/12');
    TestBed.resetTestingModule();
    expect(open({}).el.textContent!.trim()).toBe('');
  });

  it('a seller whose buyer sent one has it to pack, with its label; and a label that isn\'t ready says so', async () => {
    const x = open({ courier: booking({ mine: false, role: 'buyer', price: undefined }), seller: true });
    expect(x.q('sale-courier-line')!.textContent).toBe('Your buyer has sent a courier. Have it packed and out on Tuesday 5 January, between 9am and 5pm, with its label on.');
    x.q('sale-courier-label')!.click();
    x.http.expectOne('/api/couriers/12/label').flush(new Blob([JSON.stringify({ error: "The label's on its way. Try again in a minute." })]), { status: 409, statusText: 'Conflict' });
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 5)); x.f.detectChanges(); }
    expect(x.el.querySelector('[role="alert"]')!.textContent).toBe("The label's on its way. Try again in a minute.");
  });
});
