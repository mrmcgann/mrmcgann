// What every page is asked. Most of what goes wrong for people who can't see a page, or can't use a mouse, can be seen by a machine that looks the way
// they do: axe-core (the checker most of the industry goes by) for what it knows, and then our own, which it can't tell: a real Tab key pressed through
// the whole page, what's under each thing it lands on, whether anything can only be clicked, and whether the page still works at 320 wide, with its
// words spread out, in somebody's own colours, and with nothing moving. Each finding says the page, the thing and what's wrong with it.
import fs from 'node:fs';
import { ROOT } from '../load/lib.mjs';

const AXE = fs.readFileSync(`${ROOT}/node_modules/axe-core/axe.min.js`, 'utf8');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** WCAG 2.2, levels A and AA, and what's only good practice (headings in order, one main part, everything inside a part of the page). */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** Rules we don't go by, and why. */
const NOT_OURS = {
  // (a page's words can sit beside its parts: the strip across the top that says we can't be reached is in none of them on purpose)
  region: { enabled: false },
};

/** Run in the page: what something is called when we say what's wrong with it. */
const CALL = `(e) => {
  if (!e || e === document.body) return 'the page';
  const id = e.getAttribute('data-testid') || e.id;
  const words = (e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || e.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
  const within = id ? null : e.closest('[data-testid]');
  return e.tagName.toLowerCase() + (id ? '#' + id : typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') + (words ? ' "' + words + '"' : '') + (within ? ' in ' + within.getAttribute('data-testid') : '');
}`;

/** axe's own findings: [{ rule, how, what, where, more }]. */
export async function axe(p) {
  // (from the top: further down, whatever stays in sight there is over something else for now, and that's only where it's been scrolled to)
  await p.run(() => scrollTo(0, 0));
  await p.run(`(() => { if (!window.axe) { ${AXE} } })()`);
  const found = await p.run(`axe.run(document, ${JSON.stringify({ runOnly: { type: 'tag', values: TAGS }, rules: NOT_OURS, resultTypes: ['violations', 'incomplete'] })}).then((r) => {
    const call = ${CALL};
    const of = (x, sure) => x.map((v) => ({ sure, rule: v.id, how: v.impact, what: v.help, tags: v.tags.filter((t) => /^wcag\\d{3,}$/.test(t)), nodes: v.nodes.map((n) => {
      let e = null; try { e = document.querySelector(n.target[n.target.length - 1]); } catch { /* inside something else */ }
      return { at: e ? call(e) : String(n.target), why: (n.any[0] ?? n.all[0] ?? n.none[0])?.message?.slice(0, 220) ?? '', data: (n.any[0] ?? n.all[0])?.data ?? null };
    }) }));
    return { bad: of(r.violations, true), maybe: of(r.incomplete, false) };
  })`);
  return found;
}

const KEYS = { Tab: [9, 'Tab'], Enter: [13, 'Enter', '\r'], ' ': [32, 'Space', ' '], Escape: [27, 'Escape'], ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'], Home: [36, 'Home'], End: [35, 'End'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'] };

/** A key pressed and let go, as a keyboard does it. */
export async function press(p, key, { shift = false, times = 1 } = {}) {
  const [code, name, text] = KEYS[key] ?? [key.toUpperCase().charCodeAt(0), `Key${key.toUpperCase()}`, key];
  for (let i = 0; i < times; i++) {
    const base = { key, code: name, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0 };
    await p.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...base });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
}

/** How something's drawn, and what's round it and straight inside it: a field's own box is often drawn by what it's in, and a tile's by the picture in it. */
const LOOKS = `((e) => { const all = [e, ...[...e.children].slice(0, 2)]; for (let x = e.parentElement, i = 0; x && i < 3; i++, x = x.parentElement) all.push(x);
  return all.flatMap((x) => [null, '::after'].map((of) => { const s = getComputedStyle(x, of); return of && s.content === 'none' ? '' : s.outlineStyle + s.outlineWidth + s.outlineColor + s.borderColor + s.boxShadow + s.backgroundColor + s.textDecorationLine; })).join('|'); })`;
/** A field with parts of its own inside it: a date's day, month and year, each a stop. */
const PARTS = 'input[type=date],input[type=time],input[type=datetime-local],input[type=month],input[type=week]';

