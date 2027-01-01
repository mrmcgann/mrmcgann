// Reviews & advice (build 18; migration 168; src/lib/articles.ts; docs/legal-basis.md section 122). This holds the sections,
// limits and refusals to the migration's, how a piece is described (who wrote it, whose it is, who paid for it), and the
// guides we start with: every one reads, links only where it should, and says what the engine and the register say.
import fs from 'node:fs';
import * as A from '../../src/lib/articles.ts';
import { errorWords } from '../../src/lib/errorWords.ts';
import { LATE_BID_MINUTES } from '../../src/lib/format.ts';
import { FELL_THROUGH_LIMITS } from '../../src/lib/fellThrough.ts';
import { excludesRights } from '../../src/lib/listingWords.ts';
import { TRANSFER_RULES } from '../../src/lib/transfer.ts';
import { readingSitemap } from '../../src/lib/sitemap.ts';
import { staffCanDo, staffCanOpen } from '../../src/lib/staffRoles.ts';
import { ACTION_WORDS } from '../../src/lib/adminActions.ts';
import { FLAVOURS } from '../../src/lib/appLooks.ts';
import { articleJsonLd } from '../../src/lib/seo.ts';
import { fnText, functionBefore, migration, withChanges, writtenAgain } from './copies.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const { sql } = migration('000168_reviews_new_cars');
const list = (t) => t.split(',').map((x) => x.trim().replaceAll("'", '')).filter(Boolean);

// ---------- the sections, topics and limits, the database's ----------
// ----- the functions it writes out again -----
{
  const before = '20261231000168_reviews_new_cars.sql';
  const want = withChanges('staff_page_roles', [['"newsletter": ["marketing"],', '"newsletter": ["marketing"],\n    "articles": ["marketing"], "new-cars": ["marketing", "sales"],']], before);
  ok('copies: staff_page_roles() is the one before with only these two pages', want === fnText(sql, 'staff_page_roles'), want?.slice(0, 200));
  const written = [...new Set([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((x) => x[1]))];
  same('copies: every function it writes out again is that one', written.filter((n) => functionBefore(n, before)), ['staff_page_roles']);
  // (migration 170 adds the last of the staff tools' pages: checks.test.mjs holds its copy to this one)
  ok('copies: nothing after it changes that one again but migrations 170, 178, 179, 180 and 182 (or this test moves on with it)', writtenAgain(['staff_page_roles'], before).filter((f) => !/000(170|178|179|180|182)_/.test(f)).length === 0);
}
same('limits', JSON.parse(/select '(\{[^']*\})'::jsonb/.exec(fnText(sql, 'article_limits'))[1]), { ...A.ARTICLE_LIMITS });
same('sections, in the menu\'s order', list(/array\[([^\]]*)\]/.exec(fnText(sql, 'article_sections'))[1]), A.ARTICLE_SECTIONS.map((s) => s.key));
const topics = fnText(sql, 'article_topics');
for (const s of ['buying', 'selling']) same(`topics: ${s}`, list(new RegExp(`when '${s}' then array\\[([^\\]]*)\\]`).exec(topics)[1]), A.ARTICLE_TOPICS[s].map(([k]) => k));
ok('only advice has topics', A.ARTICLE_SECTIONS.every((s) => A.isAdvice(s.key) === !!A.ARTICLE_TOPICS[s.key]));
same('who paid: the same three', list(/money in \(([^)]*)\)/.exec(sql)[1]), A.ARTICLE_MONEY.map(([k]) => k));
const raised = (code) => [...new Set([...sql.matchAll(new RegExp(`raise exception '(${code}:(?:[^']|'')*)'`, 'g'))].map((m) => errorWords(m[1].replaceAll("''", "'")).text))].sort();
same('refusals: an article\'s, every one word for word', raised('article'), [...new Set(Object.values(A.ARTICLE_ERRORS))].sort());
same('refusals: a publisher\'s, every one word for word', raised('article_feed'), Object.values(A.FEED_ERRORS).sort());
ok('refusals: their limits are the limits', A.ARTICLE_ERRORS.title.includes(`${A.ARTICLE_LIMITS.titleMin} to ${A.ARTICLE_LIMITS.titleMax}`) && A.ARTICLE_ERRORS.standfirstLong.includes(`${A.ARTICLE_LIMITS.standfirstMax}`)
  && A.ARTICLE_ERRORS.long.includes(A.ARTICLE_LIMITS.sourceMax.toLocaleString('en-AU')) && A.ARTICLE_ERRORS.standfirst.includes(`${A.ARTICLE_LIMITS.standfirstMin}`)
  && A.FEED_ERRORS.agreement.includes(`${A.ARTICLE_LIMITS.agreementMin} to ${A.ARTICLE_LIMITS.agreementMax}`) && A.FEED_ERRORS.name.includes(`2 to ${A.ARTICLE_LIMITS.nameMax}`));

