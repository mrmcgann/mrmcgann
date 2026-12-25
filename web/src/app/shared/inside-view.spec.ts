import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { INSIDE_VIEW, insideAim, insideDrag, insideFacing, insideFacingLine, insideStart } from '@/lib/insides';
import { SPOT_WORDS, type ListingSpot } from '@/lib/spinSpots';
import { InsideView } from './inside-view';

const LARGE = 'https://photos.example/lot-photos/insides/k/large.jpg';
const SMALL = 'https://photos.example/lot-photos/insides/k/small.jpg';

// jsdom loads no pictures and has no graphics card: a picture that loads (or fails) once it's asked for, and a
// graphics card that takes pictures up to `most` across, remembering what it's told to draw with
let asked: string[] = [];
let crossOrigins: (string | null)[] = [];
let failing = false;
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decoding = '';
  crossOrigin: string | null = null;
  naturalWidth = 4096;
  naturalHeight = 2048;
  private at = '';
  get src(): string { return this.at; }
  set src(v: string) {
    this.at = v;
    asked.push(v);
    crossOrigins.push(this.crossOrigin);
    queueMicrotask(() => (failing ? this.onerror : this.onload)?.());
  }
}

function graphicsCard(most: number | null) {
  const uniforms: Record<string, number[]> = {};
  const gl = new Proxy({} as Record<string, unknown>, {
    get(_t, k: string) {
      const known: Record<string, unknown> = {
        MAX_TEXTURE_SIZE: 0x0d33, NO_ERROR: 0, COMPILE_STATUS: 1, LINK_STATUS: 2,
        getParameter: () => most, getShaderParameter: () => true, getProgramParameter: () => true, getError: () => 0,
        isContextLost: () => false, getUniformLocation: (_p: unknown, name: string) => name, getAttribLocation: () => 0,
        createShader: () => ({}), createProgram: () => ({}), createBuffer: () => ({}), createTexture: () => ({}),
        uniform1f: (name: string, v: number) => { uniforms[name] = [v]; },
        uniform2f: (name: string, x: number, y: number) => { uniforms[name] = [x, y]; },
      };
      return k in known ? known[k] : () => undefined;
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) => (kind === 'webgl' && most !== null ? gl : null)) as never);
  return uniforms;
}

async function view(opts: { large?: string; small?: string; heading?: number; still?: boolean; ratio?: string; spots?: ListingSpot[]; editing?: boolean } = {}) {
  const fixture = TestBed.createComponent(InsideView);
  if (opts.spots) fixture.componentRef.setInput('spots', opts.spots);
  if (opts.editing) fixture.componentRef.setInput('editing', true);
  fixture.componentRef.setInput('large', opts.large ?? LARGE);
  fixture.componentRef.setInput('small', opts.small ?? SMALL);
  fixture.componentRef.setInput('heading', opts.heading ?? 0);
  fixture.componentRef.setInput('title', '2020 Isuzu D-Max LS-U');
  if (opts.still) fixture.componentRef.setInput('still', true);
  if (opts.ratio) fixture.componentRef.setInput('ratio', opts.ratio);
  const turned: number[] = [];
  fixture.componentInstance.turned.subscribe((yaw) => turned.push(yaw));
  fixture.detectChanges();
  await fixture.whenStable();
  await Promise.resolve();
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const box = q('inside-view')!;
  Object.defineProperty(box, 'clientWidth', { value: 390 });
  Object.defineProperty(box, 'clientHeight', { value: 219 });
  return { fixture, c: fixture.componentInstance, el, q, box, turned };
}

const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

