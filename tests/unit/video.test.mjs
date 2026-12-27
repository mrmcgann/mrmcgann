// A listing's video, the reference site's way (migration 124; src/lib/listingVideo.ts; register section 72): a YouTube video by
// its link, kept as its id, played from YouTube's privacy-enhanced player once a buyer presses Play. The links a seller
// pastes, the addresses written from the id, the rule on parts, the database's checks word for word, the page's policy
// framing only YouTube's player, and the copy saying so.
import fs from 'fs';
import * as V from '../../src/lib/listingVideo.ts';
import { contentSecurityPolicy } from '../../src/lib/webSecurity.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m124 = read('supabase/migrations/20261231000124_listing_video.sql');

// the links a seller pastes: YouTube's Share button, the page's address, a Short, the player, the id (the reference site's key code)
const ID = 'dQw4w9WgXcQ';
for (const link of [ID, `v=${ID}`, `https://youtu.be/${ID}`, `youtu.be/${ID}?si=abc123`, `https://www.youtube.com/watch?v=${ID}`,
  `https://www.youtube.com/watch?v=${ID}&t=42s`, `youtube.com/watch?v=${ID}`, `www.youtube.com/watch?feature=share&v=${ID}`,
  `https://m.youtube.com/watch?v=${ID}`, `https://music.youtube.com/watch?v=${ID}`, `https://www.youtube.com/shorts/${ID}`,
  `https://youtube.com/shorts/${ID}?feature=share`, `https://www.youtube.com/embed/${ID}`, `https://www.youtube-nocookie.com/embed/${ID}?rel=0`,
  `https://www.youtube.com/live/${ID}`, `http://www.youtube.com/v/${ID}`, `  https://youtu.be/${ID}/  `, `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`]) {
  ok(`a YouTube link is read: ${link}`, V.youtubeId(link) === ID, V.youtubeId(link));
}
// anything else isn't a video of ours to play
for (const bad of ['', '   ', null, undefined, 'hello', 'dQw4w9WgXc', 'dQw4w9WgXcQQ', 'https://vimeo.com/123456789',
  `https://evil.example/watch?v=${ID}`, `https://youtube.com.evil.example/watch?v=${ID}`, `https://www.youtube.com/watch?v=short`,
  'https://www.youtube.com/@tyrebiter', `https://www.youtube.com/playlist?list=${ID}`, `javascript:alert(1)//youtu.be/${ID}`,
  `ftp://youtu.be/${ID}`, `https://youtu.be/${ID}/extra`, `https://www.youtube.com/watch/${ID}`, 'x'.repeat(301), `data:text/html,${ID}`]) {
  ok(`not a YouTube video: ${String(bad).slice(0, 60)}`, V.youtubeId(bad) === null, V.youtubeId(bad));
}

// only the id is kept, and every address is written from it: the page on YouTube, and the privacy-enhanced player
ok('the video on YouTube', V.youtubeWatch(ID) === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
ok('the player: privacy-enhanced, playing once asked', V.youtubeEmbed(ID) === 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1'
  && V.youtubeEmbed(ID).startsWith(V.VIDEO_ORIGIN + '/'));
ok("who can add one: a vehicle's any seller; a part's only a business with a store", V.videoOpen(false, false) && V.videoOpen(true, true) && !V.videoOpen(true, false));

// the page frames YouTube's player and nothing else, on every page (one opened from another keeps its first policy)
const csp = contentSecurityPolicy([], { https: true });
ok("the website's policy frames only YouTube's privacy-enhanced player", csp.includes(`frame-src ${V.VIDEO_ORIGIN};`) && !/frame-src[^;]*\*/.test(csp)
  && csp.includes("frame-ancestors 'none'"), csp);

// the database's rules, word for word
ok("the database keeps the id as the website reads it", m124.includes(`check (youtube ~ '${V.VIDEO_RX.id}')`));
ok("the database counts it as one of a listing's photos and videos", /lot_media_count[\s\S]*youtube is not null/.test(m124));
ok('a car part or car stereo: a business with a store on show', /parts_categories\(\)[\s\S]*store_live\(st\)/.test(m124)
  && m124.includes("listing_video:only a business with a store can add a video to a car part or car stereo listing"));
ok('the database says how many photos and videos a listing can have', m124.includes('listing_video:a listing can have % photos and videos in all: remove a photo to add a video'));
ok("words a member reads say the same as the website's", V.VIDEO_WORDS.noRoom(10) === 'A listing can have 10 photos and videos in all: remove a photo to add a video.');

// what the API refuses with is the website's, and the refusals pass through in words
const errorWords = read('src/lib/errorWords.ts');
ok("the database's refusals pass through in words", /"listing_video"/.test(errorWords));
ok('the API reads the patterns and words from shared.json', /video/.test(read('api/tools/export-shared.mjs')) && fs.existsSync(new URL('../../api/src/Tyrebiter.Api/Words/ListingVideo.cs', import.meta.url)));

// the copy: Help says how to add one, Privacy what YouTube gets once someone presses Play
const legal = read('src/content/marketplace.ts');
const { MARKET_HELP, MARKET_PRIVACY } = await import('../../src/content/marketplace.ts');
const answers = Object.fromEntries(MARKET_HELP.flatMap(([, , qs]) => qs));
ok('help: adding a video', /YouTube/.test(answers['How do I add a video to my listing?'] ?? '') && /Public or Unlisted/.test(answers['How do I add a video to my listing?'] ?? ''));
ok("help: playing one, and what YouTube gets", /press Play/.test(answers['Why does a video play from YouTube?'] ?? ''));
const privacy = Object.fromEntries(MARKET_PRIVACY);
ok('privacy: a seller\'s video plays from YouTube, and nothing loads until Play', /YouTube/.test(privacy['Videos'] ?? '') && /until you press Play/.test(privacy['Videos'] ?? '')
  && /Google's privacy policy \(policies\.google\.com\/privacy\)/.test(privacy['Videos'] ?? ''));
ok('the seller terms already say a video is of the item', legal.includes('The photos and video are of this item.'));

console.log(`video: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
