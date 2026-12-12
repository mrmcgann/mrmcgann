import { describe, expect, it } from 'vitest';
import { count, routeOf } from './links';

describe('routeOf', () => {
  it('splits a site link into a path, its query and its fragment', () => {
    expect(routeOf('/auctions?cat=cars&sort=ending')).toEqual({ path: '/auctions', query: { cat: 'cars', sort: 'ending' } });
    expect(routeOf('/sell#fees')).toEqual({ path: '/sell', query: null, fragment: 'fees' });
    expect(routeOf('/')).toEqual({ path: '/', query: null });
  });
  it('counts the Australian way', () => {
    expect(count(1234567)).toBe('1,234,567');
    expect(count(undefined)).toBe('0');
  });
});
