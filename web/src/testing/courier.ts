import type { CourierBooking } from '@/lib/courier';

/** One of Cass Carter's couriers, as the API sends it to whoever booked it (the specs only: no page imports it) */
export const booking = (o: Partial<CourierBooking> = {}): CourierBooking => ({
  id: 12, ref: 'CB-00012', mine: true, role: 'seller', status: 'booked', state: 'booked', title: 'Courier booked', tone: 'wait',
  line: 'Swift Couriers picks it up on Tuesday 5 January, between 9am and 5pm.', said: null, events: [], carrier: 'Swift Couriers', service: 'Road', signed: false, number: 'SW123456',
  day: '2027-01-05', day_from: '09:00', day_to: '17:00', route: 'Eagle Farm QLD to Paddington QLD', contents: 'Brake calipers', parcel: { kind: 'box', length: 40, width: 30, height: 20, weight: 5, count: 1 },
  print: true, label: true, arrive: ['2027-01-06', '2027-01-07'], collected_day: null, delivered_day: null, price: 13.5, can_cancel: true, can_ask: true,
  from: { name: 'Cass Carter', line1: '12 Sample Street', suburb: 'Eagle Farm', state: 'QLD', postcode: '4009' }, to: { name: 'Bo Carter', line1: '7 Example St', suburb: 'Paddington', state: 'QLD', postcode: '4064' },
  sale: { id: 41, ref: 'VS-00041', how: 'balance', status: 'paid' }, invoice: 'aaaa', lot: 7, listing: 'Brembo brake calipers, front pair', ...o,
});
