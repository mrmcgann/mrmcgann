import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { brisbaneInput, brisbaneLocal } from '@/lib/onCallWords';
import {
  EXTEND_LIMITS, EXTEND_REASONS, IMPACTS, POST_STATUSES, SITE_STATUS_PAGE, STATUS_PARTS, partLabel, statusHost, statusLabel, statusWhen,
  type PostKind, type StatusPost,
} from '@/lib/statusWords';
import { Api } from '../../core/api';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** admin_status(): what's posted, the closes moved, and the problem a post can be about. */
interface SiteStatusData {
  now: string; open: StatusPost[]; recent: StatusPost[];
  extensions: { id: number; from: string; to: string; hours: number; reason: string; why: string; post: number | null; listings: number; by: string | null; at: string }[];
  incident: { id: number; title: string; status: string } | null;
  /** admin_outages() (migration 176): auctions that get more time by themselves, and the companies that aren't answering */
  outages?: { on: boolean; least: number; after: number; recent: { id: number; from: string; to: string; minutes: number; hours: number; listings: number; done: boolean }[];
    away: { company: string; from: string; name?: string; stops?: string }[] };
  /** the page kept apart from the site (status.<domain>): where, when status.json was last written, a notice from GitHub */
  apart?: { ready: boolean; url: string | null; updated: string | null; notice: { title: string; body: string; at: string | null } | null; unread?: boolean };
}
type Checked = { listings: number; first: { id: number; title: string; was: string; new: string }[] };

/**
 * Site status (/admin/site-status = GET /api/admin/site-status: admin_status(), migration 101; the new website only):
 * what members see at /status. Post a problem or planned maintenance (what it affects, how bad, where it's up to, what to
 * tell members), add updates as it goes, and close it. More time to bid: the auctions due to close in a window, checked
 * first, then moved later (their bidders, watchers and sellers are told; the post chosen says so). The page kept apart from
 * the site (status.<domain>): where it is and when it was last updated, and a notice put up from GitHub while the site
 * couldn't be used, to take down once it can. When something stops working (migration 176): whether auctions get more time by
 * themselves when nobody can bid, the times they have, and which companies aren't answering.
 */
