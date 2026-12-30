import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { FirstDraw } from './first-draw';

const list = Array.from({ length: 48 }, (_, i) => i);

describe('the top of a long list first', () => {
  it('draws twelve while the page is new, and the rest once it has been drawn', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const drawn = TestBed.inject(FirstDraw);
    expect(drawn.of(list)).toEqual(list.slice(0, 12));
    expect(drawn.of(list, 24).length).toBe(24);
    expect(drawn.of([1, 2, 3])).toEqual([1, 2, 3]);
    TestBed.inject(ApplicationRef).tick();
    expect(drawn.of(list)).toBe(list);
  });

  it('draws all of it at once going from page to page in the browser', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
    await TestBed.inject(Router).navigateByUrl('/auctions');
    expect(TestBed.inject(FirstDraw).of(list)).toBe(list);
  });
});
