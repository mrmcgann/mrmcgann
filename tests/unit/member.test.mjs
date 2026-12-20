// Joining, signing in and My Tyrebiter, the marketplace's way: the words both websites share (src/lib/memberWords.ts,
// the alerts' and the top-up's), and the pages that use them instead of typing their own.
import fs from 'fs';
import {
  ACCOUNT_ROWS, INTENTS, JOIN_AGREE, JOIN_DESCRIPTION, JOIN_NOTE, JOIN_PERKS, JOIN_WORDS, MEMBERSHIPS, MEMBERSHIP_WORDS, NOTIFICATIONS_EMPTY, PURCHASES_EMPTY,
  SETTINGS_WORDS, SIDE_HEADINGS, accountStatus, joinDone, joinStepList, membershipDay, membershipLine, purchaseTag, sellingAsLine, suspendedLine,
} from '../../src/lib/memberWords.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { ALERT_KINDS, MARKET_ALERT_NOTE, MARKET_ALERT_ROWS } from '../../src/lib/alerts.ts';
import { TOPUP_ARRIVES, TOPUP_CARD_HINT, TOPUP_CHECK } from '../../src/lib/balance.ts';
import { joinSteps } from '../../src/lib/deposits.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// the steps
const steps = joinStepList();
ok('steps: the marketplace has four, as joinSteps("direct") says', JSON.stringify(steps.map((s) => s[0])) === JSON.stringify(joinSteps('direct')));
ok('steps: authenticated by a top-up of the least it can be', steps[3][1] === 'Get authenticated' && steps[3][2] === 'Top up your balance with $10 or more');
ok('steps: a different least, said as it is', joinStepList(12.5)[3][2] === 'Top up your balance with $12.50 or more');
ok('done: where they were going, else selling for a seller, else My Tyrebiter',
  joinDone('/lot/5', 'sell') === '/lot/5' && joinDone('', 'sell') === '/sell' && joinDone('', 'buy') === '/account' && joinDone('', null) === '/account');
ok('intents: buy, sell or both', JSON.stringify(INTENTS.map((i) => i[0])) === '["buy","sell","both"]');

// the account page
let s = accountStatus({ details_done: false, mobile_verified: false, balance: 0 }, 3);
ok('status: what is left to do', s.title === 'Finish 3 more steps to bid and sell.' && s.body.includes('a top-up of $10 or more'));
ok('status: one step is one step', accountStatus({}, 1).title === 'Finish 1 more step to bid and sell.');
ok('status: only the top-up left', accountStatus({ details_done: true, mobile_verified: true }, 1).title === 'Get authenticated to bid and sell.');
s = accountStatus({ balance: '12.5' }, 0);
ok('status: authenticated, with the balance', s.title === "You're authenticated." && s.body.endsWith('Your balance: $12.50.'));
ok('status: a balance owed', accountStatus({ balance: -4.1 }, 0).body.endsWith('Your balance: −$4.10.'));
ok('suspended: with the reason, or without', suspendedLine('no_pay') === "Your account can't bid (no_pay). Call us if you think that's a mistake." && !suspendedLine(null).includes('('));
ok('rows: the mobile and the top-up fill their blanks', ACCOUNT_ROWS.mobile.done.includes('{mobile}') && ACCOUNT_ROWS.authenticated.todo.includes('{min}'));
ok('purchases: paid to the seller, in the buyer\'s words', purchaseTag({ status: 'deposit_paid' })[1] === 'Pay the seller'
  && purchaseTag({ status: 'deposit_paid', buyer_says_paid_at: '2026-12-18' })[1] === "You've paid" && purchaseTag({ status: 'paid' })[1] === 'Paid'
  && purchaseTag({ status: 'cancelled' })[1] === 'Cancelled');

// the words: the marketplace's (never "vehicle" where it can be anything; never a text: migration 55)
const every = [...Object.values(JOIN_WORDS), ...Object.values(SIDE_HEADINGS).flat(), ...Object.values(JOIN_AGREE), ...JOIN_PERKS, JOIN_NOTE, JOIN_DESCRIPTION,
  PURCHASES_EMPTY, NOTIFICATIONS_EMPTY, ...Object.values(SETTINGS_WORDS), ...MARKET_ALERT_ROWS.map((r) => r[1]), MARKET_ALERT_NOTE, TOPUP_ARRIVES, TOPUP_CARD_HINT, ...TOPUP_CHECK];
ok('words: never "vehicle"', !every.some((w) => /vehicle/i.test(w)), every.find((w) => /vehicle/i.test(w)));
ok('words: never "we\'ll text you"', !every.some((w) => /text you/i.test(w)), every.find((w) => /text you/i.test(w)));
ok('words: no buyer fees promised away', !every.some((w) => /fees only apply|buyer.s premium/i.test(w)));
ok('agree: the app says the same', read('mobile/src/app/join.tsx').includes("I'm 18 or over and agree to the ") && read('mobile/src/app/join.tsx').includes("My rights under the Australian Consumer Law aren't affected.")
  && `${JOIN_AGREE.before}${JOIN_AGREE.terms}${JOIN_AGREE.between}${JOIN_AGREE.privacy}${JOIN_AGREE.after}` === "I'm 18 or over and agree to the Terms and the Privacy policy. My rights under the Australian Consumer Law aren't affected.");
