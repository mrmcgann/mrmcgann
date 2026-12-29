import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { CHECKS_PAGE, SAMPLE_LIMITS, flagsLine, missedLine, missedReasons, missedRules, type ChecksData, type SampleWaiting } from '@/lib/checkWords';
import { dateTime } from '@/lib/format';
import { SCREEN_LIMITS, screenReason } from '@/lib/screenWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { Site } from '../../core/site';
import { Staff, staffData } from '../../core/staff';
import { Photo } from '../../shared/photo';
import { StaffState } from '../../shared/staff-state';

/**
 * Automatic checks (/admin/checks = GET /api/admin/checks: admin_checks(), migration 170): some of what Claude passed, picked
 * at random, for one of us to say whether it was right (?s= is the queue's); how good its flags and its passes have been,
 * rule by rule; how many a week we look at, and, for an owner, the checks themselves. Dealing with something it missed is
 * done on the listing's own page.
 */
@Component({
  selector: 'tb-admin-checks',
  imports: [RouterLink, Photo, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    h2{font-size:22px;font-weight:800}
    h3{font-size:18px;font-weight:800;margin:0}
    td.num,th.num{text-align:right}
    .ck{display:flex;flex-direction:column;gap:12px}
    .ck.on{outline:3px solid var(--blue);outline-offset:2px}
    .read{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--panel);border-radius:14px;padding:14px 16px;font-size:15px;line-height:1.55;max-height:420px;overflow:auto}
    .shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
    .shots img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;display:block}
    .rules{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}
    .rules label{display:flex;gap:10px;align-items:center;min-height:44px;cursor:pointer}
    .rules input{width:20px;height:20px;flex:none}
    .big{font-size:18px;line-height:1.5;margin:0}
    .how ul{margin:8px 0 0;padding-left:18px;display:grid;gap:6px}
    @media (max-width:560px){.shots{grid-template-columns:repeat(2,minmax(0,1fr))}}
  `,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0;max-width:760px">{{ w.lede }}</p>
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (said(); as s) {
        <div [class]="s.ok ? 'notice ok' : 'notice bad'" [attr.role]="s.ok ? 'status' : 'alert'" data-testid="checks-said">{{ s.text }}@if (s.go; as g) {&nbsp;<a class="blue" [routerLink]="g.path" [queryParams]="g.query" style="font-weight:700" data-testid="checks-go">{{ w.saidMissedGo }}</a>}</div>
      }
      <h2>{{ w.toLook }}</h2>
      @if (d.waiting.length) {
        <p class="muted" style="margin:0">{{ w.toLookLead }}</p>
        @for (x of d.waiting.slice(0, shown); track x.id) {
          <div class="admin-card ck" [class.on]="x.id === one()" [attr.data-testid]="'sample-' + x.id">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline">
              <h3>{{ x.title || '#' + x.lot }}</h3>
              <span class="muted" style="font-size:14px">{{ x.kind === 'question' ? w.question : w.listing }}. {{ w.passed(when(x.checked_at)) }}@if (x.seller?.member; as m) {. {{ w.by(m) }}}</span>
            </div>
            <div class="read" tabindex="0" role="region" [attr.aria-label]="w.toLookLead" data-testid="sample-text">{{ x.text }}</div>
            @if (x.kind === 'listing') {
              <span class="muted" style="font-size:14px" data-testid="sample-saw">{{ w.saw(x.photos.length, x.photos_all) }}</span>
              @if (x.photos.length) {
                <div class="shots" data-testid="sample-photos">@for (p of x.photos; track p.id; let i = $index) {
                  <a [href]="site.photo(p.path)" target="_blank" rel="noopener" [attr.aria-label]="w.photo(i + 1)"><img [tbPhoto]="site.photo(p.path)" photoSizes="220px" [alt]="w.photo(i + 1)" loading="lazy" /></a>
                }</div>
              }
            }
            @if (missing() === x.id) {
              <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:10px" data-testid="sample-missed">
                <legend style="font-weight:800;padding:0">{{ w.which }}</legend>
                <div class="rules">@for (r of rules(x); track r.key) {
                  <label><input type="checkbox" [checked]="picked().includes(r.key)" (change)="pick(r.key)" [attr.data-testid]="'sample-rule-' + r.key" /><span>{{ r.label }}</span></label>
                }</div>
                <label class="field"><span>{{ w.why }}</span><textarea class="input" rows="3" maxlength="500" style="height:auto;padding:12px 14px" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="sample-note"></textarea></label>
                <span class="hint" style="margin:0">{{ w.whyHint }}</span>
                <span class="pill-row">
                  <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="done(x, false)" data-testid="sample-save">{{ w.save }}</button>
                  <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="missing.set(null)">{{ w.back }}</button>
                </span>
              </fieldset>
            } @else {
              <span class="pill-row">
                <button type="button" class="btn btn-dark" [disabled]="busy()" (click)="done(x, true)" data-testid="sample-right">{{ w.right }}</button>
                <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="miss(x)" data-testid="sample-miss">{{ w.missed }}</button>
                @if (x.kind === 'question') { <a class="btn btn-soft" routerLink="/admin/questions" [queryParams]="{ id: x.item }">{{ w.openQuestion }}</a> } @else { <a class="btn btn-soft" [routerLink]="['/admin/listings', x.lot]">{{ w.open }}</a> }
              </span>
            }
          </div>
        }
        @if (d.waiting.length > shown) { <span class="muted" data-testid="checks-more">{{ w.more(d.waiting.length - shown) }}</span> }
      } @else {
        <div class="notice" data-testid="checks-none">{{ d.settings?.on === false ? w.checksOff : d.settings?.sample === 0 ? w.noneOff : w.none }}</div>
      }

      <h2 style="margin-top:8px">{{ w.results }}</h2>
      <div class="dash2">
        <div class="admin-card ck" data-testid="checks-passes">
          <h3>{{ w.passedTitle }}</h3><span class="muted" style="font-size:14px">{{ w.overYear }}</span>
          @for (s of d.samples; track s.kind) { <p class="big" [attr.data-testid]="'checks-passes-' + s.kind">{{ passes(s.kind, s.n, s.missed) }}</p> }
          <span class="hint" style="margin:0">{{ w.range }}</span>
        </div>
        <div class="admin-card ck" data-testid="checks-flags">
          <h3>{{ w.flagsTitle }}</h3><span class="muted" style="font-size:14px">{{ w.over(limits.window) }}</span>
          <p class="big">{{ w.checked(d.checked.listing, d.checked.question) }} {{ w.flagged(d.flags.n, d.checked.listing + d.checked.question) }}</p>
          <p class="big" data-testid="checks-flags-line">{{ flags(d.flags) }}</p>
          @if (d.flags.gone || d.flags.waiting) { <span class="muted">{{ w.gone(d.flags.gone) }} {{ w.waiting(d.flags.waiting) }}</span> }
          @if (d.flags.waiting) { <a class="blue" routerLink="/admin/queue" [queryParams]="{ kind: 'check' }" style="font-weight:700">{{ w.toQueue }}</a> }
        </div>
      </div>

      @if (d.rules.length) {
        <div class="admin-card ck" data-testid="checks-rules">
          <h3>{{ w.rules }}</h3><span class="hint" style="margin:0">{{ w.rulesLead }}</span>
          <div style="overflow-x:auto"><table class="table"><thead><tr>@for (c of w.ruleColumns; track c; let i = $index) { <th [class.num]="i > 0">{{ c }}</th> }</tr></thead>
            <tbody>@for (r of d.rules; track r.reason) { <tr><td>{{ rule(r.reason) }}</td><td class="num">{{ r.flagged }}</td><td class="num">{{ r.right }}</td><td class="num">{{ r.fine }}</td>
              <td class="num" [style.font-weight]="r.missed ? 700 : null">{{ r.missed }}</td></tr> }</tbody></table></div>
        </div>
      }
      @if (d.models.length > 1) {
        <div class="admin-card ck"><h3>{{ w.models }}</h3>
          <div style="overflow-x:auto"><table class="table"><thead><tr>@for (c of w.modelColumns; track c; let i = $index) { <th [class.num]="i > 0">{{ c }}</th> }</tr></thead>
            <tbody>@for (m of d.models; track m.model) { <tr><td>{{ m.model }}</td><td class="num">{{ m.checked }}</td><td class="num">{{ m.flagged }}</td><td class="num">{{ m.sampled }}</td><td class="num">{{ m.missed }}</td></tr> }</tbody></table></div>
        </div>
      }
      <div class="dash2">
        <div class="admin-card ck" data-testid="checks-misses">
          <h3>{{ w.misses }}</h3>
          @for (m of d.missed; track m.id) {
            <div style="display:flex;flex-direction:column;gap:2px">
              <b>@if (m.lot) { <a class="blue" [routerLink]="['/admin/listings', m.lot]">{{ m.title || '#' + m.lot }}</a> } @else { {{ m.title }} }@if (m.up) { <span class="tag" style="margin-left:8px">{{ w.stillUp }}</span> }</b>
              <span>{{ m.note }}</span><span class="muted" style="font-size:14px">{{ w.missedOn(reasons(m.reasons), m.by, when(m.at)) }}</span>
            </div>
          } @empty { <span class="muted">{{ w.missesNone }}</span> }
        </div>
        @if (d.down_n) {
          <div class="admin-card ck" data-testid="checks-down">
            <h3>{{ w.down }}</h3><span class="hint" style="margin:0">{{ w.downLead(d.down_n) }}</span>
            @for (x of d.down; track x.lot) { <div style="display:flex;flex-direction:column;gap:2px"><b><a class="blue" [routerLink]="['/admin/listings', x.lot]">{{ x.title || '#' + x.lot }}</a></b><span>{{ x.why }}</span><span class="muted" style="font-size:14px">{{ when(x.at) }}</span></div> }
          </div>
        }
      </div>

      <div class="dash2">
        <div class="admin-card ck" data-testid="checks-settings">
          <h3>{{ w.settings }}</h3>
          <label class="field"><span>{{ w.week }}</span><input class="input" type="number" min="0" [max]="limits.most" style="max-width:140px" [value]="week() ?? d.settings?.sample ?? limits.week" (input)="week.set($any($event.target).value)" data-testid="checks-week" /></label>
          <span class="hint" style="margin:0">{{ w.weekHint }}</span>
          <button type="button" class="btn btn-soft" style="align-self:flex-start" [disabled]="busy()" (click)="saveWeek()" data-testid="checks-week-save">{{ w.saveWeek }}</button>
          <h3 style="margin-top:8px">{{ w.checksTitle }}</h3>
          <span data-testid="checks-on">{{ d.settings?.on === false ? w.checksAreOff : w.checksOn }}</span>
          @if (owner()) {
            @if (sure()) { <span style="font-weight:700">{{ w.turnOffAsk }}</span> }
            <span class="pill-row">
              <button type="button" class="btn btn-soft" [disabled]="busy()" (click)="turn(d.settings?.on === false)" data-testid="checks-switch">{{ d.settings?.on === false ? w.turnOn : w.turnOff }}</button>
              @if (sure()) { <button type="button" class="linkbtn" (click)="sure.set(false)">{{ w.back }}</button> }
            </span>
            <label class="field"><span>{{ w.photos }}</span><input class="input" type="number" min="0" [max]="photosMax" style="max-width:140px" [value]="d.settings?.photos ?? 12" (change)="save({ photos: num($any($event.target).value) }, null)" data-testid="checks-photos" /></label>
            <span class="hint" style="margin:0">{{ w.photosHint }}</span>
          } @else { <span class="hint" style="margin:0">{{ w.ownerOnly }}</span> }
        </div>
        <div class="admin-card ck how"><h3>{{ w.how }}</h3><ul>@for (l of w.howLines; track l) { <li>{{ l }}</li> }</ul></div>
      </div>
    }
  `,
})
export class AdminChecksPage {
  private readonly api = inject(Api);
  private readonly route = inject(ActivatedRoute);
  private readonly staff = inject(Staff);
  readonly site = inject(Site);
  readonly w = CHECKS_PAGE;
  readonly limits = SAMPLE_LIMITS;
  readonly photosMax = SCREEN_LIMITS.photosMax;
  /** how many are shown at once: the next come as each is dealt with */
  readonly shown = 3;
  /** the queue's one, picked out */
  readonly one = toSignal(this.route.queryParamMap.pipe(map((q) => Number(q.get('s')) || null)), { initialValue: null });
  readonly page = staffData(async () => {
    const d = await firstValueFrom(this.api.get<ChecksData>('/api/admin/checks'));
    const one = untracked(this.one);
    // the queue's one first
    return { ...d, waiting: [...d.waiting].sort((a, b) => Number(b.id === one) - Number(a.id === one)) };
  });
  readonly missing = signal<number | null>(null);
  readonly picked = signal<string[]>([]);
  readonly note = signal('');
  readonly week = signal<string | null>(null);
  readonly sure = signal(false);
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string; go?: { path: string; query: Record<string, string> } } | null>(null);
  readonly owner = computed(() => this.staff.roles().includes('owner'));
  readonly rules = (x: SampleWaiting) => missedRules(x.kind);
  readonly rule = screenReason;
  readonly reasons = missedReasons;
  readonly passes = missedLine;
  readonly flags = flagsLine;
  readonly when = dateTime;
  readonly num = Number;

  constructor() {
    privatePage(this.w.title);
    effect(() => { this.one(); untracked(() => void this.page.load()); });
  }

  miss(x: SampleWaiting): void {
    this.picked.set([]);
    this.note.set('');
    this.missing.set(x.id);
  }

  pick(key: string): void { this.picked.update((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key])); }

  async done(x: SampleWaiting, right: boolean): Promise<void> {
    await this.post('/api/admin/screen-sample', { sampleId: x.id, right, reasons: right ? [] : this.picked(), note: right ? null : this.note() }, right
      ? { ok: true, text: this.w.saidRight }
      : { ok: true, text: this.w.saidMissed, go: x.kind === 'question' ? { path: '/admin/questions', query: { id: x.item } } : { path: `/admin/listings/${x.lot}`, query: {} } });
  }

  async saveWeek(): Promise<void> {
    const n = Number(this.week() ?? this.page.data()?.settings?.sample ?? this.limits.week);
    await this.save({ sample: n }, this.w.savedWeek(n));
  }

  /** turning them off is asked first */
  async turn(on: boolean): Promise<void> {
    if (!on && !this.sure()) { this.sure.set(true); return; }
    await this.save({ on }, on ? this.w.checksOn : this.w.checksAreOff);
  }

  async save(p: Record<string, unknown>, text: string | null): Promise<void> { await this.post('/api/admin/screen-settings', p, text ? { ok: true, text } : null); }

  private async post(path: string, body: Record<string, unknown>, said: { ok: boolean; text: string; go?: { path: string; query: Record<string, string> } } | null): Promise<void> {
    this.busy.set(true);
    this.said.set(null);
    try {
      await firstValueFrom(this.api.post(path, body));
      this.missing.set(null);
      this.sure.set(false);
      this.week.set(null);
      this.said.set(said);
      await this.page.load();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
