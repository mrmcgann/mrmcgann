import { Pace, network } from './pace';

describe('one machine held to a pace (pace.ts)', () => {
  it('lets a network have so many drawn a minute, and starts again the next', () => {
    let now = 0;
    const pace = new Pace(3, () => now);
    expect([1, 2, 3, 4, 5].map(() => pace.one('203.0.113.7'))).toEqual([true, true, true, false, false]);
    // somebody else's isn't touched, nor whoever isn't said to be anywhere
    expect(pace.one('203.0.113.8')).toBe(true);
    expect([1, 2, 3, 4, 5].every(() => pace.one(undefined))).toBe(true);
    now = 60_000;
    expect(pace.one('203.0.113.7')).toBe(true);
  });

  it('takes every address an IPv6 home or phone has to itself as one', () => {
    expect(network('2001:db8:1:2:aaaa::1')).toBe(network('2001:0db8:0001:0002:ffff:0:0:9'));
    expect(network('2001:db8:1:2::1')).not.toBe(network('2001:db8:1:3::1'));
    expect(network('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(network('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(network(' 203.0.113.7 ')).toBe('203.0.113.7');
  });
});