describe('a 360° photo of the inside', () => {
  beforeEach(() => {
    asked = [];
    crossOrigins = [];
    failing = false;
    vi.stubGlobal('Image', FakeImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is read as a slider saying where it faces, and shows the smaller picture flat where it can\'t be drawn as a view', async () => {
    graphicsCard(null);
    const { q, box, fixture } = await view();
    expect(asked).toEqual([SMALL]);
    expect(box.getAttribute('role')).toBe('slider');
    expect(box.getAttribute('aria-label')).toBe(INSIDE_VIEW.insideLabel('2020 Isuzu D-Max LS-U'));
    expect(box.getAttribute('aria-valuenow')).toBe('0');
    expect(box.getAttribute('aria-valuetext')).toBe(INSIDE_VIEW.facingFront);
    expect(q('inside-flat')!.textContent).toContain(INSIDE_VIEW.flat);
    expect(q('inside-loading')).toBeNull();
    fixture.destroy();
  });

  it('loads the larger picture where the graphics card takes it, from the site\'s own address without asking, and turns as it\'s dragged', async () => {
    const uniforms = graphicsCard(8192);
    const own = `${location.origin}/media/lot-photos/insides/k/large.jpg`;
    const { c, q, box, fixture, turned } = await view({ large: own, heading: 90 });
    expect(asked).toEqual([own]);
    expect(crossOrigins).toEqual([null]);
    expect(q('inside-flat')).toBeNull();
    expect(q('inside-loading')).toBeNull();
    expect(el(fixture).textContent).toContain(INSIDE_VIEW.insideHint);
    const at = (type: string, x: number, y: number) => ({ type, pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y, currentTarget: box }) as unknown as PointerEvent;
    c.down(at('pointerdown', 100, 100));
    c.move(at('pointermove', 160, 90));
    fixture.detectChanges();
    const want = insideDrag(insideStart(90), 60, -10, 390, 219);
    expect(c.look().yaw).toBeCloseTo(want.yaw, 9);
    expect(c.look().pitch).toBeCloseTo(want.pitch, 9);
    expect(box.getAttribute('aria-valuenow')).toBe(String(insideFacing(want.yaw, 90)));
    expect(box.getAttribute('aria-valuetext')).toBe(insideFacingLine(insideFacing(want.yaw, 90)));
    expect(turned.at(-1)).toBe(Math.round(want.yaw) % 360);
    expect(el(fixture).textContent).not.toContain(INSIDE_VIEW.insideHint);
    await frame();
    expect(uniforms['yaw'][0]).toBeCloseTo((want.yaw * Math.PI) / 180, 6);
    c.up(at('pointerup', 160, 90));
    c.move(at('pointermove', 300, 90));
    expect(c.look().yaw).toBeCloseTo(want.yaw, 9);
    fixture.destroy();
  });

  it('asks the store for a picture from elsewhere, so the graphics card may read it', async () => {
    graphicsCard(8192);
    const { fixture } = await view();
    expect(asked).toEqual([LARGE]);
    expect(crossOrigins).toEqual(['anonymous']);
    fixture.destroy();
  });

  it('looks round with the keys, which never reach the photo viewer, zooms, and Home goes back to where it starts', async () => {
    graphicsCard(8192);
    const { c, box, fixture } = await view({ heading: 30 });
    let reached = false;
    const listen = () => { reached = true; };
    document.addEventListener('keydown', listen);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
    document.removeEventListener('keydown', listen);
    fixture.detectChanges();
    expect(reached).toBe(false);
    expect(box.getAttribute('aria-valuenow')).toBe('20');
    expect(box.getAttribute('aria-valuetext')).toBe(INSIDE_VIEW.turnedRight(20));
    expect(c.look().fov).toBe(60);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(box.getAttribute('aria-valuetext')).toBe(INSIDE_VIEW.turnedLeft(10));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    fixture.detectChanges();
    expect(box.getAttribute('aria-valuetext')).toBe(INSIDE_VIEW.facingFront);
    expect(c.look()).toEqual(insideStart(30));
    fixture.destroy();
  });

  it('zooms with its buttons, never past its limits', async () => {
    graphicsCard(8192);
    const { c, q, fixture } = await view();
    for (let i = 0; i < 6; i++) q('inside-zoom-in')!.click();
    expect(c.look().fov).toBe(40);
    for (let i = 0; i < 9; i++) q('inside-zoom-out')!.click();
    expect(c.look().fov).toBe(100);
    expect(q('inside-zoom-in')!.getAttribute('aria-label')).toBe(INSIDE_VIEW.zoomIn);
    fixture.destroy();
  });

  it('looks round on its own only when asked, and stops; never in the business\'s own preview', async () => {
    graphicsCard(8192);
    const { c, q, fixture } = await view();
    expect(q('inside-play')!.textContent).toContain(INSIDE_VIEW.lookRound);
    q('inside-play')!.click();
    fixture.detectChanges();
    expect(q('inside-play')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('inside-play')!.textContent).toContain(INSIDE_VIEW.stopLooking);
    await new Promise((r) => setTimeout(r, 250));
    expect(c.look().yaw).toBeGreaterThan(0);
    q('inside-play')!.click();
    fixture.detectChanges();
    expect(q('inside-play')!.textContent).toContain(INSIDE_VIEW.lookRound);
    fixture.destroy();
    const preview = await view({ still: true });
    expect(preview.q('inside-play')).toBeNull();
    expect(preview.q('inside-zoom-in')).not.toBeNull();
    preview.fixture.destroy();
  });

  it('takes the shape it\'s given, or in the listing\'s viewer 16 by 9 and taller on a phone held upright', async () => {
    graphicsCard(8192);
    const given = await view({ ratio: '2 / 1' });
    expect(given.box.style.aspectRatio).toBe('2 / 1');
    expect(given.box.classList.contains('iv-fit')).toBe(false);
    given.fixture.destroy();
    const fit = await view({ ratio: 'fit' });
    expect(fit.box.style.aspectRatio).toBe('');
    expect(fit.box.classList.contains('iv-fit')).toBe(true);
    fit.fixture.destroy();
  });

  it('says when the picture didn\'t load, and tries again', async () => {
    graphicsCard(8192);
    failing = true;
    const { q, fixture } = await view();
    expect(q('inside-failed')!.textContent).toContain(INSIDE_VIEW.insideFailed);
    failing = false;
    q('inside-failed')!.querySelector('button')!.click();
    await Promise.resolve();
    fixture.detectChanges();
    expect(asked).toEqual([LARGE, LARGE]);
    expect(q('inside-failed')).toBeNull();
    expect(q('inside-loading')).toBeNull();
    fixture.destroy();
  });
});

function el(fixture: { nativeElement: unknown }): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

describe('a 360° photo of the inside\'s hotspots (migration 144)', () => {
  const spots: ListingSpot[] = [
    { id: 3, kind: 'feature', label: 'Leather seats', note: null, photo: null, yaw: 0, pitch: 0 },
    { id: 4, kind: 'damage', label: 'Tear in the headlining', note: 'Small, above the driver.', photo: null, yaw: 180, pitch: 30 },
  ];
  beforeEach(() => {
    asked = [];
    crossOrigins = [];
    failing = false;
    vi.stubGlobal('Image', FakeImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('marks those in view where they are, and turns to one from the list, opening its card', async () => {
    graphicsCard(8192);
    const { q, fixture } = await view({ spots });
    await frame();
    fixture.detectChanges();
    const dot = q('inside-dot-3')!;
    expect(dot.style.left).toBe('50%');
    expect(dot.style.top).toBe('50%');
    expect(dot.closest('[role="slider"]')).toBeNull();
    // behind, out of view
    expect(q('inside-dot-4')).toBeNull();
    q('spot-4')!.click();
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
    expect(fixture.componentInstance.look().yaw).toBe(180);
    expect(fixture.componentInstance.look().pitch).toBe(30);
    expect(q('inside-dot-4')!.style.left).toBe('50%');
    expect(q('spot-card')!.textContent).toContain('Small, above the driver.');
    expect(q('spot-card')!.getAttribute('aria-label')).toBe(SPOT_WORDS.dot('Wear or damage', 'Tear in the headlining'));
    fixture.destroy();
  });

  it('lists them, but marks none on the flat photo', async () => {
    graphicsCard(null);
    const { q, fixture } = await view({ spots });
    await frame();
    fixture.detectChanges();
    expect(q('inside-flat')).not.toBeNull();
    expect(q('inside-dot-3')).toBeNull();
    expect(q('spot-3')).not.toBeNull();
    fixture.destroy();
  });

  it('in the editor, says where a tap landed (round from the photo\'s middle and up)', async () => {
    graphicsCard(8192);
    const { c, q, box, fixture } = await view({ spots, editing: true, heading: 40 });
    expect(q('spot-list')).toBeNull();
    expect(q('inside-play')).toBeNull();
    box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 219, right: 390, bottom: 219, x: 0, y: 0, toJSON: () => null });
    const taps: { yaw: number; pitch: number }[] = [];
    c.tapped.subscribe((t) => taps.push(t));
    const at = (type: string, x: number, y: number) => ({ type, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, currentTarget: box }) as unknown as PointerEvent;
    c.down(at('pointerdown', 100, 50));
    c.up(at('pointerup', 101, 50));
    expect(taps).toEqual([insideAim(101, 50, insideStart(40), 390, 219)]);
    // a drag isn't a tap
    c.down(at('pointerdown', 100, 50));
    c.move(at('pointermove', 160, 50));
    c.up(at('pointerup', 160, 50));
    expect(taps.length).toBe(1);
    fixture.destroy();
  });
});
