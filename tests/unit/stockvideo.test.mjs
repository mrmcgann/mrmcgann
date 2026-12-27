// A listing's video from stock files and dealer software (migration 126; src/lib/stockFile.ts, src/lib/partnerApi.ts):
// the Video column by the reference site's and dealer software's names, the words for what only partly went in, the partner API's
// field, the database's copies held to the functions they replace, and the API checking with YouTube before it's kept.
import fs from 'fs';
import * as S from '../../src/lib/stockFile.ts';
import * as P from '../../src/lib/partnerApi.ts';
import { MARKET_HELP } from '../../src/content/marketplace.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.error(`FAIL ${name}`, detail ?? ''); } };
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const m91 = read('supabase/migrations/20261231000091_bulk_parts.sql');
const m124 = read('supabase/migrations/20261231000124_listing_video.sql');
const m126 = read('supabase/migrations/20261231000126_stock_video.sql');
const fn = (src, name) => {
  const start = src.indexOf(`create or replace function public.${name}(`);
  return start < 0 ? '' : src.slice(start, src.indexOf('$$;', src.indexOf('$$', start) + 2) + 3);
};
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// the column: after the photos, by the names the reference site's bulk listing tool and dealer software give it
const keys = S.STOCK_COLUMNS.map((c) => c.key);
const col = S.STOCK_COLUMNS.find((c) => c.key === 'video');
ok('column: Video, after the photos', col?.head === 'Video' && keys.indexOf('video') === keys.indexOf('photos') + 1 && col.example === '' && !col.need, col);
ok("column: the reference site's youtube_video_key and Motorcentral's YouTube Video Id are its names", [col.head, ...col.names].map(norm).includes(norm('youtube_video_key'))
  && [col.head, ...col.names].map(norm).includes(norm('YouTube Video Id')), col.names);
ok('column: it says what an empty cell does, and that it counts as one of the photos and videos',
  /empty to take off a video your file put on \(one you added on Tyrebiter stays\)/.test(col.what) && /one of its photos and videos/.test(col.what), col.what);
ok('template: its column comes after the photos', S.stockTemplate().split('\r\n')[0].endsWith(',Photos,Video'));

// what only partly went in: each reason stock_video() gives, and the API's own (not YouTube's, can't play)
const sv = fn(m126, 'stock_video');
const whys = [...sv.matchAll(/'why', '([a-z]+)'/g)].map((m) => m[1]);
ok("words: one for each reason the database gives", whys.length === 3 && whys.every((w) => typeof S.STOCK_WORDS.video[w] === 'string'), whys);
ok("words: and for a link that isn't YouTube's, or a video that can't play on other sites", ['bad', 'cantPlay'].every((w) => typeof S.STOCK_WORDS.video[w] === 'string'));
ok("words: each says its video wasn't added (the rest of the row was)", Object.values(S.STOCK_WORDS.video).every((w) => w.startsWith("Its video wasn't added: ")));
const all = JSON.stringify([col, S.STOCK_WORDS.video, P.partnerFields().find((f) => f.key === 'video')]);
ok('words: never "vehicle", "Sign in" or "Join free"', !/\bvehicles?\b|\bsign in\b|join free/i.test(all));

// the partner API: the same field, sent empty to take it off; the reference says so
const field = P.partnerFields().find((f) => f.key === 'video');
ok('partner: video is a field, said of one listing', !!field && !/\b(rows?|columns?|cells?|file)\b/i.test(field.what) && /send it empty to take off one your software put on/.test(field.what), field);
ok('partner: leave it out to keep it', /Leave it out to keep the video it has/.test(field.what) && /video out to keep its video/.test(P.DEVELOPER_PAGE.stock[1]));
ok("partner: one listing's answer has its video", P.PARTNER_ENDPOINTS.some(([m, p, , what]) => m === 'GET' && p === '/api/partner/v1/stock/{stock_number}' && /photos and video/.test(what)));
const pe = read('api/src/Tyrebiter.Api/Endpoints/PartnerEndpoints.cs');
ok('partner: the API keeps an empty video (it takes one off), and drops any other empty field', pe.includes('if (said.Length > 0 || key == "video") cells[key] = said;'));