/** Where the keyboard is now, and whether anybody could tell. */
const WHERE = `(() => {
  const call = ${CALL};
  const e = document.activeElement;
  if (!e || e === document.body || e === document.documentElement) return null;
  window.__n ??= 0;
  const n = (e.__n ??= ++window.__n);
  const r = e.getBoundingClientRect(), s = getComputedStyle(e);
  // (a box that's drawn by something round it: a switch's own box is hidden, and its label shows where the keyboard is)
  const shown = (x) => { const c = getComputedStyle(x); return (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 1 && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(c.outlineColor)) ? 'outline' : null; };
  let how = shown(e), on = e;
  for (let x = e.parentElement, i = 0; !how && x && i < 4; i++, x = x.parentElement) if (x.matches(':focus-within') && shown(x)) { how = 'outline round it'; on = x; }
  const box = on.getBoundingClientRect();
  const small = box.width < 2 || box.height < 2;
  // what's on top of it: if nothing of it can be seen where it is, whoever's there can't see where they are
  // (something taller than the screen, a long table that scrolls sideways, is looked at where it can be seen)
  const W = innerWidth, H = innerHeight, spots = [];
  const left = Math.max(0, box.left), right = Math.min(W, box.right), top = Math.max(0, box.top), bottom = Math.min(H, box.bottom);
  if (right > left && bottom > top) for (const fx of [0.08, 0.5, 0.92]) for (const fy of [0.15, 0.5, 0.85]) spots.push([left + (right - left) * fx, top + (bottom - top) * fy]);
  const inside = spots;
  const seen = inside.filter(([x, y]) => { const t = document.elementFromPoint(x, y); return t && (on.contains(t) || t.contains(on) || (e.labels && [...e.labels].some((l) => l.contains(t)))); });
  const over = inside.length && !seen.length ? call(document.elementFromPoint(...inside[4 < inside.length ? 4 : 0])) : null;
  return { n, at: call(e), tag: e.tagName.toLowerCase(), how, border: ${LOOKS}(e), parts: e.matches('${PARTS}'), small, off: !inside.length, over, rect: [box.left + scrollX, box.top + scrollY, box.width, box.height].map(Math.round), hidden: !!e.closest('[aria-hidden="true"]') };
})()`;

/**
 * The whole page with a keyboard alone: Tab from its top until the keyboard leaves it. Wrong: somewhere nobody can see it is, somewhere hidden or behind
 * something, or a place it can't get out of.
 */
export async function walk(p, { most = 1500 } = {}) {
  const wrong = [], path = [], seen = new Map();
  // (the page glides to wherever the keyboard goes: here it's there at once, so what's seen is where it ends up)
  await p.run(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    const still = document.createElement('style');
    still.id = '__still';
    still.textContent = '*,*::before,*::after{transition:none!important}'; // (and what's drawn round it is drawn straight away)
    document.head.append(still);
    document.activeElement?.blur?.();
    scrollTo(0, 0);
    window.__n = 0;
  });
  // (from the very top: a page that puts the keyboard somewhere as it opens is asked from there back)
  await p.run(() => { const a = document.createElement('span'); a.tabIndex = -1; a.id = '__top'; document.body.prepend(a); a.focus(); });
  for (let i = 0; i < most; i++) {
    await press(p, 'Tab');
    let at = await p.run(WHERE);
    // (something that closes as the keyboard leaves it is gone a moment later, and a busy machine's moments are long)
    for (let n = 0; at?.over && n < 8; n++) { await sleep(80); at = await p.run(WHERE); }
    if (!at) break;
    if (i === 0) await p.run(() => document.getElementById('__top')?.remove());
    if (at.parts && path.length && path[path.length - 1].n === at.n) continue;
    // (past the last thing on the page it's the first again: that's all of it)
    if (path.length > 1 && path[0].n === at.n) break;
    if (seen.has(at.n)) {
      // (round and round: fine inside a box over the page that says it's the only thing there, and nowhere else)
      if (!(await p.run(() => !!document.activeElement.closest('[aria-modal="true"]')))) wrong.push({ what: "the keyboard can't get past", at: at.at });
      break;
    }
    seen.set(at.n, at);
    path.push(at);
    if (at.hidden) wrong.push({ what: 'the keyboard stops on something that is hidden from screen readers', at: at.at });
    if (at.small) wrong.push({ what: 'the keyboard stops on something too small to see', at: at.at });
    else if (at.off) wrong.push({ what: "the keyboard stops on something that's off the page", at: at.at });
    else if (at.over) wrong.push({ what: 'the keyboard stops on something covered up', at: at.at, more: `by ${at.over}` });
    else if (!at.how) {
      // no outline: does anything else about it change, or round it?
      const before = at.border;
      const after = await p.run(`(() => { const e = document.activeElement; e.blur(); const x = ${LOOKS}(e); e.focus({ preventScroll: true }); return x; })()`);
      if (before === after) wrong.push({ what: "nothing shows where the keyboard is", at: at.at });
    }
    if (i === most - 1) wrong.push({ what: `more than ${most} stops for the keyboard`, at: 'the page' });
  }
  await p.run(() => { document.getElementById('__top')?.remove(); document.getElementById('__still')?.remove(); document.documentElement.style.scrollBehavior = ''; });
  return { wrong, path };
}