// ---------- how one's described ----------
const ours = { section: 'reviews', title: 'Bilby Outback review', slug: 'bilby-outback-review', words: 1100, author: 'Jo Marsh', author_role: 'Road tester', published_at: '2026-12-29T22:00:00Z' };
same('addresses', [A.READING, A.sectionHref('buying'), A.articleHref(ours)], ['/reviews-advice', '/reviews-advice/buying', '/reviews-advice/reviews/bilby-outback-review']);
same('days, by Brisbane\'s', [A.articleDay('2026-12-29T22:00:00Z'), A.articleDay('2026-12-30'), A.articleDay(null), A.articleDay('x')], ['30 December 2026', '30 December 2026', '', '']);
same('how long it takes to read', [A.readMinutes(1100), A.readMinutes(10), A.readMinutes(0), A.readMinutes(330)], [5, 1, 1, 2]);
same('a card\'s line: who wrote it, whose it is, or what it is and how long', [A.articleLine(ours), A.articleLine({ ...ours, publisher: 'Sample Motoring' }), A.articleLine({ ...ours, author: undefined }), A.articleLine({ section: 'buying', words: 700, author: 'The Tyrebiter team' })],
  ['Jo Marsh', 'Jo Marsh, Sample Motoring', 'Review', 'Buying guide, 3 min read']);
same('an ad says so before anything else', A.articleLine({ ...ours, paid_by: 'Bilby Motors' }), 'Paid for by Bilby Motors');
same('who wrote it', [A.articleByline(ours), A.articleByline({ ...ours, publisher: 'Sample Motoring' }), A.articleByline({})], ['By Jo Marsh, Road tester', 'By Jo Marsh, Road tester, Sample Motoring', '']);
same('when: published, changed on another day, and an advice piece\'s facts checked', [
  A.articleDates({ ...ours, changed_at: '2026-12-30T01:00:00Z' }), A.articleDates({ ...ours, changed_at: '2027-01-04T01:00:00Z' }),
  A.articleDates({ section: 'selling', published_at: '2026-12-29T22:00:00Z', checked_on: '2026-12-30' }), A.articleDates({ ...ours, checked_on: '2026-12-30' })],
  [['30 December 2026'], ['30 December 2026', 'Updated 4 January 2027'], ['30 December 2026', 'Facts checked 30 December 2026'], ['30 December 2026']]);
same('how many', [A.articleCount(1), A.articleCount(1234)], ['1 article', '1,234 articles']);
ok('what money bought is said in words anyone would', /\bad\b/.test(A.ARTICLE_PAGE.paid) && /paid us/.test(A.ARTICLE_PAGE.paid) && /no say/.test(A.ARTICLE_PAGE.lent));

