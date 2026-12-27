import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { FORMS_PAGE, type StoreForms } from '@/lib/dealerWords';
import { HALF_HOURS, HOURS_DAYS, REPLY_DEFAULTS, REPLY_WORDS, badReplyWord, enquiryTime, fillReply, hasHours, replyBody, zoneCity } from '@/lib/enquiries';
import { formsRightsProblem } from '@/lib/listingWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

type Day = { open: boolean; from: string; to: string };

/**
 * Enquiry forms (/dealer/enquiry-forms; migration 79, as the reference site's dealers set theirs up in the dealer tool): the
 * business's opening hours (shown on its store's page; buyers choose viewing times from them, and they decide which
 * automatic reply goes), its "Arrange a viewing" form and what it says, its trade-in form, and its automatic reply with a
 * preview filled in as a buyer gets it. Saved together (store_forms_save() checks every part again). What the viewing
 * form and the reply say never takes away the business's buyers' rights (migration 114): said before anything's sent.
 */
@Component({
  selector: 'tb-dealer-forms',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .ef-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .ef-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .ef-hours{display:flex;flex-direction:column;min-width:0;max-width:640px}
    .ef-day{display:grid;grid-template-columns:120px 86px minmax(0,1fr) minmax(0,1fr);gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}
    .ef-day:last-child{border-bottom:0}
    .ef-day select{height:42px}
    .ef-shut{grid-column:3/-1;color:var(--muted);font-size:14px;font-weight:600}
    .ef-words{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0;padding:0;list-style:none;font-size:14px}
    .ef-words code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;padding:2px 6px;border-radius:6px;background:var(--panel)}
    .ef-preview{white-space:pre-wrap;overflow-wrap:anywhere;font-size:15px;line-height:1.5;padding:16px 18px;border-radius:16px;background:var(--panel);margin:0}
    @media (max-width:560px){.ef-day{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.ef-day .checkrow{justify-self:end}.ef-shut{grid-column:1/-1}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (failed()) {
      <div class="empty" data-testid="ef-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!forms()) {
      <p class="muted">{{ w.loading }}</p>
    } @else {
      @if (!forms()!.store.live) { <div class="notice" data-testid="ef-not-live">{{ w.notLive }}</div> }
      <form (submit)="save($event)" novalidate style="display:flex;flex-direction:column;gap:28px">
        <!-- opening hours -->
        <div class="admin-card ef-card" role="region" aria-labelledby="ef-hours-h" data-testid="ef-hours">
          <h3 id="ef-hours-h">{{ w.hoursTitle }}</h3>
          <p class="muted" style="margin:0;max-width:72ch">{{ w.hoursLede(city()) }}</p>
          <div class="ef-hours">
            @for (d of week; track d[0]) {
              @let h = hours()[d[0]];
              <div class="ef-day" [attr.data-testid]="'ef-day-' + d[0]">
                <b>{{ d[1] }}</b>
                <label class="checkrow" style="font-size:14px"><input type="checkbox" [checked]="h.open" (change)="setDay(d[0], { open: $any($event.target).checked })" [attr.data-testid]="'ef-open-' + d[0]" />{{ w.open }}</label>
                @if (h.open) {
                  <select class="input ef-from" [attr.aria-label]="d[1] + ': ' + w.opens" (change)="setDay(d[0], { from: $any($event.target).value })" [attr.data-testid]="'ef-from-' + d[0]">
                    @for (t of halfHours; track t) { <option [value]="t" [selected]="t === h.from">{{ time(t) }}</option> }
                  </select>
                  <select class="input ef-to" [attr.aria-label]="d[1] + ': ' + w.closes" (change)="setDay(d[0], { to: $any($event.target).value })" [attr.data-testid]="'ef-to-' + d[0]">
                    @for (t of halfHours; track t) { <option [value]="t" [selected]="t === h.to">{{ time(t) }}</option> }
                  </select>
                } @else {
                  <span class="ef-shut">{{ w.closed }}</span>
                }
              </div>
            }
          </div>
          <div><button type="button" class="btn btn-soft" style="height:40px;font-size:14px" (click)="sameWeek()" data-testid="ef-same-week">{{ w.sameWeek }}</button></div>
        </div>

        <!-- arrange a viewing -->
        <div class="admin-card ef-card" role="region" aria-labelledby="ef-viewing-h" data-testid="ef-viewing">
          <h3 id="ef-viewing-h">{{ w.viewingTitle }}</h3>
          <p class="muted" style="margin:0;max-width:72ch">{{ w.viewingLede }}</p>
          <label class="checkrow"><input type="checkbox" [checked]="viewings()" (change)="viewings.set($any($event.target).checked)" data-testid="ef-viewings" />{{ w.viewingOn }}</label>
          @if (viewings() && !anyOpen()) { <div class="notice" role="status" data-testid="ef-needs-hours">{{ w.needsHours }}</div> }
          <label class="field"><span>{{ w.viewingNote }}</span>
            <textarea class="input" maxlength="300" style="min-height:72px" [value]="note()" (input)="note.set($any($event.target).value)" data-testid="ef-note"></textarea>
            <span class="hint">{{ w.viewingNoteHint }}</span>
          </label>
        </div>

        <!-- trade-ins -->
        <div class="admin-card ef-card" role="region" aria-labelledby="ef-trade-h" data-testid="ef-trade">
          <h3 id="ef-trade-h">{{ w.tradeTitle }}</h3>
          <p class="muted" style="margin:0;max-width:72ch">{{ w.tradeLede }}</p>
          <label class="checkrow"><input type="checkbox" [checked]="tradeIns()" (change)="tradeIns.set($any($event.target).checked)" data-testid="ef-trade-ins" />{{ w.tradeOn }}</label>
        </div>

        <!-- the automatic reply -->
        <div class="admin-card ef-card" role="region" aria-labelledby="ef-reply-h" data-testid="ef-reply">
          <h3 id="ef-reply-h">{{ w.replyTitle }}</h3>
          <p class="muted" style="margin:0;max-width:72ch">{{ w.replyLede }}</p>
          <label class="checkrow"><input type="checkbox" [checked]="replyOn()" (change)="replyOn.set($any($event.target).checked)" data-testid="ef-reply-on" />{{ w.replyOn }}</label>
          <div class="row2">
            <label class="field"><span>{{ w.replyName }}</span><input class="input" maxlength="60" [value]="name()" (input)="name.set($any($event.target).value)" data-testid="ef-name" /><span class="hint">{{ w.replyNameHint }}</span></label>
            <label class="field"><span>{{ w.replyEmail }}</span><input class="input" type="email" maxlength="254" autocomplete="email" [value]="email()" (input)="email.set($any($event.target).value)" data-testid="ef-email" /><span class="hint">{{ w.replyEmailHint(forms()!.email) }}</span></label>
          </div>
          <label class="field"><span>{{ w.subject }}</span><input class="input" maxlength="150" [value]="subject()" (input)="subject.set($any($event.target).value)" data-testid="ef-subject" /></label>
          <label class="field"><span>{{ w.openMsg }}</span><textarea class="input" maxlength="1500" style="min-height:120px" [value]="openText()" (input)="openText.set($any($event.target).value)" data-testid="ef-open-text"></textarea></label>
          <label class="field"><span>{{ w.closedMsg }}</span><textarea class="input" maxlength="1500" style="min-height:100px" [value]="closedText()" (input)="closedText.set($any($event.target).value)" data-testid="ef-closed-text"></textarea><span class="hint">{{ w.closedHint }}</span></label>
          <div style="display:flex;flex-direction:column;gap:6px">
            <b style="font-size:15px">{{ w.words }}</b>
            <ul class="ef-words">@for (r of replyWords; track r[0]) { <li><code>{{ '{' + r[0] + '}' }}</code> {{ r[1] }}</li> }</ul>
          </div>
          @if (wordProblem(); as bad) { <div class="notice bad" role="alert" data-testid="ef-bad-word">{{ bad }}</div> }
          <div style="display:flex;flex-direction:column;gap:8px">
            <b style="font-size:15px">{{ w.preview }}</b>
            <span class="hint" style="margin:0">{{ w.previewFor(w.previewTitle) }}</span>
            <p class="ef-preview" data-testid="ef-preview"><b>{{ previewSubject() }}</b>{{ '\\n\\n' + previewText() }}</p>
          </div>
        </div>

        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-dark" style="height:48px" [disabled]="saving()" data-testid="ef-save">{{ saving() ? w.saving : w.save }}</button>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="ef-error">{{ e }}</span> }
          @if (saved()) { <span class="notice ok" role="status" style="margin:0" data-testid="ef-saved">{{ w.saved }}</span> }
        </div>
      </form>
    }
  `,
})
export class DealerFormsPage {
  private readonly api = inject(Api);
  readonly w = FORMS_PAGE;
  readonly week = HOURS_DAYS;
  readonly halfHours = HALF_HOURS;
  readonly replyWords = REPLY_WORDS;
  readonly time = enquiryTime;

  readonly forms = signal<StoreForms | null>(null);
  readonly failed = signal(false);
  readonly hours = signal<Record<string, Day>>({});
  readonly viewings = signal(false);
  readonly note = signal('');
  readonly tradeIns = signal(false);
  readonly replyOn = signal(false);
  readonly name = signal('');
  readonly email = signal('');
  readonly subject = signal<string>(REPLY_DEFAULTS.subject);
  readonly openText = signal<string>(REPLY_DEFAULTS.open);
  readonly closedText = signal<string>(REPLY_DEFAULTS.closed);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal(false);

  readonly city = computed(() => zoneCity(this.forms()?.store.state));
  readonly anyOpen = computed(() => Object.values(this.hours()).some((d) => d.open));
  readonly wordProblem = computed(() => {
    const bad = badReplyWord(this.subject()) ?? badReplyWord(this.openText()) ?? badReplyWord(this.closedText());
    return bad === null ? null : `{${bad}} isn't one we fill in. Use ${REPLY_WORDS.map(([k]) => `{${k}}`).join(', ')}.`;
  });
  private readonly sample = computed(() => {
    const store = this.forms()?.store.name ?? '';
    return { first_name: 'Alex', listing: this.w.previewTitle, year: '2019', make: 'Toyota', model: 'HiLux', dealer: store };
  });
  readonly previewSubject = computed(() => fillReply(this.subject(), this.sample()));
  readonly previewText = computed(() => {
    const f = this.forms();
    if (!f) return '';
    const s = f.store;
    return replyBody(fillReply(this.openText(), this.sample()), { name: this.name(), store: s.name, phone: s.phone, suburb: s.suburb, state: s.state, website: s.website,
      sender: f.sender }, this.w.previewTitle);
  });

  constructor() {
    afterNextRender(() => void this.load());
  }

  private fill(f: StoreForms): void {
    this.forms.set(f);
    this.hours.set(Object.fromEntries(HOURS_DAYS.map(([k]) => {
      const h = f.hours?.[k];
      return [k, Array.isArray(h) ? { open: true, from: h[0], to: h[1] } : { open: false, from: '08:30', to: '17:30' }];
    })));
    this.viewings.set(f.viewings);
    this.note.set(f.viewing_note ?? '');
    this.tradeIns.set(f.trade_ins);
    this.replyOn.set(f.reply.on);
    this.name.set(f.reply.name ?? '');
    this.email.set(f.reply.email ?? '');
    this.subject.set(f.reply.subject ?? REPLY_DEFAULTS.subject);
    this.openText.set(f.reply.open ?? REPLY_DEFAULTS.open);
    this.closedText.set(f.reply.closed ?? (f.reply.subject ? '' : REPLY_DEFAULTS.closed));
  }

  async load(): Promise<void> {
    this.failed.set(false);
    try {
      this.fill(await firstValueFrom(this.api.get<StoreForms>('/api/dealer/forms')));
    } catch {
      this.failed.set(true);
    }
  }

  setDay(key: string, change: Partial<Day>): void {
    this.hours.update((h) => ({ ...h, [key]: { ...h[key], ...change } }));
    this.saved.set(false);
  }

  /** Monday's hours Monday to Friday. */
  sameWeek(): void {
    this.hours.update((h) => ({ ...h, ...Object.fromEntries(['tue', 'wed', 'thu', 'fri'].map((k) => [k, { ...h['mon'] }])) }));
  }

  async save(e: Event): Promise<void> {
    e.preventDefault();
    this.error.set(null);
    this.saved.set(false);
    const rights = formsRightsProblem({ note: this.note(), subject: this.subject(), open: this.openText(), closed: this.closedText() });
    if (rights) { this.error.set(rights); return; }
    this.saving.set(true);
    const hours = Object.fromEntries(HOURS_DAYS.map(([k]) => {
      const d = this.hours()[k];
      return [k, d?.open ? [d.from, d.to] : null];
    }));
    try {
      const f = await firstValueFrom(this.api.post<StoreForms>('/api/dealer/forms', {
        hours: hasHours(hours as Record<string, [string, string] | null>) ? hours : null, viewings: this.viewings(), viewing_note: this.note(), trade_ins: this.tradeIns(),
        reply: { on: this.replyOn(), name: this.name(), email: this.email(), subject: this.subject(), open: this.openText(), closed: this.closedText() },
      }));
      this.fill(f);
      this.saved.set(true);
    } catch (x) {
      this.error.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }
}
