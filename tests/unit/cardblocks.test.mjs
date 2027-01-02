// Card payments Stripe blocked as too risky (migration 147; register section 96). The functions migration 147 copies are
// migration 100's limits and migration 130's member_risk() with only the cards Stripe blocked a payment on added; the
// reasons are Stripe Radar's own (never Adaptive Acceptance's or a bank's), as the API's are; the words put each one for
// our team; the API keeps a block wherever a failed card payment is heard of; and Privacy and Help say so.
import fs from 'fs';
import { RISK_LIMITS, RISK_PAGE, riskLevel, riskPoints, riskReasonLine, riskScore } from '../../src/lib/riskWords.ts';
import { MEMBER_PAGE } from '../../src/lib/patternWords.ts';
import { MARKET_HELP, MARKET_PRIVACY } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const MIG = 'supabase/migrations/';
const files = fs.readdirSync(new URL(`../../${MIG}`, import.meta.url)).sort();
const m147file = files.find((f) => f.includes('000147_card_blocks'));
const m147 = read(MIG + m147file);
const m130 = read(MIG + files.find((f) => f.includes('000130_payment_cards')));
const m100 = read(MIG + files.find((f) => f.includes('000100_risk_scores')));

// ---- the functions migration 147 copies: migration 100's limits and migration 130's member_risk(), with only the blocks added
const fnText = (sql, name) => {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf('$$;', sql.indexOf('$$', sql.indexOf(' as $$', start) + 6) - 1);
  return sql.slice(start, end + 3);
};
// (migration 186 adds a reason's points: held to this by scamwarning.test.mjs)
const later = files.filter((f) => f > m147file && !f.includes('000186_') && /function public\.(member_risk|risk_limits)\(/.test(read(MIG + f)));
ok('copies: nothing after migration 147 changes them again (or this test moves on with it)', later.length === 0, later);
const undo = {
  member_risk: [m130, (t) => t.replace(`
  -- the cards Stripe blocked a card payment of theirs to us on as too risky in the last 90 days (migration 147): each
  -- card once, so trying one card again isn't counted again (a payment without Stripe's code for its card counts alone)
  select count(distinct coalesce(fingerprint, charge))::int, max(blocked_at), max(risk_score)::int into n, v_at, v_s1
    from card_blocks where user_id = p_user and blocked_at > now() - make_interval(days => (v->>'cardDays')::int);
  v_out := array_append(v_out, risk_reason('card_blocked', n, jsonb_build_object('at', v_at, 'score', v_s1)));
`, '')],
  risk_limits: [m100, (t) => t.replace(`"card_elevated": [20], "card_blocked": [30, 50, 60],
                      "unpaid": [20, 45], "not_sent": [15, 30], "disputes": [15, 30], "dispute_open": [10], "negative": [5, 10, 20],`,
    `"card_elevated": [20], "unpaid": [20, 45],
                      "not_sent": [15, 30], "disputes": [15, 30], "dispute_open": [10], "negative": [5, 10, 20],`)],
};
for (const [name, [from, back]] of Object.entries(undo)) {
  const was = fnText(from, name), now = fnText(m147, name);
  ok(`copies: ${name} is the one before with only the blocks added`, !!now && now !== was && back(now) === was, `${back(now ?? '')}\n---\n${was}`);
}

// ---- the numbers: the database's are the words', and they do what they say
const limits = JSON.parse(read(MIG + files.find((f) => f.includes('000186_scam_warnings'))).match(/select '(\{"levels"[^']+\})'::jsonb/)[1]);
ok('limits: as risk_limits() has them now', JSON.stringify(limits) === JSON.stringify(RISK_LIMITS), JSON.stringify(limits));
ok('limits: each card 30, 50 for two, 60 for three or more', riskPoints('card_blocked', 1) === 30 && riskPoints('card_blocked', 2) === 50
  && riskPoints('card_blocked', 3) === 60 && riskPoints('card_blocked', 12) === 60);
ok('limits: one card alone is elevated; two on a new account, or three, are high (and so in the queue)',
  riskLevel(riskScore([{ key: 'card_blocked', count: 1 }])) === 'elevated' && riskLevel(riskScore([{ key: 'card_blocked', count: 2 }])) === 'elevated'
  && riskLevel(riskScore([{ key: 'card_blocked', count: 2 }, { key: 'new', count: 1 }])) === 'high' && riskLevel(riskScore([{ key: 'card_blocked', count: 3 }])) === 'high');
const kept = JSON.parse(/select '(\{"keepDays"[^']+\})'::jsonb/.exec(m147)?.[1] ?? '{}');
ok("limits: kept 2 years; only Radar's default rule and its other rules (never Adaptive Acceptance)", kept.keepDays === 730
  && JSON.stringify(kept.reasons) === '["highest_risk_level","rule"]' && !m147.includes("reason in ('low_probability_of_authorization'")
  && m147.includes("reason text not null check (reason in ('highest_risk_level', 'rule'))"), JSON.stringify(kept));
const cs = read('api/src/Tyrebiter.Api/Services/CardBlocks.cs');
ok("limits: the API's are the database's", /public static readonly string\[\] Reasons = \["highest_risk_level", "rule"\];/.test(cs) && /c is \{ Type: "blocked" \}/.test(cs));
ok('limits: the card ratings it keeps are the ones payment cards keep', m147.includes("risk text check (risk is null or risk in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown'))")
  && m130.includes("risk text check (risk is null or risk in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown'))"));