@Component({
  selector: 'tb-admin-site-status',
  imports: [RouterLink, StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .ss-card{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
    .ss-card h2{font-size:20px;font-weight:800;margin:0}
    .ss-post{border-left:6px solid var(--sun)}
    .ss-post.major{border-left-color:#B4123E}
    .ss-post.maint{border-left-color:var(--sky)}
    .ss-form{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end}
    .ss-form .field{min-width:min(180px,100%);max-width:100%}.ss-form .input{min-width:0;max-width:100%}
    .ss-parts{display:flex;gap:6px 16px;flex-wrap:wrap}
    .ss-parts label{display:flex;gap:6px;align-items:center}
    .ss-ups{margin:0;padding-left:18px;display:grid;gap:6px}
    textarea.input{height:auto;min-height:72px;padding:10px 12px;width:100%;max-width:640px}
  `],
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="muted" style="margin:0">{{ w.lede }} <a class="blue" style="font-weight:700" routerLink="/status">{{ w.viewPublic }}</a></p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="site-status-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (d.apart?.notice; as n) {
        <div class="admin-card ss-card ss-post major" role="region" aria-labelledby="ss-notice-h" data-testid="site-apart-notice">
          <h2 id="ss-notice-h">{{ w.noticeTitle }}</h2>
          <span class="muted">{{ w.noticeLede }}</span>
          <b style="font-size:18px;overflow-wrap:anywhere">{{ n.title }}</b>
          <span style="overflow-wrap:anywhere">{{ n.body }}</span>
          @if (n.at) { <span class="muted">{{ w.noticePosted(statusWhen(n.at)) }}</span> }
          <div><tb-staff-action action="status-notice" [payload]="{ 'do': 'remove' }" [label]="w.noticeOff" tone="bad" [confirmText]="w.noticeConfirm" testid="site-apart-remove" (done)="after($event)" /></div>
        </div>
      }
      <div class="admin-card ss-card" role="region" aria-labelledby="ss-open-h" data-testid="site-status-open">
        <h2 id="ss-open-h">{{ w.openTitle }}</h2>
        @if (!d.open.length) { <span class="muted" data-testid="site-status-none">{{ w.noneOpen }}</span> }
      </div>
      @for (p of d.open; track p.id) {
        <div class="admin-card ss-card ss-post" [class.major]="p.impact === 'major'" [class.maint]="p.kind === 'maintenance'" [attr.data-testid]="'site-post-' + p.id">
          <b style="font-size:18px;overflow-wrap:anywhere">{{ p.title }}</b>
          <span class="muted">{{ kindLabel(p.kind) }} · {{ label(p.kind, p.status) }}@if (p.impact) { · {{ impactLabel(p.impact) }}} · {{ parts(p.parts) }}</span>
          @if (p.kind === 'maintenance') { <span>{{ statusWhen(p.starts_at) }} – {{ statusWhen(p.ends_at || '') }} ({{ w.times }})</span> }
          <ol class="ss-ups">
            @for (u of p.updates; track $index) { <li><b>{{ label(p.kind, u.status) }}</b>: {{ u.body }} <span class="muted">({{ w.by(u.by, statusWhen(u.at)) }})</span></li> }
          </ol>
          <h3 style="font-size:16px;font-weight:800;margin:6px 0 0">{{ w.updateTitle }}</h3>
          <div class="ss-form">
            <label class="field"><span>{{ w.status }}</span>
              <select class="input" (change)="setUpdate(p.id, 'status', $any($event.target).value)" [attr.data-testid]="'site-post-status-' + p.id">
                @for (s of statuses(p.kind); track s[0]) { <option [value]="s[0]" [selected]="upd(p.id).status === s[0] || (!upd(p.id).status && p.status === s[0])">{{ s[1] }}</option> }
              </select>
            </label>
            @if (p.kind === 'incident') {
              <label class="field"><span>{{ w.impact }}</span>
                <select class="input" (change)="setUpdate(p.id, 'impact', $any($event.target).value)" [attr.data-testid]="'site-post-impact-' + p.id">
                  @for (m of impacts; track m[0]) { <option [value]="m[0]" [selected]="(upd(p.id).impact || p.impact) === m[0]">{{ m[1] }}</option> }
                </select>
              </label>
            }
          </div>
          <textarea class="input" rows="2" [attr.aria-label]="w.body" [placeholder]="w.bodyHint" (input)="setUpdate(p.id, 'body', $any($event.target).value)" [attr.data-testid]="'site-post-body-' + p.id"></textarea>
          <div><tb-staff-action action="status-post" [payload]="{ 'do': 'update', postId: p.id, status: upd(p.id).status || p.status, impact: upd(p.id).impact || p.impact, body: upd(p.id).body }"
            [label]="w.update" tone="dark" [testid]="'site-post-update-' + p.id" (done)="after($event)" /></div>
        </div>
      }

      <div class="admin-card ss-card" role="region" aria-labelledby="ss-post-h" data-testid="site-status-post">
        <h2 id="ss-post-h">{{ w.postTitle }}</h2>
        <div class="ss-form">
          <label class="field"><span>{{ w.kind }}</span>
            <select class="input" (change)="setKind($any($event.target).value)" data-testid="site-post-kind">
              @for (k of w.kinds; track k[0]) { <option [value]="k[0]" [selected]="kind() === k[0]">{{ k[1] }}</option> }
            </select>
          </label>
          @if (kind() === 'incident') {
            <label class="field"><span>{{ w.impact }}</span>
              <select class="input" (change)="impact.set($any($event.target).value)" data-testid="site-post-impact">
                @for (m of impacts; track m[0]) { <option [value]="m[0]" [selected]="impact() === m[0]">{{ m[1] }}</option> }
              </select>
            </label>
          }
          <label class="field"><span>{{ w.status }}</span>
            <select class="input" (change)="status.set($any($event.target).value)" data-testid="site-post-status">
              @for (s of opening(); track s[0]) { <option [value]="s[0]" [selected]="status() === s[0]">{{ s[1] }}</option> }
            </select>
          </label>
          @if (kind() === 'maintenance') {
            <label class="field"><span>{{ w.starts }} ({{ w.times }})</span>
              <input class="input" type="datetime-local" [value]="starts()" (input)="starts.set($any($event.target).value)" data-testid="site-post-starts" />
            </label>
            <label class="field"><span>{{ w.ends }} ({{ w.times }})</span>
              <input class="input" type="datetime-local" [value]="ends()" (input)="ends.set($any($event.target).value)" data-testid="site-post-ends" />
            </label>
          }
        </div>
        <label class="field" style="max-width:640px"><span>{{ w.titleLabel }}</span>
          <input class="input" [placeholder]="w.titleHint" [value]="title()" (input)="title.set($any($event.target).value)" data-testid="site-post-title" />
        </label>
        <fieldset style="border:0;padding:0;margin:0;display:grid;gap:6px"><legend style="font-weight:700;font-size:14px">{{ w.parts }}</legend>
          <div class="ss-parts">
            @for (pt of allParts; track pt[0]) {
              <label><input type="checkbox" [checked]="picked().includes(pt[0])" (change)="toggle(pt[0], $any($event.target).checked)" [attr.data-testid]="'site-post-part-' + pt[0]" />{{ pt[1] }}</label>
            }
          </div>
        </fieldset>
        <label class="field" style="max-width:640px"><span>{{ w.body }}</span>
          <textarea class="input" rows="3" [placeholder]="w.bodyHint" [value]="body()" (input)="body.set($any($event.target).value)" data-testid="site-post-body"></textarea>
        </label>
        @if (d.incident; as i) {
          <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" [checked]="aboutIncident()" (change)="aboutIncident.set($any($event.target).checked)" data-testid="site-post-incident" />
            <span>{{ w.incident(i.id, i.title) }}</span></label>
        }
        <div><tb-staff-action action="status-post" [payload]="postBody()" [label]="w.post" tone="blue" testid="site-post-it" (done)="after($event)" /></div>
      </div>

      <div class="admin-card ss-card" role="region" aria-labelledby="ss-extend-h" data-testid="site-status-extend">
        <h2 id="ss-extend-h">{{ w.extendTitle }}</h2>
        <span class="muted">{{ w.extendLede }}</span>
        <div class="ss-form">
          <label class="field"><span>{{ w.from }} ({{ w.times }})</span>
            <input class="input" type="datetime-local" [value]="exFrom()" (input)="exFrom.set($any($event.target).value); checked.set(null)" data-testid="extend-from" />
          </label>
          <label class="field"><span>{{ w.to }} ({{ w.times }})</span>
            <input class="input" type="datetime-local" [value]="exTo()" (input)="exTo.set($any($event.target).value); checked.set(null)" data-testid="extend-to" />
          </label>
          <label class="field"><span>{{ w.hours }}</span>
            <select class="input" (change)="exHours.set(+$any($event.target).value); checked.set(null)" data-testid="extend-hours">
              @for (h of hourChoices; track h) { <option [value]="h" [selected]="exHours() === h">{{ w.hoursUnit(h) }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ w.why }}</span>
            <select class="input" (change)="exReason.set($any($event.target).value)" data-testid="extend-reason">
              @for (r of reasons; track r[0]) { <option [value]="r[0]" [selected]="exReason() === r[0]">{{ r[1] }}</option> }
            </select>
          </label>
          <label class="field"><span>{{ w.onPost }}</span>
            <select class="input" (change)="exPost.set($any($event.target).value)" data-testid="extend-post">
              <option value="" [selected]="!exPost()">{{ w.noPost }}</option>
              @for (p of postChoices(); track p.id) { <option [value]="p.id" [selected]="exPost() === '' + p.id">{{ p.title }}</option> }
            </select>
          </label>
        </div>
        <label class="field" style="max-width:640px"><span>{{ w.note }}</span>
          <input class="input" [value]="exWhy()" (input)="exWhy.set($any($event.target).value)" data-testid="extend-why" />
        </label>
        <div><tb-staff-action action="extend-closing" [payload]="extendBody(true)" [label]="w.check" tone="soft" testid="extend-check" (done)="check($event)" /></div>
        @if (checked(); as c) {
          <div data-testid="extend-checked" style="display:grid;gap:6px">
            <b>{{ w.checked(c.listings) }}</b>
            @if (c.listings) {
              <ul class="ss-ups">@for (f of c.first; track f.id) { <li>{{ w.moveLine(f.title, statusWhen(f.was), statusWhen(f.new)) }}</li> }</ul>
              @if (c.listings > c.first.length) { <span class="muted">{{ w.firstFew(c.listings, c.first.length) }}</span> }
              <div><tb-staff-action action="extend-closing" [payload]="extendBody(false)" [label]="w.move(c.listings)" tone="bad" [confirmText]="w.confirm" testid="extend-move" (done)="moved($event)" /></div>
            }
          </div>
        }
        <h3 style="font-size:16px;font-weight:800;margin:6px 0 0">{{ w.movesTitle }}</h3>
        @if (!d.extensions.length) { <span class="muted">{{ w.noMoves }}</span> }
        <ul class="ss-ups" data-testid="extend-moves">
          @for (e of d.extensions; track e.id) {
            <li>{{ w.moveRecord(e.listings, e.hours, statusWhen(e.from), statusWhen(e.to)) }}: {{ e.why }} <span class="muted">({{ w.by(e.by, statusWhen(e.at)) }})</span></li>
          }
        </ul>
      </div>

      @if (d.outages; as o) {
        <div class="admin-card ss-card" role="region" aria-labelledby="ss-out-h" data-testid="site-status-outages">
          <h2 id="ss-out-h">{{ w.outagesTitle }}</h2>
          <span class="muted">{{ w.outagesLede(o.least, o.after) }}</span>
          <b data-testid="outages-on">{{ o.on ? w.outagesOn : w.outagesOff }}</b>
          <div>
            @if (o.on) { <tb-staff-action action="outages" [payload]="{ on: false }" [label]="w.outagesTurnOff" tone="soft" [confirmText]="w.outagesConfirm" testid="outages-off" (done)="after($event)" /> }
            @else { <tb-staff-action action="outages" [payload]="{ on: true }" [label]="w.outagesTurnOn" tone="blue" testid="outages-turn-on" (done)="after($event)" /> }
          </div>
          @if (!o.recent.length) { <span class="muted">{{ w.outagesNone }}</span> }
          @else {
            <ul class="ss-ups" data-testid="outages-recent">
              @for (x of o.recent; track x.id) { <li>{{ w.outageRecord(x.minutes, statusWhen(x.from), x.listings, x.hours) }}@if (!x.done) { ({{ w.outageMoving }})}</li> }
            </ul>
          }
          <h3 style="font-size:16px;font-weight:800;margin:6px 0 0">{{ w.awayTitle }}</h3>
          @if (!o.away.length) { <span class="muted" data-testid="outages-away-none">{{ w.awayNone }}</span> }
          @else {
            <ul class="ss-ups" data-testid="outages-away">
              @for (x of o.away; track x.company) { <li>{{ w.awayLine(x.name ?? x.company, statusWhen(x.from), x.stops ?? '') }}</li> }
            </ul>
          }
        </div>
      }

      @if (d.apart; as a) {
        <div class="admin-card ss-card" role="region" aria-labelledby="ss-apart-h" data-testid="site-status-apart">
          <h2 id="ss-apart-h">{{ w.apartTitle }}</h2>
          @if (!a.ready) {
            <span class="muted" data-testid="site-apart-off">{{ w.apartOff }}</span>
          } @else {
            <span>{{ w.apartLine }}</span>
            @if (a.url) { <a class="blue" style="font-weight:700;justify-self:start" [href]="a.url" target="_blank" rel="noopener" data-testid="site-apart-url">{{ host(a.url) }}</a> }
            @if (a.unread) { <span class="notice" data-testid="site-apart-unread">{{ w.noticeUnread }}</span> }
            @else { <span class="muted" data-testid="site-apart-updated">{{ a.updated ? w.apartUpdated(statusWhen(a.updated)) : w.apartNever }}</span> }
          }
        </div>
      }

      <div class="admin-card ss-card" role="region" aria-labelledby="ss-recent-h" data-testid="site-status-recent">
        <h2 id="ss-recent-h">{{ w.recentTitle }}</h2>
        @if (!d.recent.length) { <span class="muted">{{ w.noneRecent }}</span> }
        @for (p of d.recent; track p.id) {
          <div [attr.data-testid]="'site-past-' + p.id" style="display:grid;gap:2px">
            <b>{{ p.title }}</b>
            <span class="muted">{{ kindLabel(p.kind) }} · {{ w.closed(label(p.kind, p.status)) }} {{ statusWhen(p.resolved_at || '') }}</span>
          </div>
        }
      </div>
    }
  `,
})
export class AdminSiteStatusPage {
  private readonly api = inject(Api);
  readonly w = SITE_STATUS_PAGE;
  readonly allParts = STATUS_PARTS;
  readonly impacts = IMPACTS;
  readonly reasons = EXTEND_REASONS;
  readonly hourChoices = Array.from({ length: EXTEND_LIMITS.hours }, (_, i) => i + 1);
  readonly page = staffData(() => firstValueFrom(this.api.get<SiteStatusData>('/api/admin/site-status')));
  readonly notice = signal<string | null>(null);
  // a new post
  readonly kind = signal<PostKind>('incident');
  readonly impact = signal<'minor' | 'major'>('major');
  readonly status = signal('investigating');
  readonly title = signal('');
  readonly body = signal('');
  readonly picked = signal<string[]>(['website']);
  readonly aboutIncident = signal(true);
  private readonly hour = Math.ceil(Date.now() / 3_600_000) * 3_600_000;
  readonly starts = signal(brisbaneLocal(this.hour + 86_400_000));
  readonly ends = signal(brisbaneLocal(this.hour + 86_400_000 + 3_600_000));
  readonly opening = computed(() => POST_STATUSES[this.kind()].filter(([k]) => k !== 'resolved' && k !== 'completed'));
  // an update to each open post
  private readonly updates = signal<Record<number, { status?: string; impact?: string; body?: string }>>({});
  // more time to bid
  readonly exFrom = signal(brisbaneLocal(this.hour - 3 * 3_600_000));
  readonly exTo = signal(brisbaneLocal(this.hour));
  readonly exHours = signal(2);
  readonly exReason = signal<'outage' | 'maintenance'>('outage');
  readonly exWhy = signal('');
  readonly exPost = signal('');
  readonly checked = signal<Checked | null>(null);
  readonly postChoices = computed(() => [...(this.page.data()?.open ?? []), ...(this.page.data()?.recent ?? []).slice(0, 5)]);

  constructor() {
    privatePage(`${SITE_STATUS_PAGE.title} · Admin`);
    void this.page.load();
  }

  statusWhen(iso: string) { return iso ? statusWhen(iso) : '–'; }
  host(url: string) { return statusHost(url); }
  label(kind: string, status: string) { return statusLabel(kind, status); }
  statuses(kind: PostKind) { return POST_STATUSES[kind]; }
  kindLabel(kind: string) { return this.w.kinds.find(([k]) => k === kind)?.[1] ?? kind; }
  impactLabel(m: string) { return IMPACTS.find(([k]) => k === m)?.[1] ?? m; }
  parts(keys: string[]) { return keys.map(partLabel).join(', '); }
  upd(id: number) { return this.updates()[id] ?? {}; }
  setUpdate(id: number, key: 'status' | 'impact' | 'body', value: string) { this.updates.update((u) => ({ ...u, [id]: { ...u[id], [key]: value } })); }
  setKind(k: PostKind) { this.kind.set(k); this.status.set(k === 'incident' ? 'investigating' : 'scheduled'); }
  toggle(part: string, on: boolean) { this.picked.update((p) => on ? [...new Set([...p, part])] : p.filter((x) => x !== part)); }

  postBody(): Record<string, unknown> {
    const maintenance = this.kind() === 'maintenance';
    const incident = this.page.data()?.incident;
    return {
      do: 'post', kind: this.kind(), title: this.title(), parts: this.picked(), status: this.status(), body: this.body(),
      ...(maintenance ? { starts: brisbaneInput(this.starts()), ends: brisbaneInput(this.ends()) } : { impact: this.impact() }),
      ...(!maintenance && incident && this.aboutIncident() ? { incident: incident.id } : {}),
    };
  }

  extendBody(dry: boolean): Record<string, unknown> {
    return { from: brisbaneInput(this.exFrom()), to: brisbaneInput(this.exTo()), hours: this.exHours(), reason: this.exReason(), why: this.exWhy(),
      postId: this.exPost() ? Number(this.exPost()) : null, dry };
  }

  check(answer: unknown): void {
    const e = (answer as { extend?: Checked } | null)?.extend;
    this.checked.set(e ? { listings: Number(e.listings) || 0, first: e.first ?? [] } : null);
  }

  moved(answer: unknown): void {
    this.checked.set(null);
    this.after(answer);
  }

  after(answer: unknown): void {
    this.notice.set(saidNote(answer));
    this.updates.set({});
    if ((answer as { post?: { updates?: unknown[] } } | null)?.post?.updates?.length === 1) { this.title.set(''); this.body.set(''); }
    void this.page.load();
  }
}