// ---------- whose they are, and what search engines are told ----------
ok('a publisher\'s is never read without its permission written down', /agreement text not null/.test(sql) && /char_length\(agreement\) between 10 and 500/.test(sql));
ok('and everything of theirs goes when it ends', /delete from articles where feed_id = p_id/.test(fnText(sql, 'admin_article_feed_end')) && /TidyAsync\(\[\.\. \(ended\["pictures"\]/.test(read('api/src/Tyrebiter.Api/Endpoints/AdminEndpoints.Articles.cs')));
ok('one that says it was paid for waits, and says so before it goes up', /not coalesce\(\(p->>'hold'\)::boolean, false\)/.test(fnText(sql, 'article_feed_put')) && /a\.flagged and a\.money is null/.test(fnText(sql, 'admin_article_do')));
ok('a review of ours is by someone who drove it, and every one of ours says who paid', /p_section = 'reviews' and not p_driven/.test(fnText(sql, 'article_ready')) && /p_money is null/.test(fnText(sql, 'article_ready')));
ok('the sitemap has ours only', /feed_id is null/.test(fnText(sql, 'articles_sitemap')));
same('the sitemap', readingSitemap({ listings: [], stores: [], reading: { sections: ['reviews', 'buying'], articles: [{ section: 'buying', slug: 'car-buying-checklist', at: '2026-12-30T00:00:00Z' }] } }, 'https://t').map((e) => e.url),
  ['https://t/reviews-advice', 'https://t/reviews-advice/reviews', 'https://t/reviews-advice/buying', 'https://t/reviews-advice/buying/car-buying-checklist']);
ok('and nothing while there\'s nothing to read', readingSitemap({ listings: [], stores: [], reading: { sections: [], articles: [] } }, 'https://t').length === 0);
ok('who writes them', staffCanOpen(['marketing'], '/admin/articles') && ['article-save', 'article-do', 'article-feed-save', 'article-feed-end', 'article-picture', 'article-starters'].every((a) => staffCanDo(['marketing'], a) && !staffCanDo(['finance'], a)));
ok('what our team\'s told once it\'s done', ['articleSaved', 'articlePublished', 'articleDown', 'articleChecked', 'articleDeleted', 'startersMany', 'feedSaved', 'feedEndedMany', 'feedReadMany', 'newCarsSaved'].every((k) => typeof ACTION_WORDS[k] === 'string'));

// ---------- a piece without a picture ----------
ok('one of our own drawings on one of our own colours, the same wherever it\'s shown', A.ARTICLE_ART.length === 8 && A.ARTICLE_ART.every(([art, colour]) => (art === 'car' || new RegExp(`case \\('${art}'\\)`).test(read('web/src/app/shared/car-art.ts'))) && colour in FLAVOURS)
  && JSON.stringify(A.articleArt(9)) === JSON.stringify(A.ARTICLE_ART[1]) && A.ARTICLE_ART.includes(A.articleArt(0)) && A.ARTICLE_ART.includes(A.articleArt(NaN)), A.ARTICLE_ART);
ok('search engines: whose it is, who wrote it, and when it changed', (() => {
  const d = articleJsonLd({ title: 'T', standfirst: 'S', author: 'Jo Marsh', section: 'news', published_at: '2026-12-30T00:00:00Z', picture: { url: '/media/articles/a.jpg' } }, 'https://t/x', 'https://t');
  return d['@type'] === 'NewsArticle' && d.author['@type'] === 'Person' && d.publisher.name === 'Tyrebiter' && d.image[0] === 'https://t/media/articles/a.jpg' && d.dateModified === d.datePublished
    && articleJsonLd({ title: 'T', publisher: 'Sample Motoring', section: 'reviews', published_at: 'x' }, 'u', 's').publisher.name === 'Sample Motoring';
})());

// ---------- the guides we start with ----------
const dir = 'api/src/Tyrebiter.Api/Guides/';
const guides = fs.readdirSync(new URL(`../../${dir}`, import.meta.url)).filter((f) => f.endsWith('.md')).sort().map((f) => {
  const [head, text] = read(dir + f).replace(/^---\n/, '').split('\n---\n');
  return { f, text, ...Object.fromEntries(head.split('\n').map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()])) };
});
const slugs = new Set(guides.map((g) => `${A.READING}/${g.section}/${g.slug}`));
ok('there are enough to open with, in every topic', guides.length >= 18 && Object.entries(A.ARTICLE_TOPICS).every(([s, ts]) => ts.every(([t]) => guides.some((g) => g.section === s && g.topic === t))),
  Object.entries(A.ARTICLE_TOPICS).flatMap(([s, ts]) => ts.filter(([t]) => !guides.some((g) => g.section === s && g.topic === t)).map(([t]) => `${s}/${t}`)));
for (const g of guides) {
  ok(`${g.f}: its title, line and address are as they have to be`, g.title.length >= A.ARTICLE_LIMITS.titleMin && g.title.length <= A.ARTICLE_LIMITS.titleMax && g.standfirst.length >= A.ARTICLE_LIMITS.standfirstMin
    && g.standfirst.length <= A.ARTICLE_LIMITS.standfirstMax && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(g.slug) && /^\d{4}-\d{2}-\d{2}$/.test(g.checked));
  const links = [...g.text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map((m) => m[1]);
  const bad = links.filter((l) => (l.startsWith(`${A.READING}/`) ? !slugs.has(l) : l.startsWith('/') ? !['/value-my-car', '/new-cars', '/dealers', '/help', '/sell'].includes(l)
    : !/^https:\/\/([a-z0-9.-]+\.)?(gov\.au)(\/|$)/.test(l)));
  ok(`${g.f}: links only to our own pages and to governments'`, bad.length === 0, bad);
  ok(`${g.f}: plain words, and nobody else's name`, !/—|utiliz|leverag|\bvehicle's condition\b/.test(g.text) && !new RegExp(['Trade', 'Me'].join(' '), 'i').test(g.text) && g.text.split(/\s+/).length > 200);
}
ok('each guide has its own address', slugs.size === guides.length);
const guide = (slug) => guides.find((g) => g.slug === slug);
const states = Object.keys(TRANSFER_RULES);
const buy = guide('putting-it-in-your-name').text, sell = guide('the-paperwork-when-youve-sold-it').text;
const linksIn = (slug) => new Set([...guide(slug).text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]));
const LINKS = { buy: linksIn('putting-it-in-your-name'), sell: linksIn('the-paperwork-when-youve-sold-it'), home: linksIn('getting-it-home') };
// (Victoria's for any sale, not an auction house's)
const buyers = (s) => (s === 'VIC' ? 'https://www.vicroads.vic.gov.au/buy-sell-transfer/buying-car/buying-vehicle' : TRANSFER_RULES[s].buyerUrl);
ok('transfers: the buyer\'s page in every state', states.every((s) => LINKS.buy.has(buyers(s))), states.filter((s) => !LINKS.buy.has(buyers(s))));
ok('transfers: the seller\'s page in every state', states.every((s) => LINKS.sell.has(TRANSFER_RULES[s].sellerUrl)), states.filter((s) => !LINKS.sell.has(TRANSFER_RULES[s].sellerUrl)));
ok('permits: every state\'s own page', states.every((s) => LINKS.home.has(TRANSFER_RULES[s].permitUrl)), states.filter((s) => !LINKS.home.has(TRANSFER_RULES[s].permitUrl)));
const names = { QLD: 'Queensland', NSW: 'New South Wales', VIC: 'Victoria', WA: 'Western Australia', SA: 'South Australia', TAS: 'Tasmania', ACT: 'Australian Capital Territory', NT: 'Northern Territory' };
const days = (text, s) => [...(new RegExp(`\\*\\*${names[s]}:\\*\\*([^\\n]*)`).exec(text)?.[1].matchAll(/within (\d+) days/g) ?? [])].map((m) => m[1]);
ok('transfers: the days each state allows, as our own transfer rules have them', states.every((s) => days(buy, s).every((d) => TRANSFER_RULES[s].buyer.includes(`${d} days`)) && days(sell, s).every((d) => TRANSFER_RULES[s].seller.includes(`${d} days`))
  && days(buy, s).length === (TRANSFER_RULES[s].buyer.match(/\d+ days/g) || []).length && days(sell, s).length === (TRANSFER_RULES[s].seller.match(/\d+ days/g) || []).length), states.map((s) => [s, days(buy, s), days(sell, s)]));
ok('bidding: a late bid adds what it does', guide('bidding-at-auction').text.includes(`A bid in the last ${LATE_BID_MINUTES} minutes adds ${LATE_BID_MINUTES} more`));
ok('a sale that falls through: how long the buyer has', guide('getting-paid-safely').text.includes(`if they don't answer in ${FELL_THROUGH_LIMITS.answerDays} days`), JSON.stringify(FELL_THROUGH_LIMITS));
ok('only the business guide says what never to write, and says never to', guides.filter((g) => excludesRights(g.text)).every((g) => ['selling-as-a-business', 'writing-a-listing-people-trust'].includes(g.slug)) && /So never write:/.test(guide('selling-as-a-business').text)
  && /leave out "as is", "no refunds" and "no warranty"/.test(guide('writing-a-listing-people-trust').text), guides.filter((g) => excludesRights(g.text)).map((g) => g.slug));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