// ---- the words: each reason, why Stripe blocked one, never the agent model's
ok('words: the reason, by the cards tried', riskReasonLine({ key: 'card_blocked', count: 1 }) === 'Stripe blocked a payment as too risky on a card they tried'
  && riskReasonLine({ key: 'card_blocked', count: 3 }) === 'Stripe blocked payments as too risky on 3 cards they tried');
ok("words: how it's worked out says so, and still says Stripe's rating", RISK_PAGE.howLines[1].includes("Stripe's rating of a card payment for 90 days, as does a card Stripe blocked a payment on (each card once)"));
ok('words: why each was blocked', MEMBER_PAGE.blockedWhy('highest_risk_level', 93) === 'Stripe rated it highest risk (score 93)'
  && MEMBER_PAGE.blockedWhy('highest_risk_level', null) === 'Stripe rated it highest risk' && MEMBER_PAGE.blockedWhy('rule', 8) === "One of Stripe's fraud rules blocked it"
  && MEMBER_PAGE.blockedWhy('whatever') === 'Stripe blocked it');
const AGENT = /\bvehicles?\b|\btrucks?\b|premium|all-in|hammer|deposit|depot|consultant|auction estimate/i;
const said = JSON.stringify([MEMBER_PAGE.cardBlocks, MEMBER_PAGE.cardBlocksLead, riskReasonLine({ key: 'card_blocked', count: 2 }), MEMBER_PAGE.blockedWhy('rule')]);
ok("words: never the agent model's", !AGENT.test(said) && !/\blots?\b/i.test(said), said.match(AGENT)?.[0]);

// ---- the API keeps one wherever a failed card payment is heard of, asks Stripe once, and our team sees them
const api = (p) => read(`api/src/Tyrebiter.Api/${p}`);
ok("api: Stripe's message that a payment failed", /case "payment_intent\.payment_failed":[\s\S]*?await CardBlocks\.RecordAsync\(db, payments, obj, ctx\.RequestAborted\);\s*break;/.test(api('Endpoints/StripeWebhook.cs')));
ok("api: matching with Stripe, for the last few hours, kept once whoever gets there first", api('Services/StripeMatching.cs').includes('public static readonly string[] FailedEvents = ["payment_intent.payment_failed"];')
  && api('Services/StripeMatching.cs').includes('await CardBlocks.RecordAsync(db, payments, intent, cancel)') && api('Services/StripeMatching.cs').includes('TimeSpan.FromHours(3)'));
ok('api: Stripe is asked only about an attempt not kept already', cs.indexOf('"select card_block_known($1)::text"') > 0 && cs.indexOf('"select card_block_known($1)::text"') < cs.indexOf('await payments.ChargeAsync(charge)'));
ok("api: the member's page carries them", api('Endpoints/AdminEndpoints.Patterns.cs').includes("'card_blocks', admin_member_card_blocks($1::uuid)"));
ok('api: the clock tidies them', /Due\("card_blocks_prune", 5, 20\)[\s\S]{0,200}CountAsync\("card_blocks_prune"\)/.test(api('Services/Clock.cs')));

// ---- never a member's: the table and keeping one are the server's
ok("members: the table and its functions are the server's", m147.includes('revoke all on public.card_blocks from public, anon, authenticated;')
  && /'public\.card_block\(jsonb\)'/.test(m147) && /'public\.card_block_known\(text\)'/.test(m147) && /'public\.card_blocks_prune\(\)'/.test(m147)
  && !/create policy[^;]*card_blocks/.test(m147));

// ---- Privacy and Help say so
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('privacy: what Stripe tells us when it blocks one', (privacy['What we collect'] || '').includes('If its fraud checks block a card payment to us as too risky, it tells us the same about the card tried, and why.'));
ok('privacy: the cards it blocked a payment on link accounts', (privacy['Linked accounts'] || '').includes("the cards used to pay us or saved to pay with (by our payment provider's code for each), and those it blocked a payment on"));
ok('privacy: and count in the risk score', (privacy['Risk scores'] || '').includes('the cards those checks blocked a payment of theirs on as too risky'));
ok("privacy: Stripe's block is a decision made by a program alone, and counts in the risk score", (privacy['Decisions made with computer programs'] || '')
  .includes("our payment provider's fraud checks decline a card payment they rate as too risky (it isn't charged, and each one counts in the risk score: see Risk scores)"));
ok('privacy: kept 2 years, as the database keeps them', kept.keepDays === 365 * 2 && (privacy['How long we keep it'] || '')
  .includes('A card payment our payment provider blocked as too risky is kept for 2 years, and deleted with the account unless we closed it first.'));
const balanceHelp = MARKET_HELP.find(([id]) => id === 'h-balance')?.[2] ?? [];
const declined = balanceHelp.find(([q]) => q === 'My card was declined. What can I do?')?.[1] ?? '';
ok("help: what to do when a card's declined, without saying how the checks work", /declined by your bank, or by our payment provider's fraud checks/.test(declined)
  && /another card in your own name/.test(declined) && /PayID or bank transfer/.test(declined) && /contact us/.test(declined)
  && !/score|highest|rule|Radar/i.test(declined), declined);

console.log(`cardblocks: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
