// Photos at the size they're shown, the way the reference site serves its photos (src/lib/photoSizes.ts; Fastly's Image Optimizer in
// infra/fastly.tf; register section 99): which addresses are resized and at which widths, the edge keeping the same
// widths and paths, the shield seeing the address as the visitor sent it, the visitor's own address and place set only
// where they reach Fastly, the email cards' photos, and every listing photo and store picture on the new website drawn
// through the photo directive.
import fs from 'fs';
import * as P from '../../src/lib/photoSizes.ts';
import { mailHtmlFor } from '../../src/lib/outboxWords.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const photo = 'https://tyrebiter.com.au/media/lot-photos/10716/f4a073ca.jpg';

// the widths, smallest first, and the smallest that covers a space
ok('widths: seven, smallest first', eq([...P.PHOTO_WIDTHS], [160, 320, 480, 640, 960, 1280, 1920]));
ok('a width covers the space', P.photoWidth(1) === 160 && P.photoWidth(160) === 160 && P.photoWidth(161) === 320 && P.photoWidth(1000) === 1280
  && P.photoWidth(1920) === 1920 && P.photoWidth(5000) === 1920 && P.photoWidth(0) === 160 && P.photoWidth(NaN) === 160);
ok('a space taller than a 4:3 photo needs a wider one', P.photoPixels(300, 300) === 400 && P.photoPixels(400, 300) === 400 && P.photoPixels(0, 90) === 120
  && P.photoPixels(-5, -5) === 0 && P.photoPixels(NaN, 30) === 40);

// what's resized: a listing photo or a store's picture on our media route, a JPEG, PNG or WebP, by its own address
for (const url of [photo, '/media/lot-photos/1/a.jpeg', 'https://tyrebiter.com.au/media/store-images/3/logo.PNG', 'http://localhost:4000/media/lot-photos/1/a.webp', '/media/articles/1f0c.jpg'])
  ok(`resized: ${url}`, P.resizablePhoto(url) && P.sizedPhoto(url, 300) === `${url}?width=320`);
// never a spin's pictures or the inside (drawn at their own size), an advert, a GIF, an address with a query, another
// site, development's storage, or a space of nothing
for (const url of ['https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg', 'https://tyrebiter.com.au/media/lot-photos/insides/7c4e/large.jpg',
  'https://tyrebiter.com.au/media/ad-banners/x.jpg', 'https://tyrebiter.com.au/media/ad-banners/videos/v.mp4', 'https://tyrebiter.com.au/media/lot-photos/1/a.gif',
  `${photo}?width=320`, `${photo}#x`, 'https://photos.example/lot-photos/1/a.jpg', 'http://127.0.0.1:54321/storage/v1/object/public/lot-photos/1/a.jpg',
  'https://tyrebiter.com.au/media/lot-photos/1/a b.jpg', 'https://tyrebiter.com.au/lot-photos/1/a.jpg', 'javascript:alert(1)//media/lot-photos/1/a.jpg'])
  ok(`as it is: ${url}`, !P.resizablePhoto(url) && P.sizedPhoto(url, 300) === url && P.photoSrcset(url) === null);
ok('no space, as it is', P.sizedPhoto(photo, 0) === photo && P.sizedPhoto(photo, -1) === photo && P.sizedPhoto(null, 300) === null && P.sizedPhoto('', 300) === null);
ok('srcset: every width', P.photoSrcset(photo) === P.PHOTO_WIDTHS.map((w) => `${photo}?width=${w} ${w}w`).join(', '));

// the edge (infra/fastly.tf): the same widths and paths, only for a width asked for, every other query dropped, and the
// optimizer's header never left to the visitor
const tf = read('infra/fastly.tf');
const widths = tf.match(/photo_widths = \[([^\]]+)\]/);
ok('the edge resizes at the same widths', widths && eq(widths[1].split(',').map((x) => Number(x.trim())), [...P.PHOTO_WIDTHS]), widths?.[1]);
ok('the edge resizes the same photos', tf.includes('"^/media/(?:lot-photos|store-images|articles)/(?!(?:spins|insides)/)[^?#]+\\.(?i:jpe?g|png|webp)\\z"')
  && P.PHOTO_RESIZABLE.source.includes('(?:lot-photos|store-images|articles)\\/(?!(?:spins|insides)\\/)') && P.PHOTO_RESIZABLE.source.endsWith('\\.(?:jpe?g|png|webp)$')
  && P.PHOTO_RESIZABLE.flags === 'i');
ok('the edge asks only for a width it keeps', tf.includes('req.url.qs ~ "(?:^|&)width=(${join("|", local.photo_widths)})(?:&|\\z)"')
  && tf.includes('set req.url = req.url.path + "?width=" + re.group.1;') && tf.includes('set req.http.X-Fastly-Imageopto-Api = "fastly";'));
ok('the edge drops any other query, and the header nobody else may set', (tf.match(/unset req\.http\.X-Fastly-Imageopto-Api;/g) || []).length === 2
  && (tf.match(/set req\.url = req\.url\.path;/g) || []).length === 2);
