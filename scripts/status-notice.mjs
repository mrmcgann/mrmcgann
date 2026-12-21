// node --experimental-strip-types --no-warnings scripts/status-notice.mjs
// Puts a notice on the status page kept apart from the site (status.<domain>), or takes it down: for when Tyrebiter can't
// be used at all, so Admin → Site status can't either. GitHub runs it (.github/workflows/status-notice.yml, Actions →
// "Post to the status page"), signed in to Google Cloud as the page's own service account. From the workflow's form:
// DO ("post" or "take down"), TITLE and MESSAGE; from its setup: BUCKET and TOKEN. It writes notice.json and nothing
// else: the page shows it at the top within a minute (src/lib/statusSite.ts), and "null" is none.
import { pathToFileURL } from 'node:url';
import { STATUS_LIMITS } from '../src/lib/statusWords.ts';

/** notice.json for what was asked, or why it can't be: a post's title and message as /admin/site-status takes them. */
export function noticeOf(doWhat, title, message, now = new Date()) {
  if (doWhat === 'take down') return { json: 'null\n' };
  if (doWhat !== 'post') return { problem: 'Choose to post a notice or take it down.' };
  const t = String(title ?? '').replace(/\s+/g, ' ').trim();
  const m = String(message ?? '').replace(/\s+/g, ' ').trim();
  const [tMin, tMax] = STATUS_LIMITS.title;
  const [mMin, mMax] = STATUS_LIMITS.body;
  if (t.length < tMin || t.length > tMax) return { problem: `The title needs ${tMin} to ${tMax} characters: what members see first, in a few words.` };
  if (m.length < mMin || m.length > mMax) return { problem: `The message needs ${mMin} to ${mMax} characters: what's happening and what members can do.` };
  return { json: `${JSON.stringify({ title: t, body: m, at: now.toISOString() })}\n` };
}

/** Cloud Storage's one-request upload (its JSON API, multipart): the file's name, type and how long it's kept, then it. */
export function uploadOf(bucket, json) {
  const boundary = 'tyrebiter-status-notice';
  const meta = { name: 'notice.json', contentType: 'application/json; charset=utf-8', cacheControl: 'public, max-age=30' };
  return {
    url: `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=multipart`,
    type: `multipart/related; boundary=${boundary}`,
    body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`
      + `--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${json}\r\n--${boundary}--\r\n`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { DO, TITLE, MESSAGE, BUCKET, TOKEN } = process.env;
  const notice = noticeOf(DO, TITLE, MESSAGE);
  if (notice.problem) {
    console.error(notice.problem);
    process.exit(1);
  }
  if (!BUCKET || !TOKEN) {
    console.error('The status page\'s bucket or sign-in is missing: set the repository\'s Actions variables from `terraform output status_notice` (infra/README.md, step 13).');
    process.exit(1);
  }
  const up = uploadOf(BUCKET, notice.json);
  const answer = await fetch(up.url, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': up.type }, body: up.body });
  if (!answer.ok) {
    console.error(`Cloud Storage said ${answer.status}: ${(await answer.text()).slice(0, 500)}`);
    process.exit(1);
  }
  console.log(DO === 'take down' ? 'Taken down: within a minute, the status page shows what\'s posted again.' : 'Posted: within a minute, it\'s at the top of the status page.');
}
