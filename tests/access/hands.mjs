// Somebody with a keyboard and a screen reader, and nothing else. They get to things with Tab and know them by what they're called; they hear what's said
// as it changes, and where the keyboard goes. If there's no way to something, or nothing says what happened, neither do they.
import assert from 'node:assert/strict';
import { press } from './checks.mjs';
import { ROOT } from '../load/lib.mjs';
import { AT, sleep } from './stage.mjs';

/** Kept in the page: everything that speaks up, as it does. A box that says so when it changes, or a mistake that's just appeared. */
const EARS = `(() => {
  if (window.__heard) return;
  window.__heard = [];
  const LIVE = '[role=status],[role=alert],[role=log],[aria-live=polite],[aria-live=assertive]';
  const said = new WeakMap();
  const tell = (x) => { const t = (x.innerText ?? x.textContent ?? '').replace(/\\s+/g, ' ').trim(); if (t && said.get(x) !== t) { said.set(x, t); window.__heard.push(t); } };
  const start = () => {
    for (const x of document.querySelectorAll(LIVE)) said.set(x, (x.innerText ?? '').replace(/\\s+/g, ' ').trim());
    new MutationObserver((all) => {
      const found = new Set();
      for (const m of all) {
        const at = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        const live = at?.closest(LIVE);
        // (one that's been told to keep quiet does)
        if (live && live.getAttribute('aria-live') !== 'off') found.add(live);
        for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches('[role=alert]')) found.add(n); for (const a of n.querySelectorAll('[role=alert]')) found.add(a); }
      }
      for (const x of found) if (!x.closest('[aria-hidden=true],[inert]')) tell(x);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})()`;

const like = (want, got) => want instanceof RegExp ? want.test(got) : got === want;

export class Hands {
  constructor(p) { this.p = p; this.trail = []; }

  static async of(p) {
    await p.send('Accessibility.enable');
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: EARS });
    return new Hands(p);
  }

  async goto(path) { const e = await this.p.goto(AT + path); if (e) throw new Error(`${path}: ${e}`); await this.settled(); }
  /** nothing's being asked for any more */
  async settled(ms = 500) { await sleep(ms); }

  /** What the keyboard's on, as it's said: its kind, its name and how it is. Nothing at all, and the next Tab starts from the top of the page. */
  async on() {
    const { result } = await this.p.send('Runtime.evaluate', { expression: 'document.activeElement === document.body ? null : document.activeElement' });
    if (!result.objectId) return null;
    const { nodes } = await this.p.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
    const n = nodes[0], is = Object.fromEntries((n.properties ?? []).map((x) => [x.name, x.value.value]));
    return { kind: n.role?.value ?? '', name: (n.name?.value ?? '').replace(/\s+/g, ' ').trim(), value: n.value?.value, about: n.description?.value ?? '', is };
  }

  /** Tab, until they're on it. */
  async to(kind, name, { back = false, most = 150 } = {}) {
    const passed = [];
    for (let i = 0; i <= most; i++) {
      const at = await this.on();
      if (at && like(kind, at.kind) && like(name, at.name)) { this.trail.push(`${at.kind} "${at.name.slice(0, 60)}"`); return at; }
      if (i && await this.p.run(() => !!document.activeElement.closest('main,[role=dialog]'))) passed.push(at ? `${at.kind} "${at.name.slice(0, 40)}"` : 'nothing');
      await press(this.p, 'Tab', { shift: back });
    }
    throw new Error(`no way to the ${kind} ${name} with ${back ? 'Shift and ' : ''}Tab. Went past: ${[...new Set(passed)].slice(-40).join(', ')}`);
  }

  /** The same, ticking whatever has to be ticked on the way. */
  async ticking(kind, name, { most = 60 } = {}) {
    for (let i = 0; i <= most; i++) {
      const at = await this.on();
      if (at && like(kind, at.kind) && like(name, at.name)) { this.trail.push(`${at.kind} "${at.name.slice(0, 60)}"`); return at; }
      if (at?.kind === 'checkbox' && at.is.checked === 'false') { this.trail.push(`ticked "${at.name.slice(0, 50)}"`); await this.key(' '); }
      await press(this.p, 'Tab');
    }
    throw new Error(`no way to the ${kind} ${name}, with everything ticked`);
  }

  async key(key, more) { const at = await this.on().catch(() => null); this.was = at ? `${at.kind} ${at.name}` : ''; await press(this.p, key, more); await sleep(60); }
  async type(text) { await this.p.send('Input.insertText', { text }); await sleep(60); }
  /** One of a list's choices, by the start of what it's called, as a list is chosen from with a keyboard. */
  async choose(text) { for (const c of text) await press(this.p, c); await sleep(120); assert.match(String((await this.on())?.value ?? ''), new RegExp(`^${text}`, 'i'), `chose ${text}`); }
  /** over whatever's in the box */
  async over(text) { await this.p.run(() => document.activeElement.select?.()); await this.type(text); }

  /** A file chosen with the button they're on (the box it opens is the browser's own). */
  async files(...names) {
    const { result } = await this.p.send('Runtime.evaluate', { expression: `document.activeElement.matches('input[type=file]') ? document.activeElement : (document.activeElement.closest('label,div')?.querySelector('input[type=file]') ?? document.querySelector('main input[type=file]'))` });
    await this.p.send('DOM.setFileInputFiles', { objectId: result.objectId, files: names.map((n) => `${ROOT}/${n}`) });
  }

  /** Something says so, in a few seconds: what's just changed, or what the keyboard's been put on since (never what they've just pressed). */
  async hears(what, ms = 8_000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(120)) {
      const heard = await this.p.run(() => window.__heard ?? []).catch(() => []);
      const at = await this.on().catch(() => null);
      const it = [...heard, at && `${at.kind} ${at.name}` !== this.was ? `${at.name} ${at.about}` : ''].find((t) => like(what, t));
      if (it !== undefined) { this.trail.push(`heard "${it.slice(0, 70)}"`); return it; }
    }
    const heard = await this.p.run(() => window.__heard ?? []).catch(() => []);
    throw new Error(`nothing said ${what}. Heard: ${heard.slice(-6).map((t) => `"${t.slice(0, 90)}"`).join(', ') || 'nothing'}; the keyboard's on ${JSON.stringify(await this.on())}`);
  }

  /** The keyboard's on something, wherever that is: never on nothing, back at the top of the page. */
  async placed(what = '') {
    for (let i = 0; i < 30; i++) { if (await this.on()) return this.on(); await sleep(100); }
    throw new Error(`the keyboard's on nothing${what ? ` ${what}` : ''}`);
  }

  async at(path, ms = 10_000) {
    if (!(await this.p.until((re) => new RegExp(re).test(location.pathname + location.search + location.hash), ms, path.source))) throw new Error(`never got to ${path}: still at ${await this.p.run('location.href')}`);
    await this.settled();
  }
}