/** What can be clicked but never reached with a keyboard: it looks like it can be pressed (a hand for a pointer), and nothing in it or round it can be landed on. */
export function onlyClicked(p) {
  return p.run(`(() => {
    const call = ${CALL}, out = [];
    const can = 'a[href],button,input,select,textarea,summary,[tabindex],label,option,video,audio,iframe';
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest(can) || e.closest('svg') && e.tagName !== 'svg') continue;
      const s = getComputedStyle(e);
      if (s.cursor !== 'pointer' || s.visibility === 'hidden') continue;
      const r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (e.parentElement && getComputedStyle(e.parentElement).cursor === 'pointer') continue;
      if (e.querySelector(can)) continue;
      out.push(call(e));
    }
    return out.slice(0, 10);
  })()`);
}

/** Buttons and links with no name, and ones whose name says nothing. */
/** Buttons and links that do different things and are called the same, with nothing to say which is which (core/which.ts says it, from what each belongs to). */
export function alike(p) {
  return p.run(`(() => {
    const call = ${CALL}, by = new Map();
    const tidy = (s) => (s ?? '').trim().replace(/\\s+/g, ' ');
    for (const x of document.querySelectorAll('main button,main a[href],main summary,main select')) {
      // (a card's or a row's own title is what it's called)
      if (!x.checkVisibility() || x.closest('h2,h3,h4')) continue;
      // (a list's choices aren't its name; and a group says what it's called as it's gone into)
      const label = x.localName === 'select' ? [...(x.labels?.[0]?.childNodes ?? [])].filter((n) => !n.contains(x)).map((n) => n.textContent).join(' ') : x.innerText;
      const name = tidy(x.getAttribute('aria-label') || label);
      const about = tidy((x.getAttribute('aria-describedby') ?? '').split(/\\s+/).map((i) => (i && document.getElementById(i)?.textContent) || '').join(' '));
      const group = x.closest('[role=group][aria-label],[role=region][aria-label],nav[aria-label],[role=radiogroup][aria-label],[role=toolbar][aria-label]')?.getAttribute('aria-label') ?? '';
      if (!name) continue;
      const k = name + '|' + about + '|' + group, g = by.get(k) ?? by.set(k, { all: [], does: new Set() }).get(k);
      g.all.push(x);
      g.does.add(x.getAttribute('href') ?? x);
    }
    // (two that nobody could tell apart by looking at them either, in rows or boxes that say just the same, aren't a listener's problem)
    const around = (x, all) => { let at = x; while (at.parentElement && !all.some((y) => y !== x && at.parentElement.contains(y))) at = at.parentElement; return tidy(at.innerText); };
    return [...by.values()].filter((g) => g.does.size > 1 && new Set(g.all.map((x) => around(x, g.all))).size > 1).map((g) => ({ at: call(g.all[0]), more: g.does.size + ' of them' }));
  })()`);
}

