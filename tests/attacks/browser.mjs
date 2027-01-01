// A real Chrome, driven the way its own tools drive it (the DevTools protocol), with no packages: what a browser does with a page of ours, and what it
// won't, can only be seen in one. CHROME says where it is; GitHub's own machines have one.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mine } from '../updates/tidy.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export function findChrome() {
  for (const at of [process.env.CHROME, '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', 'google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser']) {
    if (!at) continue;
    try { execFileSync(at, ['--version'], { stdio: 'pipe' }); return at; } catch { /* the next one */ }
  }
  return null;
}

export class Browser {
  /** @param trust the fingerprint of the only certificate it's asked to take on trust; @param bound whether it ties sessions to the machine (with a key in software, as there's no chip here) */
  static async open({ trust, bound = false, agent }) {
    const b = new Browser();
    b.folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-chrome-'));
    const features = bound ? ['--enable-features=DeviceBoundSessions,EnableBoundSessionCredentialsSoftwareKeysForManualTesting'] : ['--disable-features=DeviceBoundSessions'];
    b.chrome = mine(spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${b.folder}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--no-proxy-server', '--window-size=1280,900', `--ignore-certificate-errors-spki-list=${trust}`, ...(agent ? [`--user-agent=${agent}`] : []), ...features, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] }));
    let said = '', at;
    b.chrome.stderr.on('data', (d) => { said += d; });
    for (let i = 0; i < 300 && !(at = /DevTools listening on (ws:\S+)/.exec(said)?.[1]); i++) await sleep(100);
    if (!at) throw new Error(`Chrome didn't start: ${said.slice(0, 400)}`);
    b.chrome.stderr.resume();
    b.line = new WebSocket(at);
    await once(b.line, 'open');
    b.asked = new Map(); b.heard = new Map(); b.n = 0;
    b.line.onmessage = ({ data }) => {
      const m = JSON.parse(data), [ok, no] = b.asked.get(m.id) ?? [], hear = b.heard.get(m.sessionId);
      b.asked.delete(m.id);
      // (only what was asked for is answered, and only a page we've opened is listened to)
      if (m.error && typeof no === 'function') no(new Error(`${m.error.message} ${m.error.data ?? ''}`));
      else if (typeof ok === 'function') ok(m.result);
      else if (!m.id && typeof hear === 'function') hear(m.method, m.params);
    };
    return b;
  }

  send(method, params = {}, sessionId) {
    const id = ++this.n;
    return new Promise((ok, no) => { this.asked.set(id, [ok, no]); this.line.send(JSON.stringify({ id, method, params, sessionId })); });
  }

  /** A page of its own; `apart`, as if in another browser (its own cookies). */
  async page({ apart = false } = {}) {
    const browserContextId = apart ? (await this.send('Target.createBrowserContext')).browserContextId : undefined;
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const p = new Page(this, sessionId, targetId, browserContextId);
    await p.ready();
    return p;
  }

  async close() {
    await Promise.race([this.send('Browser.close').catch(() => undefined), sleep(3000)]);
    const over = this.chrome.exitCode !== null || this.chrome.signalCode !== null ? null : once(this.chrome, 'exit');
    this.chrome.kill('SIGKILL');
    await over;
    // (the processes it began are a moment behind it, still writing)
    for (let i = 0; i < 40; i++) { try { fs.rmSync(this.folder, { recursive: true, force: true }); return; } catch { await sleep(250); } }
  }
}

export class Page {
  said = []; //    what's been written in its console, and what it couldn't do
  refused = []; // what the browser wouldn't load or run for it, by our own page's rules: { what, why, where }
  asks = []; //    every address it's asked for: { url, type, status }

  constructor(browser, sessionId, targetId, context) { Object.assign(this, { browser, sessionId, targetId, context }); }
  send(method, params) { return this.browser.send(method, params, this.sessionId); }

  async ready() {
    const going = new Map();
    this.browser.heard.set(this.sessionId, (method, p) => {
      if (method === 'Runtime.consoleAPICalled') this.said.push(`${p.type}: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ')}`.slice(0, 400));
      else if (method === 'Runtime.exceptionThrown') this.said.push(`thrown: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`.slice(0, 400));
      else if (method === 'Log.entryAdded') this.said.push(`${p.entry.level}: ${p.entry.text} ${p.entry.url ?? ''}`.slice(0, 400));
      else if (method === 'Audits.issueAdded') {
        const c = p.issue.details.contentSecurityPolicyIssueDetails;
        if (c) this.refused.push({ what: c.blockedURL ?? c.contentSecurityPolicyViolationType, why: c.violatedDirective, where: c.sourceCodeLocation?.url ?? '' });
      } else if (method === 'Page.javascriptDialogOpening') {
        this.said.push(`a box came up: ${p.message}`);
        void this.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined);
      } else if (method === 'Page.loadEventFired') this.loaded?.();
      else if (method === 'Network.requestWillBeSent') going.set(p.requestId, { url: p.request.url, type: p.type });
      else if (method === 'Network.responseReceived') this.asks.push({ ...going.get(p.requestId), url: p.response.url, status: p.response.status });
      else if (method === 'Network.loadingFailed') this.asks.push({ ...going.get(p.requestId), status: 0, why: p.blockedReason ?? p.errorText });
    });
    for (const d of ['Page', 'Runtime', 'Log', 'Network', 'Audits']) await this.send(`${d}.enable`);
  }

  async goto(url, { settle = 400 } = {}) {
    const done = new Promise((ok) => { this.loaded = ok; });
    const r = await this.send('Page.navigate', { url });
    if (r.errorText) return r.errorText;
    await Promise.race([done, sleep(20_000)]);
    await sleep(settle);
    return null;
  }

  /** What this comes to, run in the page as if it were typed into its console (so the page's own rules don't apply to it). */
  async run(what, ...args) {
    const expression = typeof what === 'function' ? `(${what})(...${JSON.stringify(args)})` : what;
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  /** An ask of our API the way a page of ours makes one. */
  ask(method, url, body) {
    return this.run(async (m, u, b) => {
      const r = await fetch(u, { method: m, headers: b === undefined || b === null ? {} : { 'content-type': 'application/json' }, body: b === undefined || b === null ? undefined : JSON.stringify(b) });
      const text = await r.text();
      let said = null;
      try { said = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, text, said };
    }, method, url, body ?? null);
  }

  /** Typed into one of a page's boxes, as a person would: by the name the page's own tests call it. */
  async type(box, text) {
    const at = `[data-testid="${box}"]`;
    if (!(await this.until((q) => !!document.querySelector(q), 15_000, at))) throw new Error(`There's no ${box} on ${await this.run('location.href')}`);
    await this.run((q) => { const e = document.querySelector(q); e.focus(); e.select(); }, at);
    await this.send('Input.insertText', { text });
  }
  async enter() { for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined }); }

  async cookies() { return (await this.send('Network.getCookies')).cookies; }
  async until(what, ms = 10_000, ...args) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const x = await this.run(what, ...args).catch(() => null); if (x) return x; }
    return null;
  }
  async picture(to) { fs.writeFileSync(to, Buffer.from((await this.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  close() { return this.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => undefined); }
}
