// Tyrebiter, the marketplace (migration 44): the words the database sends match the website's, and the wording
// never slips back into the agent model (no premium, no consultants, no introduction fee).
import fs from 'fs';
import { MARKET_PASSED_IN_TOP, marketPassedInTop, MARKET_RELIST_LINE, MARKET_VIEWING_ACK, marketInspectionAck, sellerSoldLine, buyerWonDirectLine,
  NO_BUYER_FEES, PAY_SELLER_WARNING, PAY_SELLER_STEPS, FAILED_SALE_REASONS, MARKET_RESERVE_NOTE, listingFeeLine, privateLimitLine, isMarketplace,
  listingFee, privateLimit, marketplaceError } from '../../src/lib/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('FAIL ' + name + (extra ? ' ' + extra : '')); } };
const m44 = fs.readFileSync(new URL('../../supabase/migrations/20261206000044_marketplace.sql', import.meta.url), 'utf8');
// a SQL string literal with its '' quotes, joined across || lines
const sql = (s) => s.split(/'\s*\|\|\s*'/).join('').replace(/''/g, "'");

const top = (m44.match(/'That''s below the seller''s reserve, so it''s passed in: it isn''t sold, and you don''t owe anything. '\s*\|\|\s*case when platform_mode\(\) then '([^']*(?:''[^']*)*)'/) || [])[1];
ok('passed in: the database sends the same words', `That's below the seller's reserve, so it's passed in: it isn't sold, and you don't owe anything. ${sql(top || '')}` === MARKET_PASSED_IN_TOP,
  JSON.stringify([top, MARKET_PASSED_IN_TOP]));
ok('passed in: with the amount it reached', marketPassedInTop(48000) === `Bidding reached $48,000. ${MARKET_PASSED_IN_TOP}` && marketPassedInTop(null) === MARKET_PASSED_IN_TOP);

const relist = (m44.match(/when platform_mode\(\) then '(You can list it again[^']*)'/) || [])[1];
ok('relist: the database sends the same words', relist === MARKET_RELIST_LINE, JSON.stringify([relist, MARKET_RELIST_LINE]));

const viewing = (m44.match(/select case when platform_mode\(\) then\s+('I''m asking Tyrebiter to arrange[\s\S]*?')\s+else/) || [])[1];
ok('viewing: the database stores the same words on the booking', sql((viewing || '').slice(1, -1)) === MARKET_VIEWING_ACK, JSON.stringify([viewing && sql(viewing.slice(1, -1)), MARKET_VIEWING_ACK]));
ok('viewing: no introduction fee and no premium in the marketplace', !/premium|introduc|exclusiv|Super Trucker/i.test(MARKET_VIEWING_ACK) && /no road test/.test(MARKET_VIEWING_ACK));

const insp = marketInspectionAck(495);
ok('mechanic: the fee in whole dollars, and the owner pays us to list (not "we sell for the owner")', insp.includes('for $495 including GST') && /The owner pays Tyrebiter to list the vehicle/.test(insp)
  && !/agent|Super Trucker/.test(insp) && marketInspectionAck(1250).includes('$1,250'));
const inspSql = m44.match(/'The owner pays Tyrebiter to list the vehicle: the owner is told what the mechanic finds, and '/);
ok('mechanic: the database says the same about who pays whom', !!inspSql);

const sold = (m44.match(/'Congratulations\. The buyer pays you the \$' \|\| to_char\(l\.sold_price, 'FM999,999,990'\) \|\| ' ([\s\S]*?)',\s+'\/sell\/dashboard'/) || [])[1];
ok("sold: the seller's notice says what the dashboard says", `The buyer pays you the $7,000 ${sql(sold || '')}` === sellerSoldLine(7000), JSON.stringify([sold && sql(sold), sellerSoldLine(7000)]));
ok('sold: hand over only once the money is in the account', /never on a screenshot, an email or a call/.test(sellerSoldLine(7000)));

const won = buyerWonDirectLine('2016 Toyota Hilux SR', 25000, '2026-12-10T10:00:00Z');
ok('won: pay the seller directly, the details only on the purchase page, and check the name', /Pay the seller \$25,000 directly by bank transfer by /.test(won) && /only there/.test(won)
  && /never asks you to pay anyone else/.test(won) && /account name matches the seller's name/.test(won));
ok('won: within 3 business days when there is no date', /within 3 business days/.test(buyerWonDirectLine('x', 1, null)));
ok('scams: the warning says never to pay anywhere else', /don't pay: it's a scam/.test(PAY_SELLER_WARNING) && PAY_SELLER_STEPS.length === 4);
ok('fees: no buyer fees, and the listing fee covers one auction with nothing off the price', /No buyer fees/.test(NO_BUYER_FEES) && listingFeeLine(49).startsWith('$49 to list, including GST')
  && /Nothing comes off the price/.test(listingFeeLine(49)));
ok('reserve: below it the seller decides, and the bid stays binding until then', /seller to accept or decline/.test(MARKET_RESERVE_NOTE) && /stays binding/.test(MARKET_RESERVE_NOTE)
  && !/consultant/i.test(MARKET_RESERVE_NOTE));
ok('limit: 3 a year for private sellers, and why', /3 vehicles in any 12 months/.test(privateLimitLine(3)) && /dealer's licence/.test(privateLimitLine(3)));
ok('reasons: the four the database accepts', FAILED_SALE_REASONS.map(([k]) => k).join() === 'no_pay,pulled_out,no_contact,other'
  && /reason in \('no_pay', 'pulled_out', 'no_contact', 'other'\)/.test(m44));
ok('settings: the marketplace switch, the fee and the limit', isMarketplace({ model: 'platform' }) && !isMarketplace({ model: 'agent' }) && !isMarketplace(null)
  && listingFee({ listing_fee: '59' }) === 59 && listingFee(null) === 49 && privateLimit({}) === 3);
ok('errors: friendly words for the database refusals', marketplaceError('already_paid') === 'This listing is already paid for.' && marketplaceError('nope') === null
  && /Report it after that/.test(marketplaceError('not_due:the buyer has until Thursday 10 December') || ''));
ok('migration: every listing fee is GST-inclusive, one eleventh GST', /round\(p_amount \/ 11, 2\)/.test(m44));

console.log(`marketplace: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