export function names(p) {
  return p.run(`(() => {
    const call = ${CALL}, out = [];
    const nothing = /^(here|click here|more|link|read more|this|learn more|button|›|»|→|x|×|…|\\.\\.\\.|⋯)$/i;
    for (const e of document.querySelectorAll('a[href],button,[role="button"],[role="link"]')) {
      if (!e.checkVisibility?.({ checkOpacity: false, checkVisibilityCSS: true }) || e.closest('[aria-hidden="true"]')) continue;
      const n = (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(/\\s+/).map((i) => document.getElementById(i)?.textContent ?? '').join(' ').trim() || e.innerText || [...e.querySelectorAll('img[alt]')].map((i) => i.alt).join(' ') || e.title || '').trim();
      if (nothing.test(n)) out.push({ at: call(e), what: 'its name says nothing on its own: "' + n + '"' });
      // what's read out has what's written on it, so somebody who says what they see is understood (Voice Control, Voice Access)
      const label = e.getAttribute('aria-label'), written = (e.innerText || '').trim().replace(/\\s+/g, ' ');
      const plain = (x) => x.toLowerCase().replace(/[^a-z0-9$%.]+/g, ' ').trim();
      if (label && /[a-z]{2}/i.test(written) && !plain(label).includes(plain(written)) && written.length < 60) out.push({ at: call(e), what: 'it is called "' + label.slice(0, 60) + '" and says "' + written.slice(0, 60) + '"' });
    }
    return out;
  })()`);
}

