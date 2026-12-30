import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, firstValueFrom, map, of, switchMap, tap } from 'rxjs';
import {
  VALUE_CATEGORIES, VALUE_PAGE, VALUE_PLATE, askFrom, askParams, askReady, cleanKm, plateNotes, plateTopUp, plateView, startParams, valueHasKm, valueMakes, valueMark, valueModels, valueTitle, valueView,
  valueWhat, valueYears, type CarValue, type PlateValue, type ValueAsk, type ValueCategory,
} from '@/lib/carValue';
import { CAT } from '@/lib/categories';
import { STATE_PLACES } from '@/lib/stores';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { pageMeta } from '../core/meta';
import { Session } from '../core/session';
import type { VehicleConfig } from '../core/vehicle';
import { CarArt } from '../shared/car-art';
import { routeOf } from '../shared/links';

/** GET /api/app/config, as far as this page needs it. */
interface Config { value?: { on: boolean; shown: boolean; plates: boolean }; vehicle?: VehicleConfig; balance?: { minTopup: number } }
/** What's shown for what was asked: an answer, or why there isn't one. */
type Answer = { v: CarValue; ask: ValueAsk } | { failed: true };

/**
 * Value my car (/value-my-car; migration 161, register section 115), the way the reference site does it: selling or buying, what it is,
 * and what ones like it are worth, as a lower, middle and higher price, with where they come from; then what changes it, and
 * what to do next. By make, model, year and kilometres the address says what's asked, so an answer can be shared and is there
 * before any script runs. By number plate (while a valuer's connected) it's asked in a request of its own, by a member who's
 * authenticated: a plate is never in an address.
 */