// the database: a server-only function, and the copies of what it replaces (one change each)
ok('database: stock_video() is the server\'s alone', m126.includes('revoke all on function public.stock_video(bigint, uuid, bigint, text) from public, anon, authenticated;')
  && m126.includes('grant execute on function public.stock_video(bigint, uuid, bigint, text) to service_role;') && !/security definer/.test(sv.split('\n')[1]));
ok('database: under the listing\'s media lock, as a photo is added', sv.includes("pg_advisory_xact_lock(hashtext('lot-media:' || p_lot))"));
ok("database: an empty cell takes off only the file's own", sv.includes('if l.youtube is null or l.youtube is distinct from l.stock_youtube then'));
ok("database: the file's photos make room for it, and a draft goes live once none are left to come in",
  sv.includes('v_gone := stock_photos_set(p_import, p_lot, l.stock_photo_urls);') && sv.includes('v_state := stock_publish(p_lot, p_import);'));
const lvs = fn(m124, 'listing_video_set'), lvs2 = fn(m126, 'listing_video_set');
const offCheck = "  -- one our team took off never goes back on (migration 126): a stock file would put it back every time\n"
  + "  if v_id is not null and v_id is not distinct from (select youtube_off from lot_private where lot_id = p_lot) then\n"
  + "    raise exception 'listing_video:our team took that video off this listing: add a different one';\n  end if;\n";
ok("database: listing_video_set() is migration 124's, refusing the one our team took off", lvs2 === lvs.replace(
  "    return jsonb_build_object('youtube', l.youtube);\n  end if;\n", "    return jsonb_build_object('youtube', l.youtube);\n  end if;\n" + offCheck) && lvs2 !== lvs);
const avo = fn(m124, 'admin_listing_video_off'), avo2 = fn(m126, 'admin_listing_video_off');
ok("database: admin_listing_video_off() is migration 124's, keeping which it took off", avo2 === avo.replace("  update lots set youtube = null where id = p_lot;\n",
  "  update lots set youtube = null where id = p_lot;\n  -- kept, so neither the seller nor their stock file puts it back on (migration 126)\n"
  + "  insert into lot_private (lot_id, youtube_off) values (p_lot, l.youtube)\n  on conflict (lot_id) do update set youtube_off = excluded.youtube_off;\n") && avo2 !== avo);
const doc = fn(m91, 'partner_stock_doc'), doc2 = fn(m126, 'partner_stock_doc');
ok("database: partner_stock_doc() is migration 91's, with its video's page on YouTube", doc2 === doc.replace("    'condition', l.condition,\n",
  "    'condition', l.condition,\n    'video', case when l.youtube is not null then 'https://www.youtube.com/watch?v=' || l.youtube end,\n") && doc2 !== doc);
ok('database: which our team took off is staff-only, beside what else we record about a listing', m126.includes('alter table public.lot_private add column if not exists youtube_off text;'));

// the API: read as List an item reads a link, asked of YouTube once a file, never a whole row left out for it
const stock = read('api/src/Tyrebiter.Api/Words/Stock.cs');
const imp = read('api/src/Tyrebiter.Api/Services/StockImport.cs');
ok("API: a row's video is read as a pasted link is", stock.includes('ListingVideo.YouTubeId(cell) is { } id ? new(id, false) : new(null, true)')
  && stock.includes('else if (key is "shipping" or "video") cells[key] = "";'));
ok('API: asked of YouTube once a file, as one added by hand is', imp.includes('if (!heard.TryGetValue(key, out var said)) heard[key] = said = await videos.CheckAsync(key, ct);')
  && imp.includes('Note(a, Stock.Words("video.cantPlay"));'));
ok('API: what it couldn\'t do is a note, never a row left out', imp.includes('Note(a, Stock.Words($"video.{Js.String(done?["why"])}"));') && imp.includes('["why"] = Stock.Words("video.bad"), ["note"] = true'));

// Help says so
const help = MARKET_HELP.flatMap(([, , items]) => items).map(([q, a]) => `${q} ${a}`).join(' ');
ok('help: a business adds one from its stock file or dealer software', /also add one from its stock file or dealer software, by the video's link or key/.test(help)
  && /a video comes from its YouTube link or key/.test(help), help.length);

console.log(`stockvideo: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