/** What somebody listening would hear twice, or hear about nothing: a hint that's part of what a box is called as well as said after it, and a list of none. */
export async function heard(p) {
  await p.send('Accessibility.enable');
  const { nodes } = await p.send('Accessibility.getFullAXTree');
  await p.send('Accessibility.disable');
  const by = new Map(nodes.map((n) => [n.nodeId, n])), out = [], tidy = (x) => String(x?.value ?? '').replace(/\s+/g, ' ').trim();
  const holds = (n, role) => (n.childIds ?? []).some((c) => { const k = by.get(c); return k && ((!k.ignored && k.role?.value === role) || holds(k, role)); });
  for (const n of nodes) {
    if (n.ignored) continue;
    const role = n.role?.value, name = tidy(n.name), about = tidy(n.description);
    // (a button's tooltip that's only its name again is never read)
    if (['button', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton'].includes(role) && about.length > 11 && about !== name && name.includes(about)) out.push({ what: 'what it says is heard twice', at: `${role} "${name.slice(0, 90)}"` });
    if (role === 'list' && !holds(n, 'listitem')) out.push({ what: "it's a list of nothing", at: name || 'list' });
  }
  return out;
}

/** At 320 wide (a computer's page at four times the size): nothing to scroll sideways for, but what has to be (a table, a drawing) in a box of its own. */
export async function narrow(p) {
  return p.run(`(() => {
    const call = ${CALL}, out = [], W = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= W + 1) return out;
    for (const e of document.querySelectorAll('body *')) {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.right <= W + 1) continue;
      let x = e.parentElement, held = false;
      for (; x && x !== document.body; x = x.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(x).overflowX)) { held = true; break; }
      if (!held && ![...e.children].some((c) => c.getBoundingClientRect().right > W + 1)) out.push(call(e) + ' (' + Math.round(r.right - W) + ' too wide)');
    }
    return out.slice(0, 6).length ? out.slice(0, 6) : ['something (' + (document.documentElement.scrollWidth - W) + ' too wide)'];
  })()`);
}

/** With its words spread out the way some people need them (WCAG 1.4.12): nothing cut off. And as it is, to know what was cut already. */
export async function spread(p) {
  const cut = `(() => {
    const call = ${CALL}, out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (!e.childNodes.length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
      if (e.closest('[aria-hidden="true"],.sr-only,svg,select,textarea') || !e.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      for (let x = e, i = 0; x && i < 3; i++, x = x.parentElement) {
        const s = getComputedStyle(x);
        const y = /hidden|clip/.test(s.overflowY) && x.scrollHeight > x.clientHeight + 3, across = /hidden|clip/.test(s.overflowX) && x.scrollWidth > x.clientWidth + 3;
        if ((y || across) && x.clientHeight > 0) { out.push(call(x) + (y ? ' (top to bottom)' : ' (across)') + (s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' ? ' …' : '')); break; }
      }
    }
    return [...new Set(out)];
  })()`;
  const was = new Set(await p.run(cut));
  await p.run(() => {
    const s = new CSSStyleSheet();
    s.replaceSync('*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
  });
  await sleep(150);
  const now = await p.run(cut);
  await p.run(() => { document.adoptedStyleSheets = document.adoptedStyleSheets.slice(0, -1); });
  return now.filter((x) => !was.has(x) && !x.endsWith('…'));
}

/** What the page says it is: its title, its language, its one main heading, and headings that go down a step at a time. */
export function outline(p) {
  return p.run(() => {
    const on = (e) => e.checkVisibility?.({ checkOpacity: false, checkVisibilityCSS: true }) && !e.closest('[aria-hidden="true"]');
    return {
      title: document.title, lang: document.documentElement.lang,
      heads: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].filter(on).map((h) => [Number(h.getAttribute('aria-level') || h.tagName[1]), h.innerText.trim().replace(/\s+/g, ' ').slice(0, 80)]),
      parts: [...document.querySelectorAll('main,nav,header,footer,aside,[role="search"],form[aria-label],section[aria-label],section[aria-labelledby]')].filter(on).map((e) => `${e.getAttribute('role') ?? e.tagName.toLowerCase()}${e.getAttribute('aria-label') ? ` "${e.getAttribute('aria-label')}"` : ''}`),
    };
  });
}

/** What's moving with nobody having asked for it, for somebody who's told their computer they'd rather nothing did. */
export function moving(p) {
  return p.run(`(() => { const call = ${CALL}; return document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().duration ?? 0) > 1).map((a) => call(a.effect.target)).slice(0, 5); })()`);
}

/**
 * What a screen reader would say, read from the browser's own record of the page (the one it gives them), in order: a line each. For reading through by
 * eye, and for the journeys: what's said when something changes is what's added to a part that says it speaks up.
 */
export async function read(p, { from = null } = {}) {
  await p.send('Accessibility.enable');
  const { nodes } = await p.send('Accessibility.getFullAXTree');
  await p.send('Accessibility.disable');
  const by = new Map(nodes.map((n) => [n.nodeId, n])), out = [];
  const SAID = new Set(['link', 'button', 'textbox', 'searchbox', 'checkbox', 'radio', 'switch', 'combobox', 'listbox', 'option', 'slider', 'spinbutton', 'image', 'img', 'tab', 'menuitem', 'progressbar', 'meter', 'disclosuretriangle', 'DisclosureTriangle', 'Video', 'Audio', 'status', 'alert', 'log', 'dialog', 'alertdialog', 'group', 'region', 'navigation', 'main', 'banner', 'contentinfo', 'complementary', 'search', 'form', 'list', 'table', 'row', 'cell', 'columnheader', 'rowheader', 'figure', 'heading', 'radiogroup', 'article', 'term', 'definition', 'note', 'timer', 'marquee', 'Iframe']);
  const go = (n, deep, quiet) => {
    const role = n.role?.value ?? '', name = (n.name?.value ?? '').trim().replace(/\s+/g, ' ');
    let skip = quiet, next = deep;
    if (!n.ignored) {
      const is = Object.fromEntries((n.properties ?? []).map((x) => [x.name, x.value?.value]));
      if (role === 'StaticText') { if (!quiet && name) out.push(`${'  '.repeat(deep)}${name}`); return; }
      if (SAID.has(role) && !quiet) {
        const more = [is.level && `level ${is.level}`, is.expanded !== undefined && (is.expanded ? 'open' : 'closed'), is.checked !== undefined && (is.checked === 'true' || is.checked === true ? 'ticked' : 'not ticked'), is.selected && 'chosen', is.pressed !== undefined && (is.pressed === 'true' || is.pressed === true ? 'pressed' : 'not pressed'), is.disabled && "can't be used", is.required && 'has to be filled in', is.invalid && is.invalid !== 'false' && 'wrong', is.live && is.live !== 'off' && `speaks up (${is.live})`, n.value?.value !== undefined && `"${n.value.value}"`, n.description?.value && `(${n.description.value})`].filter(Boolean);
        out.push(`${'  '.repeat(deep)}[${role}${more.length ? `, ${more.join(', ')}` : ''}] ${name}`);
        next = deep + 1;
        // (these are read as one: what's in them is their name)
        if (['link', 'button', 'heading', 'option', 'tab', 'menuitem', 'image', 'img', 'checkbox', 'radio', 'switch'].includes(role)) skip = true;
      }
    }
    for (const c of n.childIds ?? []) if (by.has(c)) go(by.get(c), next, skip);
  };
  const root = from ? nodes.find(from) : nodes[0];
  if (root) go(root, 0, false);
  return out;
}