// the bucket's own address only on the request to Cloud Storage: the shield sees the address as the visitor sent it
ok('the bucket address goes to Cloud Storage only', !tf.includes('"media-path"') && tf.includes('if (req.backend.is_origin && req.url.path ~ "^/media/") {')
  && tf.includes('set bereq.url = regsub(req.url.path, "^/media/", "/${google_storage_bucket.media.name}/");')
  && /name {4}= "media-origin-miss"\n {4}type {4}= "miss"/.test(tf) && /name {4}= "media-origin-pass"\n {4}type {4}= "pass"/.test(tf));
// the visitor's address and place only where they reach Fastly (at the shield, client.ip is the edge POP)
ok('the visitor is the first POP\'s', tf.includes('statement = "req.url.path !~ \\"^/media/\\" && fastly.ff.visits_this_service == 0"')
  && ['client-ip', 'geo-country', 'geo-region'].every((h) => new RegExp(`name {14}= "${h}"[\\s\\S]{0,240}request_condition = "from-visitor"`).test(tf)));
ok('the optimizer needs a shield', tf.includes('condition     = !var.fastly_image_optimizer || var.fastly_shield != ""') && tf.includes('image_optimizer    = var.fastly_image_optimizer')
  && tf.includes('upscale       = false') && tf.includes('allow_video   = false'));
const vars = read('infra/variables.tf');
ok('Sydney shields, and the optimizer is on', /variable "fastly_shield" \{[\s\S]*?default {5}= "sydney-au"/.test(vars) && /variable "fastly_image_optimizer" \{[\s\S]*?default {5}= true/.test(vars));

// the email cards' photos at twice the 120 pixels they're shown at
const b = { siteUrl: 'https://tyrebiter.com.au', legalName: 'Tyrebiter Pty Ltd', abn: '', address: '', phone: '' };
const html = mailHtmlFor(b, 'Listings you might like', 'Here they are.\n\nThat\'s all.', 'https://tyrebiter.com.au/', 'See more', undefined, [
  { href: '/lot/1', img: photo, title: 'A', line: '' }, { href: '/lot/2', img: 'https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg', title: 'B', line: '' }]);
ok('an email card\'s photo at 320 wide', html.includes(`src="${photo}?width=320"`) && html.includes('src="https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg"'));

// the new website: every listing photo and store picture through the photo directive (adverts, QR codes, a photo
// search's own picture and a spin's frames are drawn as they are)
const pages = ['web/src/app/shared/lot-card.ts', 'web/src/app/shared/gallery.ts', 'web/src/app/shared/spot-parts.ts', 'web/src/app/shared/list-photos.ts',
  'web/src/app/shared/store-promos.ts', 'web/src/app/shared/dealer-box.ts', 'web/src/app/shared/listing-offer.ts', 'web/src/app/pages/dealer/offer-form.ts',
  'web/src/app/pages/dealer/offer-listings.ts', 'web/src/app/shared/chat-thread.ts', 'web/src/app/shared/chat-card.ts',
  'web/src/app/pages/compare.ts', 'web/src/app/pages/store.ts', 'web/src/app/pages/lot.ts', 'web/src/app/pages/stores.ts', 'web/src/app/pages/dealers.ts',
  'web/src/app/pages/member/watchlist.ts', 'web/src/app/pages/member/store.ts', 'web/src/app/pages/member/chats.ts', 'web/src/app/pages/admin/listing.ts',
  'web/src/app/pages/admin/listing-checks.ts', 'web/src/app/pages/dealer/offers.ts', 'web/src/app/pages/dealer/spins.ts', 'web/src/app/pages/dealer/parts.ts',
  'web/src/app/pages/dealer/top-picks.ts', 'web/src/app/pages/dealer/inbox.ts', 'web/src/app/pages/dealer/spin-spots.ts'];
for (const f of pages) {
  const s = read(f);
  const imgs = s.match(/<img [^>]*>/g) || [];
  ok(`${f}: its photos at their size`, imgs.length > 0 && imgs.every((t) => t.includes('[tbPhoto]=')) && /imports: \[[^\]]*\bPhoto\b/.test(s), imgs.filter((t) => !t.includes('[tbPhoto]=')));
}
// sizes start with "auto" only on a lazy photo (the browser measures it), never on one loaded straight away
for (const f of pages) {
  for (const t of read(f).match(/<img [^>]*>/g) || []) {
    const auto = /photoSizes="auto,/.test(t);
    if (auto) ok(`${f}: "auto" only when lazy`, /loading="lazy"/.test(t), t);
  }
}
// /media/ is the photo bucket's at the edge: the website's own files (its fonts) are built somewhere else, or they'd never load
const angular = JSON.parse(read('web/angular.json'));
ok("the website's fonts aren't under /media/", angular.projects.web.architect.build.options.outputPath?.media === 'fonts', angular.projects.web.architect.build.options.outputPath);
const directive = read('web/src/app/shared/photo.ts');
ok('the directive: srcset and sizes only when it can be resized', directive.includes("selector: 'img[tbPhoto]'") && directive.includes('photoSrcset(this.tbPhoto())')
  && directive.includes('(this.srcset() ? this.photoSizes() : null)') && directive.includes('sizedPhoto(this.tbPhoto(), px ? Number(px[1]) * 2 : 960)'));

console.log(`photo sizes: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
