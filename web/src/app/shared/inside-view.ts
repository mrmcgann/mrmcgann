import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, PLATFORM_ID, afterNextRender, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { INSIDE_LIMITS, INSIDE_VIEW, insideAim, insideCrop, insideDrag, insideFacing, insideFacingLine, insideFocal, insideProject, insideStart, insideTurn, insideZoom, type InsideLook } from '@/lib/insides';
import { SPOT_WORDS, type ListingSpot } from '@/lib/spinSpots';
import { SpotCard, SpotList } from './spot-parts';

// The view: one triangle over the whole canvas, and for each point on it the way it looks (up and round), as a place on
// the 360° photo (its middle straight ahead, its left and right edges behind). The photo's width wraps round.
const VERTEX = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.0,1.0);}';
const FRAGMENT = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;uniform sampler2D t;uniform vec2 f;uniform float yaw;uniform float pitch;
void main(){
  vec3 d=normalize(vec3(v.x*f.x,v.y*f.y,-1.0));
  float cp=cos(pitch),sp=sin(pitch);
  d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
  float cy=cos(yaw),sy=sin(yaw);
  d=vec3(d.x*cy-d.z*sy,d.y,d.x*sy+d.z*cy);
  gl_FragColor=texture2D(t,vec2(0.5+atan(d.x,-d.z)/6.28318531,0.5-asin(clamp(d.y,-1.0,1.0))/3.14159265));
}`;

interface Gl {
  gl: WebGLRenderingContext; program: WebGLProgram; texture: WebGLTexture; buffer: WebGLBuffer | null;
  f: WebGLUniformLocation | null; yaw: WebGLUniformLocation | null; pitch: WebGLUniformLocation | null;
}

/**
 * A listing's 360° photo of the inside (migration 136), the interior spin of the reference site's 360° spins: drawn by the
 * graphics card as a view from inside it, looked round by dragging (a mouse or a finger), pinching or scrolling to
 * zoom, the arrow keys (round, up and down) and plus and minus, or "Look round" (never on its own). It loads the larger
 * picture where the device can take it, else the smaller; a device that can't draw the view shows that part of the photo
 * flat. Read as a slider (how far it's turned from where it starts, in words), so a screen reader can turn it too, and it
 * keeps its drags and keys to itself, so the photo viewer round it doesn't move to another photo.
 *
 * Its hotspots (migration 144): a dot where each is while it's in view (not on the flat photo), the list of them under it
 * (the list turns it to face one, and opens what it shows), and "Hide hotspots" for the dots. In the dealer's editor
 * (`editing`) a tap says where it landed, as degrees round from the photo's middle and up.
 */
@Component({
  selector: 'tb-inside-view',
  imports: [SpotCard, SpotList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:block;min-width:0' },
  styles: `
    .iv{position:relative;overflow:hidden;border-radius:inherit;user-select:none;-webkit-user-select:none;touch-action:none;cursor:grab;outline-offset:3px;background:#1D1D1F}
    .iv-fit{aspect-ratio:16 / 9}
    @media (max-width:600px) and (orientation:portrait){.iv-fit{aspect-ratio:4 / 5}}
    .iv:active{cursor:grabbing}
    .iv canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
    .iv canvas[hidden]{display:none}
    .iv-tag{position:absolute;left:12px;top:12px;height:30px;padding:0 11px;border-radius:15px;background:var(--ink);color:#FFFFFF;font-size:13px;font-weight:800;display:flex;align-items:center}
    .iv-hint{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);height:34px;padding:0 14px;border-radius:17px;background:rgba(255,255,255,.92);color:var(--ink);font-size:14px;font-weight:700;display:flex;align-items:center;white-space:nowrap;pointer-events:none}
    .iv-play{position:absolute;right:12px;top:12px;height:34px;padding:0 14px;border-radius:17px;border:0;background:#FFFFFF;color:var(--ink);font-size:14px;font-weight:700}
    .iv-zoom{position:absolute;right:12px;bottom:12px;display:flex;flex-direction:column;gap:6px}
    .iv-zoom button{width:40px;height:40px;border-radius:20px;border:0;background:#FFFFFF;color:var(--ink);font-size:22px;font-weight:700;line-height:1}
    .iv-flat{position:absolute;left:12px;right:64px;bottom:14px;color:#FFFFFF;font-size:13px;text-shadow:0 1px 3px rgba(0,0,0,.6)}
    .iv-fail{position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;background:rgba(255,255,255,.9);color:var(--ink)}
    .iv-box{position:relative;border-radius:inherit}
    .iv.editing{cursor:crosshair}
    .iv-dots{position:absolute;inset:0;pointer-events:none;overflow:hidden;border-radius:inherit}
    .iv-dot{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;padding:0;border:3px solid #FFFFFF;border-radius:50%;background:var(--blue-fill);color:#FFFFFF;font:800 13px/24px inherit;
      text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.4);pointer-events:auto;cursor:pointer}
    .iv-dot.damage{background:var(--urgent)}
    .iv-dot.draft{background:#FFFFFF;color:var(--ink);border-color:var(--ink);pointer-events:none}
    .iv-dot.on{transform:scale(1.18)}
    tb-spot-card{position:absolute;left:12px;bottom:12px;width:min(340px,calc(100% - 76px));max-height:calc(100% - 24px);display:block}
    tb-spot-list{display:block;margin-top:10px}
  `,
  template: `
    <div class="iv-box">
    <div class="iv" #box [class.editing]="editing()" tabindex="0" role="slider" [attr.aria-label]="w.insideLabel(title())" aria-valuemin="0" aria-valuemax="359" [attr.aria-valuenow]="facing()"
      [attr.aria-valuetext]="facingText()" [attr.aria-describedby]="hintId" [attr.aria-busy]="!ready()" [class.iv-fit]="ratio() === 'fit'" [style.aspect-ratio]="ratio() === 'fit' ? null : ratio()"
      (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="up($event)" (keydown)="key($event)" (wheel)="wheel($event)"
      (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()" data-testid="inside-view">
      <canvas #canvas aria-hidden="true" [hidden]="flat()" (webglcontextlost)="lost($event)" (webglcontextrestored)="load()"></canvas>
      <canvas #flatCanvas aria-hidden="true" [hidden]="!flat()"></canvas>
      <span class="iv-tag" aria-hidden="true">{{ w.insideTag }}</span>
      @if (failed()) {
        <div class="iv-fail" data-testid="inside-failed"><span>{{ w.insideFailed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.insideAgain }}</button></div>
      } @else if (!ready()) {
        <span class="iv-hint" role="status" data-testid="inside-loading">{{ w.insideLoading }}</span>
      } @else {
        @if (!still() && !editing()) {
          <button type="button" class="iv-play" (pointerdown)="$event.stopPropagation()" (click)="toggle()" [attr.aria-pressed]="playing()" data-testid="inside-play">{{ playing() ? w.stopLooking : w.lookRound }}</button>
        }
        <span class="iv-zoom">
          <button type="button" (pointerdown)="$event.stopPropagation()" (click)="zoom(1.25)" [attr.aria-label]="w.zoomIn" data-testid="inside-zoom-in">+</button>
          <button type="button" (pointerdown)="$event.stopPropagation()" (click)="zoom(0.8)" [attr.aria-label]="w.zoomOut" data-testid="inside-zoom-out">−</button>
        </span>
        @if (flat()) { <span class="iv-flat" data-testid="inside-flat">{{ w.flat }}</span> } @else if (!moved() && !openSpot()) { <span class="iv-hint" aria-hidden="true">{{ w.insideHint }}</span> }
      }
      <span class="sr-only" [id]="hintId">{{ w.insideKeys }}</span>
    </div>
    @if (dots().length) {
      <div class="iv-dots" aria-hidden="true" (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()">
        @for (d of dots(); track d.id) {
          <button type="button" tabindex="-1" class="iv-dot" [class.damage]="d.kind === 'damage'" [class.draft]="d.id <= 0" [class.on]="d.id === openSpot()"
            [style.left.%]="d.x" [style.top.%]="d.y" (click)="pick(d.id, false)" [attr.data-testid]="'inside-dot-' + d.id">{{ d.id > 0 ? d.n : '+' }}</button>
        }
      </div>
    }
    @if (card(); as c) {
      <tb-spot-card [spot]="c" (closed)="closeSpot()" (touchstart)="$event.stopPropagation()" (touchend)="$event.stopPropagation()" />
    }
    </div>
    @if (listed().length && !editing()) {
      <tb-spot-list [spots]="listed()" [open]="openSpot()" [shown]="shown()" [label]="sw.inside" (picked)="pick($event, true)" (toggled)="shown.set(!shown())" />
    }
  `,
})
export class InsideView {
  /** the larger picture's address (4,096 by 2,048) */
  readonly large = input.required<string>();
  /** the smaller (2,048 by 1,024), for a device that can't take the larger */
  readonly small = input<string>('');
  /** where it starts facing: degrees round from the photo's middle */
  readonly heading = input(0);
  readonly title = input('');
  /** the box's shape: "fit" is 16 by 9, and taller on a phone held upright (the listing's viewer) */
  readonly ratio = input('16 / 9');
  /** no "Look round" (the dealer dashboard's preview, where it's turned to choose where it starts) */
  readonly still = input(false);
  /** where it's facing, degrees round from the photo's middle, each time it turns (the dealer dashboard keeps it) */
  readonly turned = output<number>();
  /** its hotspots (the listing's spin.inside.spots); one with an id of 0 or less is the editor's, being placed */
  readonly spots = input<ListingSpot[]>([]);
  /** the dealer's hotspot editor: a tap says where it landed */
  readonly editing = input(false);
  readonly tapped = output<{ yaw: number; pitch: number }>();
  readonly w = INSIDE_VIEW;
  readonly sw = SPOT_WORDS;
  /** the dots showing ("Hide hotspots" takes them away; the list stays) */
  readonly shown = signal(true);
  /** the hotspot whose card is open */
  readonly openSpot = signal<number | null>(null);
  /** the box's size in the page, kept as it's drawn (the dots are placed in it) */
  readonly size = signal({ w: 0, h: 0 });
  readonly listed = computed(() => this.spots().filter((s) => s.id > 0));
  readonly card = computed(() => this.listed().find((s) => s.id === this.openSpot()) ?? null);
  /** each hotspot in view, where it is in the box (percentages across and down); none on the flat photo */
  readonly dots = computed(() => {
    const { w, h } = this.size();
    if (!this.ready() || this.flat() || !w || !h || (!this.shown() && !this.editing())) return [];
    const look = this.look();
    const numbers = new Map(this.listed().map((s, k) => [s.id, k + 1]));
    return this.spots().flatMap((s) => {
      if (s.yaw == null || s.pitch == null) return [];
      const p = insideProject(s.yaw, s.pitch, look, w, h);
      return p ? [{ id: s.id, kind: s.kind, n: numbers.get(s.id) ?? 0, x: Math.round((p.x / w) * 10000) / 100, y: Math.round((p.y / h) * 10000) / 100 }] : [];
    });
  });
  readonly hintId = `iv-${Math.random().toString(36).slice(2, 9)}`;
  readonly look = signal<InsideLook>(insideStart(0));
  readonly ready = signal(false);
  readonly failed = signal(false);
  readonly flat = signal(false);
  readonly moved = signal(false);
  readonly playing = signal(false);
  readonly facing = computed(() => insideFacing(this.look().yaw, this.heading()));
  readonly facingText = computed(() => insideFacingLine(this.facing()));
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  /** a canvas of its own for the flat photo: one that's had the graphics card can't draw it flat */
  private readonly flatCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('flatCanvas');
  private image: HTMLImageElement | null = null;
  private gl: Gl | null = null;
  private frame = 0;
  private play = 0;
  private resize: ResizeObserver | null = null;
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cardPart = viewChild(SpotCard);
  private readonly pointers = new Map<number, { x: number; y: number }>();
  /** where a press started, while it might still be a tap (the editor's) */
  private tap: { id: number; x: number; y: number } | null = null;
  private drag: { from: InsideLook; x: number; y: number } | null = null;
  private pinch: { from: InsideLook; gap: number } | null = null;

  constructor() {
    afterNextRender(() => {
      this.resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.draw()) : null;
      this.resize?.observe(this.box().nativeElement);
      this.load();
    });
    // another photo (taken again on the dealer dashboard) loads again; a new start is where it faces
    effect(() => {
      this.large();
      this.small();
      untracked(() => { if (this.browser && (this.image || this.failed())) this.load(); });
    });
    effect(() => {
      const heading = this.heading();
      untracked(() => { this.look.set(insideStart(heading)); this.draw(); });
    });
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      cancelAnimationFrame(this.frame);
      this.resize?.disconnect();
      this.release();
    });
  }

  /** The picture this device can take, then the view drawn from it (flat where the graphics card can't). */
  load(): void {
    if (!this.browser) return;
    this.failed.set(false);
    this.ready.set(false);
    this.release();
    const canvas = this.canvas().nativeElement;
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false }) as WebGLRenderingContext | null;
    } catch {
      gl = null;
    }
    const most = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0 : 0;
    const src = most >= INSIDE_LIMITS.width || !this.small() ? this.large() : this.small();
    const img = new Image();
    img.decoding = 'async';
    // the photos are the site's own (Fastly's /media), so the graphics card may read them; elsewhere it asks the store
    if (new URL(src, location.href).origin !== location.origin) img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.image !== img) return;
      this.flat.set(!(gl && this.setUp(gl, img)));
      this.ready.set(true);
      this.draw();
    };
    img.onerror = () => { if (this.image === img) this.failed.set(true); };
    this.image = img;
    img.src = src;
  }

  /** The graphics card's program and the photo on it; false where it can't (then it's drawn flat). */
  private setUp(gl: WebGLRenderingContext, img: HTMLImageElement): boolean {
    try {
      const shader = (type: number, source: string) => {
        const s = gl.createShader(type);
        if (!s) throw new Error('shader');
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
        return s;
      };
      const program = gl.createProgram();
      if (!program) return false;
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      const texture = gl.createTexture();
      if (!texture) return false;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (gl.getError() !== gl.NO_ERROR) return false;
      this.gl = { gl, program, texture, buffer, f: gl.getUniformLocation(program, 'f'), yaw: gl.getUniformLocation(program, 'yaw'), pitch: gl.getUniformLocation(program, 'pitch') };
      return true;
    } catch {
      return false;
    }
  }

  private release(): void {
    const g = this.gl;
    if (g && !g.gl.isContextLost()) {
      g.gl.deleteTexture(g.texture);
      g.gl.deleteBuffer(g.buffer);
      g.gl.deleteProgram(g.program);
    }
    this.gl = null;
  }

  /** The graphics card took its drawing back (it does when it's busy elsewhere): flat until it's restored. */
  lost(e: Event): void {
    e.preventDefault();
    this.gl = null;
    this.flat.set(true);
    this.draw();
  }

  /** Draws it once the browser's next frame comes (each change asks for one). */
  private draw(): void {
    if (!this.browser || !this.ready() || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private paint(): void {
    const g = this.gl;
    const canvas = (g ? this.canvas() : this.flatCanvas()).nativeElement;
    const box = this.box().nativeElement;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(box.clientWidth * scale));
    const height = Math.max(1, Math.round(box.clientHeight * scale));
    const size = this.size();
    if (size.w !== box.clientWidth || size.h !== box.clientHeight) this.size.set({ w: box.clientWidth, h: box.clientHeight });
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const look = this.look();
    if (g) {
      const f = insideFocal(look.fov, width, height);
      g.gl.viewport(0, 0, width, height);
      g.gl.uniform2f(g.f, f.x, f.y);
      g.gl.uniform1f(g.yaw, (look.yaw * Math.PI) / 180);
      g.gl.uniform1f(g.pitch, (look.pitch * Math.PI) / 180);
      g.gl.drawArrays(g.gl.TRIANGLES, 0, 3);
      return;
    }
    // flat: the part of the photo the view would cover, carried on from the left where it runs past the right
    const img = this.image;
    const ctx = canvas.getContext('2d');
    if (!img || !ctx) return;
    const c = insideCrop(look, width, height, img.naturalWidth, img.naturalHeight);
    const first = Math.min(c.w, img.naturalWidth - c.x);
    ctx.drawImage(img, c.x, c.y, first, c.h, 0, 0, (first / c.w) * width, height);
    if (first < c.w) ctx.drawImage(img, 0, c.y, c.w - first, c.h, (first / c.w) * width, 0, ((c.w - first) / c.w) * width, height);
  }

  private set(look: InsideLook): void {
    this.look.set(look);
    this.turned.emit(Math.round(look.yaw) % 360);
    this.draw();
  }

  private gap(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  down(e: PointerEvent): void {
    if (!this.ready() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.stop();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) { this.drag = { from: this.look(), x: e.clientX, y: e.clientY }; this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY }; }
    else if (this.pointers.size === 2) { this.drag = null; this.tap = null; this.pinch = { from: this.look(), gap: this.gap() }; }
  }

  move(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const box = this.box().nativeElement;
    if (this.pinch && this.pointers.size >= 2) {
      const gap = this.gap();
      if (this.pinch.gap > 0 && gap > 0) this.set(insideZoom(this.pinch.from, gap / this.pinch.gap));
    } else if (this.drag) {
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.moved.set(true);
      if (Math.abs(dx) + Math.abs(dy) > 6) this.tap = null;
      this.set(insideDrag(this.drag.from, dx, dy, box.clientWidth, box.clientHeight));
    }
  }

  up(e: PointerEvent): void {
    // a tap (not a drag or a pinch) in the editor: where it landed, round from the photo's middle and up
    const t = this.tap;
    if (t && t.id === e.pointerId && this.editing() && e.type === 'pointerup' && !this.flat()) {
      const r = this.box().nativeElement.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) this.tapped.emit(insideAim(e.clientX - r.left, e.clientY - r.top, this.look(), r.width, r.height));
    }
    if (t?.id === e.pointerId) this.tap = null;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    const [rest] = [...this.pointers.values()];
    this.drag = rest ? { from: this.look(), x: rest.x, y: rest.y } : null;
  }

  /** The arrow keys look round and up and down 10 degrees at a time, plus and minus zoom, and Home goes back to the
   *  start: never moving the photo viewer round it on to another photo. */
  key(e: KeyboardEvent): void {
    if (!this.ready()) return;
    const turns: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] };
    let next: InsideLook | null = null;
    if (turns[e.key]) next = insideTurn(this.look(), ...turns[e.key]);
    else if (e.key === '+' || e.key === '=') next = insideZoom(this.look(), 1.25);
    else if (e.key === '-' || e.key === '_') next = insideZoom(this.look(), 0.8);
    else if (e.key === 'Home') next = insideStart(this.heading());
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    this.stop();
    this.moved.set(true);
    this.set(next);
  }

  wheel(e: WheelEvent): void {
    if (!this.ready()) return;
    e.preventDefault();
    this.set(insideZoom(this.look(), Math.exp(-e.deltaY / 500)));
  }

  zoom(factor: number): void {
    this.moved.set(true);
    this.set(insideZoom(this.look(), factor));
  }

  /** A hotspot opened from its dot, or from the list (which turns it to face the hotspot first, and puts the keyboard on
   *  its card). */
  pick(id: number, fromList: boolean): void {
    if (this.openSpot() === id && fromList) { this.openSpot.set(null); return; }
    const s = this.listed().find((x) => x.id === id);
    if (!s) return;
    this.stop();
    if (fromList && s.yaw != null && s.pitch != null) {
      const look = this.look();
      const round = ((((s.yaw - look.yaw) % 360) + 540) % 360) - 180;
      this.moved.set(true);
      this.set(insideTurn(look, round, s.pitch - look.pitch));
    }
    this.openSpot.set(id);
    if (fromList) afterNextRender(() => this.cardPart()?.focus(), { injector: this.injector });
  }

  closeSpot(): void {
    const id = this.openSpot();
    this.openSpot.set(null);
    if (id != null && this.browser) afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-testid="spot-${id}"]`)?.focus(), { injector: this.injector });
  }

  /** "Look round": turning slowly to the right, until stopped. */
  toggle(): void {
    if (this.play) { this.stop(); return; }
    this.openSpot.set(null);
    this.moved.set(true);
    this.playing.set(true);
    let last = performance.now();
    const step = (now: number) => {
      this.set(insideTurn(this.look(), ((now - last) / 1000) * 15, 0));
      last = now;
      this.play = requestAnimationFrame(step);
    };
    this.play = requestAnimationFrame(step);
  }

  private stop(): void {
    if (this.play) cancelAnimationFrame(this.play);
    this.play = 0;
    this.playing.set(false);
  }
}