ok('alerts: every kind the API keeps, once each', MARKET_ALERT_ROWS.length === ALERT_KINDS.length && MARKET_ALERT_ROWS.every(([k]) => ALERT_KINDS.includes(k)));

// both websites use them (the first website's marketplace branch, and the new one)
const uses = [
  ['src/app/join/JoinWizard.tsx', ['@/lib/memberWords', 'JOIN_AGREE', 'joinDone']],
  ['src/components/AuthSide.tsx', ['JOIN_PERKS', 'JOIN_NOTE', 'joinStepList']],
  ['src/app/account/page.tsx', ['accountStatus', 'purchaseTag', 'ACCOUNT_ROWS']],
  ['src/components/NotifySettings.tsx', ['MARKET_ALERT_ROWS', 'MARKET_ALERT_NOTE']],
  ['src/components/balance/TopUp.tsx', ['TOPUP_ARRIVES', 'TOPUP_CHECK', 'TOPUP_CARD_HINT']],
  ['web/src/app/pages/member/join.ts', ['@/lib/memberWords', 'JOIN_AGREE', 'joinDone', 'joinStepList']],
  ['web/src/app/pages/member/account.ts', ['accountStatus', 'purchaseTag', 'ACCOUNT_ROWS']],
  ['web/src/app/shared/notify-settings.ts', ['MARKET_ALERT_ROWS', 'MARKET_ALERT_NOTE']],
  ['web/src/app/shared/top-up.ts', ['TOPUP_ARRIVES', 'TOPUP_CARD_HINT']],
  ['web/src/app/shared/pay-box.ts', ['TOPUP_CHECK']],
  ['web/src/app/shared/auth-side.ts', ['JOIN_PERKS', 'JOIN_NOTE', 'joinStepList']],
];
for (const [p, names] of uses) for (const n of names) ok(`pages: ${p} uses ${n}`, read(p).includes(n));
for (const p of ['src/app/join/JoinWizard.tsx', 'web/src/app/pages/member/join.ts', 'src/components/AuthSide.tsx'])
  ok(`pages: ${p} doesn't type the words itself`, !read(p).includes('Bid on anything with tyres, from') && !read(p).includes("It's how we know every bidder"));
ok('join: "Terms of sale" is the agent model\'s alone', read('web/src/app/pages/member/join.ts').indexOf('Terms of sale') === -1);

// personal and business memberships (migration 87): the kinds the database keeps, and the words it refuses in
const M87 = read('supabase/migrations/20261231000087_memberships.sql');
ok('memberships: personal and business, as the database keeps them', JSON.stringify(MEMBERSHIPS.map((m) => m[0])) === '["personal","business"]'
  && M87.includes("check (membership in ('personal', 'business'))"));
const raised = (start) => { const m = M87.match(new RegExp(`raise exception '(membership:${start}[^']*(?:''[^']*)*)'`)); return m ? m[1].replace(/''/g, "'") : ''; };
for (const [start, words] of [['enter', MEMBERSHIP_WORDS.nameError], ['that ABN', MEMBERSHIP_WORDS.abnError], ['add your ABN', MEMBERSHIP_WORDS.gstError],
  ['tick the box', MEMBERSHIP_WORDS.agreeError]]) {
  const said = errorWords(raised(start)).text;
  ok(`memberships: the database says "${words}"`, said === words, `${raised(start)} → ${said}`);
}
ok('memberships: a personal line, or since when it has been a business (Brisbane\'s day)', membershipLine('personal', '2026-05-01T00:00:00Z') === MEMBERSHIP_WORDS.personalLine
  && membershipLine('business', '2026-12-20T14:30:00Z') === "Your listings show you're a business. A business member since 21 December 2026."
  && membershipDay('2026-01-31T15:00:00Z') === '1 February 2026' && membershipDay(null) === '');
ok('memberships: selling as a business, by name when it has one', sellingAsLine('Mel Motors') === "You're selling as a business: Mel Motors. Buyers see that you're a business."
  && sellingAsLine(null) === "You're selling as a business. Buyers see that you're a business.");
ok('memberships: switching says it\'s for good', MEMBERSHIP_WORDS.switchAgree.includes("can't be changed back to personal") && MEMBERSHIP_WORDS.forGood.includes("can't be changed back"));
for (const [p, names] of [['web/src/app/pages/member/join.ts', ['MEMBERSHIPS', 'MEMBERSHIP_WORDS']], ['web/src/app/pages/member/account.ts', ['MEMBERSHIP_WORDS', 'membershipLine']],
  ['web/src/app/pages/sell/list-item.ts', ['MEMBERSHIP_WORDS']]]) for (const n of names) ok(`memberships: ${p} uses ${n}`, read(p).includes(n));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