@Component({
  selector: 'tb-value-page',
  imports: [RouterLink, CarArt],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .vm{max-width:1160px;padding-block:clamp(36px,5vw,64px);display:flex;flex-direction:column;gap:clamp(36px,5vw,64px)}
    .vm-top{display:grid;grid-template:"say show" auto "ask show" 1fr / minmax(0,1.05fr) minmax(0,1fr);gap:26px clamp(28px,4vw,56px);align-items:start}
    .vm-say{grid-area:say;display:flex;flex-direction:column;gap:14px}
    .vm-ask{grid-area:ask;gap:20px}
    .vm-show{grid-area:show;min-width:0;height:100%;display:flex;flex-direction:column;gap:20px}
    .vm fieldset{border:0;margin:0;padding:0;min-width:0;display:flex;flex-direction:column;gap:9px}
    .vm legend{font-size:14px;font-weight:700;padding:0;margin:0 0 9px}
    .vm fieldset .chips button{padding:0 20px}
    /* before anything's asked: the kind of thing it is, on its own colour */
    .vm-art{border-radius:40px;padding:clamp(28px,3vw,40px);height:100%;min-height:300px;display:grid;place-items:center}
    .vm-art tb-car-art{display:block;width:min(100%,460px)}
    /* what it's worth */
    .vm-worth{border-radius:40px;padding:clamp(26px,4vw,44px);display:flex;flex-direction:column;gap:18px;color:var(--ink);scroll-margin-top:110px;outline-offset:4px}
    .vm-worth h2{font-size:clamp(19px,2vw,23px);font-weight:800;letter-spacing:-0.02em;margin:0;overflow-wrap:anywhere}
    .vm-worth dl{margin:0;display:grid;grid-template:"mid mid" auto "low high" auto / 1fr 1fr;row-gap:14px}
    /* the price over its name, though its name is read first */
    .vm-worth dl > div{display:flex;flex-direction:column}
    .vm-worth dt{order:1}
    .vm-worth dt{font-size:15px;font-weight:700}
    .vm-worth dd{margin:0;font-weight:800;letter-spacing:-0.04em;font-size:clamp(22px,2.4vw,28px);line-height:1.1}
    .vm-mid{grid-area:mid}.vm-mid dd{font-size:clamp(60px,8vw,104px);letter-spacing:-0.06em;line-height:.95}.vm-mid dt{margin-top:10px}
    .vm-low{grid-area:low}.vm-high{grid-area:high;text-align:right}
    .vm-worth .vm-line{order:2;position:relative;height:14px;border-radius:7px;background:rgba(29,29,31,.16);margin-top:22px}
    .vm-line i{position:absolute;top:-7px;width:28px;height:28px;margin-left:-14px;border-radius:14px;background:var(--ink);border:6px solid var(--sun)}
    .vm-worth p{margin:0;font-size:16px;line-height:1.5}
    .vm-worth .vm-isnt{font-size:14px;color:var(--ink2)}
    .vm-next{gap:14px}
    .vm-next h2{font-size:24px;font-weight:800;letter-spacing:-0.03em;margin:0}
    .vm-next p{margin:0}
    .vm-links{display:flex;flex-direction:column;align-items:flex-start;gap:8px;font-weight:700}
    .vm-changes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px clamp(24px,4vw,56px)}
    .vm-changes h2{grid-column:1/-1}
    .vm-changes h3{font-size:20px;font-weight:800;margin:0 0 10px}
    .vm-changes ul{margin:0;padding:0;list-style:none}
    .vm-changes li{padding:12px 0;border-top:1px solid var(--line);font-size:17px}
    @media (max-width:900px){.vm-top{grid-template:"say" "ask" "show" / minmax(0,1fr)}.vm-art{min-height:0;border-radius:32px;height:auto}.vm-worth{border-radius:32px}}
    @media (max-width:560px){.vm-changes{grid-template-columns:minmax(0,1fr)}.vm fieldset .chips button{padding:0 16px}}
  `,
  template: `
    <div class="wrap vm">
      <div class="vm-top">
        <div class="vm-say">
          <h1 class="d2">{{ heading() }} <span class="serif" style="color:var(--blue)">{{ w.worth }}</span></h1>
          <p class="lede" style="margin:0" data-testid="value-lede">{{ byPlate() ? pw.lede : w.lede }}</p>
        </div>

        @if (off()) {
          <div class="soft vm-ask" data-testid="value-off"><b style="font-size:20px">{{ w.off }}</b><a class="more" routerLink="/auctions">{{ w.closed }} ›</a></div>
        } @else {
          <form class="soft vm-ask" method="get" action="/value-my-car" (submit)="submit($event)" data-testid="value-form">
            <fieldset><legend>{{ w.why }}</legend>
              <div class="chips">
                <button type="button" [attr.aria-pressed]="!f().buying" (click)="set({ buying: false })" data-testid="value-selling">{{ w.selling }}</button>
                <button type="button" [attr.aria-pressed]="f().buying" (click)="set({ buying: true })" data-testid="value-buying">{{ w.buying }}</button>
              </div>
            </fieldset>
            @if (plates()) {
              <div class="chips" role="group" [attr.aria-label]="pw.byDetails + ', ' + pw.byPlate">
                <button type="button" [attr.aria-pressed]="!byPlate()" (click)="by(false)" data-testid="value-by-details">{{ pw.byDetails }}</button>
                <button type="button" [attr.aria-pressed]="byPlate()" (click)="by(true)" data-testid="value-by-plate">{{ pw.byPlate }}</button>
              </div>
            }
            @if (byPlate()) {
              @if (session.signedIn() === false) {
                <a class="btn btn-blue" routerLink="/signin" [queryParams]="{ next: '/value-my-car' }" data-testid="value-signin">{{ pw.logIn }}</a>
              } @else if (session.signedIn() && !authenticated()) {
                <div class="notice" data-testid="value-topup">{{ topUp() }} <a class="blue" routerLink="/account/balance" [queryParams]="{ back: '/value-my-car' }" style="font-weight:700">{{ pw.topUpGo }}</a></div>
              } @else {
                <div class="grid2">
                  <label class="field"><span>{{ pw.plate }}</span><input class="input" [value]="plate()" (input)="plate.set($any($event.target).value)" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" data-testid="value-plate" /></label>
                  <label class="field"><span>{{ pw.state }}</span>
                    <select class="input" (change)="state.set($any($event.target).value)" data-testid="value-state">
                      <option value="" [selected]="!state()"></option>
                      @for (s of states; track s[0]) { <option [value]="s[0]" [selected]="state() === s[0]">{{ s[1] }}</option> }
                    </select></label>
                </div>
                <label class="field"><span>{{ w.km }}</span><input class="input" inputmode="numeric" [value]="f().km" (input)="set({ km: $any($event.target).value })" maxlength="10" data-testid="value-plate-km" /><span class="hint">{{ w.kmHint }}</span></label>
                <span class="hint">{{ notes.join(' ') }}</span>
              }
            } @else {
              <fieldset><legend>{{ w.what }}</legend>
                <input type="hidden" name="cat" [value]="f().cat" />
                <div class="chips">
                  @for (k of kinds; track k) { <button type="button" [attr.aria-pressed]="f().cat === k" (click)="kind(k)" [attr.data-testid]="'value-kind-' + k">{{ w.kinds[k] }}</button> }
                </div>
              </fieldset>
              <div class="grid2">
                <label class="field"><span>{{ w.make }}</span>
                  <select class="input" name="make" (change)="make($any($event.target).value)" data-testid="value-make">
                    <option value="" [selected]="!f().make"></option>
                    @for (m of makes(); track m) { <option [value]="m" [selected]="f().make === m">{{ m }}</option> }
                  </select></label>
                <label class="field"><span>{{ w.model }}</span>
                  <select class="input" name="model" (change)="set({ model: $any($event.target).value })" [disabled]="hydrated() && !f().make" data-testid="value-model">
                    <option value="" [selected]="!f().model"></option>
                    @for (m of models(); track m) { <option [value]="m" [selected]="f().model === m">{{ m }}</option> }
                  </select></label>
                <label class="field"><span>{{ w.year }}</span>
                  <select class="input" name="year" (change)="set({ year: $any($event.target).value })" data-testid="value-year">
                    <option value="" [selected]="!f().year"></option>
                    @for (y of years; track y) { <option [value]="y" [selected]="f().year === '' + y">{{ y }}</option> }
                  </select></label>
                @if (hasKm()) {
                  <label class="field"><span>{{ w.km }}</span><input class="input" name="km" inputmode="numeric" [value]="f().km" (input)="set({ km: $any($event.target).value })" maxlength="10" data-testid="value-km" /><span class="hint">{{ w.kmHint }}</span></label>
                }
              </div>
            }
            @if (err()) { <div class="notice bad" role="alert" data-testid="value-error">{{ err() }}</div> }
            @if (!byPlate() || authenticated()) {
              <button type="submit" class="btn btn-blue" [disabled]="busy()" data-testid="value-go">{{ busy() ? (byPlate() ? pw.loading : w.loading) : byPlate() ? pw.go : w.go }}</button>
            }
          </form>
        }

        <div class="vm-show">
          @if (shown(); as s) {
            <section #worth [class]="'vm-worth ' + (s.prices ? 'bg-sun' : 'soft')" tabindex="-1" aria-labelledby="vm-what" data-testid="value-answer">
              <h2 id="vm-what">{{ s.what }}</h2>
              @if (s.prices; as p) {
                <dl>
                  <div class="vm-mid"><dt>{{ w.mid }}</dt><dd data-testid="value-mid">{{ p.mid }}</dd><dd class="vm-line" aria-hidden="true"><i [style.left.%]="s.mark"></i></dd></div>
                  <div class="vm-low"><dt>{{ w.low }}</dt><dd data-testid="value-low">{{ p.low }}</dd></div>
                  <div class="vm-high"><dt>{{ w.high }}</dt><dd data-testid="value-high">{{ p.high }}</dd></div>
                </dl>
              }
              @for (l of s.lines; track $index) { <p>{{ l }}</p> }
              @if (s.prices) { <p class="vm-isnt" data-testid="value-isnt">{{ s.isnt }}</p> }
            </section>
            @if (f().buying) {
              <div class="soft vm-next" data-testid="value-next">
                <h2>{{ w.buyTitle }}</h2>
                <p>{{ w.buyLine }}</p>
                @if (s.search; as h) { <a class="btn btn-blue" style="align-self:flex-start" [routerLink]="routeOf(h).path" [queryParams]="routeOf(h).query" data-testid="value-search">{{ w.buyGo }}</a> }
                <span class="vm-links">
                  @if (s.closed; as h) { <a class="blue" [routerLink]="routeOf(h).path" [queryParams]="routeOf(h).query">{{ w.closed }} ›</a> }
                  @if (beside()?.inspections) { <a class="blue" routerLink="/inspections" data-testid="value-inspect">{{ w.inspect }} ›</a> }
                  @if (beside()?.report) { <a class="blue" routerLink="/history-report" data-testid="value-report">{{ w.report }} ›</a> }
                </span>
              </div>
            } @else {
              <div class="soft vm-next" data-testid="value-next">
                <h2>{{ w.sellTitle }}</h2>
                <p>{{ w.sellLine }}</p>
                <a class="btn btn-blue" style="align-self:flex-start" routerLink="/sell/new" [queryParams]="s.start" data-testid="value-start">{{ w.sellGo }}</a>
                <span class="vm-links">
                  <a class="blue" routerLink="/sell" fragment="fees">{{ w.fees }} ›</a>
                  @if (s.search; as h) { <a class="blue" [routerLink]="routeOf(h).path" [queryParams]="routeOf(h).query" data-testid="value-search">{{ w.buyGo }} ›</a> }
                  @if (s.closed; as h) { <a class="blue" [routerLink]="routeOf(h).path" [queryParams]="routeOf(h).query">{{ w.closed }} ›</a> }
                </span>
              </div>
            }
          } @else if (failed()) {
            <section #worth class="vm-worth soft" tabindex="-1" data-testid="value-failed"><p>{{ w.failed }}</p></section>
          } @else {
            <span [class]="'vm-art bg-' + backdrop()" aria-hidden="true"><tb-car-art [type]="art()" /></span>
          }
        </div>
      </div>

      <section class="vm-changes" style="padding-block:0" data-testid="value-changes">
        <h2 class="d3">{{ w.changes }}</h2>
        <div><h3>{{ w.more }}</h3><ul>@for (x of w.moreList; track x) { <li>{{ x }}</li> }</ul></div>
        <div><h3>{{ w.less }}</h3><ul>@for (x of w.lessList; track x) { <li>{{ x }}</li> }</ul></div>
      </section>
    </div>
  `,
})
export class ValuePage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  readonly session = inject(Session);
  readonly w = VALUE_PAGE;
  readonly pw = VALUE_PLATE;
  readonly kinds = VALUE_CATEGORIES;
  readonly years = valueYears();
  readonly states = Object.entries(STATE_PLACES);
  readonly notes = plateNotes();
  readonly routeOf = routeOf;

  /** what's on: null until the API has said (on if it can't be asked, and then its answer says) */
  private readonly config = toSignal<Config | null>(this.api.extra<Config>('/api/app/config').pipe(catchError(() => of({} as Config))), { initialValue: null });
  readonly off = computed(() => this.config()?.value?.on === false || this.gone());
  readonly plates = computed(() => this.config()?.value?.plates === true);
  readonly beside = computed(() => this.config()?.vehicle ?? null);
  readonly topUp = computed(() => plateTopUp(this.config()?.balance?.minTopup ?? 10));
  readonly authenticated = computed(() => this.session.profile()?.authenticated === true);
  /** before any script runs, every model of the make in the address can be chosen; after, only once there's a make */
  readonly hydrated = signal(false);

  private readonly query = toSignal(this.route.queryParamMap.pipe(map((q) => askFrom((k) => q.get(k)))), { requireSync: true });
  /** the form: what the address asks for, then what they change */
  readonly f = signal<ValueAsk>(this.query());
  readonly byPlate = signal(false);
  readonly plate = signal('');
  readonly state = signal('');
  readonly err = signal('');
  readonly busy = signal(false);
  private readonly gone = signal(false);
  private readonly valued = signal<PlateValue | null>(null);
  private readonly answer = toSignal<Answer | null>(this.route.queryParamMap.pipe(
    map((q) => askFrom((k) => q.get(k))),
    tap((ask) => { if (askReady(ask)) this.busy.set(true); }),
    switchMap((ask) => (askReady(ask) ? this.api.get<CarValue>('/api/value', this.asked(ask)).pipe(map((v): Answer => ({ v, ask })), catchError((e: { status?: number }) => { if (e?.status === 404) this.gone.set(true); return of<Answer>({ failed: true }); })) : of(null))),
    tap(() => this.busy.set(false)),
  ), { initialValue: null });
  private readonly worth = viewChild<ElementRef<HTMLElement>>('worth');
  /** they asked, so the answer's gone to once it's there */
  private readonly wanted = signal(false);

  readonly heading = computed(() => valueTitle(this.f().cat));
  readonly makes = computed(() => valueMakes(this.f().cat));
  readonly models = computed(() => valueModels(this.f().make, this.f().cat));
  readonly hasKm = computed(() => valueHasKm(this.f().cat));
  readonly backdrop = computed(() => CAT[this.f().cat].backdrop);
  readonly art = computed(() => CAT[this.f().cat].silhouette);
  readonly failed = computed(() => { const a = this.answer(); return !this.byPlate() && !!a && 'failed' in a; });

  /** What it's worth, however it was asked. */
  readonly shown = computed(() => {
    if (this.off()) return null;
    if (this.byPlate()) {
      const v = this.valued();
      if (!v) return null;
      const list = v.list?.make ? v.list : null, year = v.year ? String(v.year) : '';
      const near = list?.model && year ? { cat: list.cat, make: list.make!, model: list.model, ymin: String(Number(year) - 2), ymax: String(Number(year) + 2) } : null;
      return { ...plateView(v), isnt: VALUE_PLATE.isnt, mark: valueMark(v), search: near ? `/auctions?${new URLSearchParams(near)}` : null, closed: near ? `/auctions?${new URLSearchParams({ ...near, view: 'closed' })}` : null,
        start: startParams({ make: list?.make ?? v.make, model: list?.model ?? v.model, year, km: v.km == null ? '' : String(v.km), variant: v.variant }) };
    }
    const a = this.answer();
    if (!a || 'failed' in a || a.v.why) return null;
    return { ...valueView(a.v, a.ask), what: valueWhat(a.ask), isnt: VALUE_PAGE.isnt, mark: a.v.sold ? valueMark(a.v.sold) : 50, search: a.v.search ?? null, closed: a.v.closed ?? null, start: startParams(a.ask) };
  });

  constructor() {
    pageMeta()({ title: VALUE_PAGE.meta, description: VALUE_PAGE.description, path: '/value-my-car' });
    afterNextRender(() => this.hydrated.set(true));
    // the address changed (an answer asked for, or back to an earlier one): the form says what it asks
    effect(() => { const q = this.query(); untracked(() => this.f.set(q)); });
    // on to the answer once it's there: a phone has it under the form, and a screen reader hears what it's for
    effect(() => {
      if (!this.wanted() || this.busy() || !(this.shown() || this.failed())) return;
      untracked(() => this.wanted.set(false));
      afterNextRender(() => {
        const at = this.worth()?.nativeElement;
        at?.focus({ preventScroll: true });
        at?.scrollIntoView?.({ block: 'nearest' });
      }, { injector: this.injector });
    });
  }

  private asked(a: ValueAsk): Record<string, string> {
    return { cat: a.cat, make: a.make, model: a.model, year: a.year, ...(a.km ? { km: a.km } : {}) };
  }

  set(p: Partial<ValueAsk>): void { this.f.update((x) => ({ ...x, ...p })); this.err.set(''); }
  kind(cat: ValueCategory): void { if (cat !== this.f().cat) this.set({ cat, make: '', model: '', ...(valueHasKm(cat) ? {} : { km: '' }) }); }
  make(make: string): void { this.set({ make, model: valueModels(make, this.f().cat).includes(this.f().model) ? this.f().model : '' }); }
  by(plate: boolean): void { this.byPlate.set(plate); this.err.set(''); }

  async submit(e: Event): Promise<void> {
    e.preventDefault();
    if (this.busy()) return;
    this.err.set('');
    if (this.byPlate()) { await this.lookUp(); return; }
    const ask = { ...this.f(), km: cleanKm(this.f().km) };
    if (!askReady(ask)) { this.err.set(VALUE_PAGE.need); return; }
    await this.router.navigate([], { relativeTo: this.route, queryParams: askParams(ask) });
    this.wanted.set(true);
  }

  /** One by its number plate: asked in the body, never the address. */
  private async lookUp(): Promise<void> {
    this.busy.set(true);
    try {
      const r = await firstValueFrom(this.api.post<{ value: PlateValue }>('/api/value/plate', { plate: this.plate(), state: this.state(), km: cleanKm(this.f().km) }));
      this.valued.set(r.value);
      this.wanted.set(true);
    } catch (x) {
      this.valued.set(null);
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
