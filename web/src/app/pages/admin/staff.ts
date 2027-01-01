import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { staffDay, staffWhen } from '@/lib/staffWords';
import { STAFF_KEYS, STAFF_PAGE, STAFF_ROLE_KEYS, STAFF_ROLES, cleanRoles, staffLogText, staffRolesLine, type StaffRole } from '@/lib/staffRoles';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { privatePage } from '../../core/page';
import { saidNote, staffData } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';
import { StaffState } from '../../shared/staff-state';

/** One person on the team, as admin_staff() (migration 128) gives them. */
export interface StaffPerson {
  id: string; name: string | null; email: string | null; roles: string[]; two_step: boolean; last_sign_in: string | null; seen_at: string | null;
  added_at: string; added_by: string | null; confirmed_at: string | null; confirmed_by: string | null; paused: 'idle' | 'check' | null; pauses_at: string | null; suspended: boolean;
}
export interface StaffLogEntry { at: string; by: string | null; action: string; target: string | null; detail: unknown; outcome: string | null }
/** A passkey that opens the staff pages, or is waiting for an owner's yes, as admin_staff_keys() (migration 182) gives them. */
export interface StaffKey {
  id: number; user: string; who: string | null; name: string; device: string; place: string | null; asked_at: string; opens_at: string | null; ok_at: string | null; ok_by: string | null;
  used_at: string | null; good: boolean; mine: boolean; there: boolean;
}
/** `own`: we sign members in ourselves, so a passkey opens the staff pages. */
interface StaffPageData { me: string; staff: StaffPerson[]; log: StaffLogEntry[]; keys?: StaffKey[]; own?: boolean }

/**
 * Staff (/admin/staff = GET /api/admin/staff; owners only, migration 128): who's on the team and what each can do.
 * Adding someone with a Tyrebiter account (their email and roles: 'staff-add'), changing someone's roles
 * ('staff-roles'; never your own, another owner does that), taking access away saying why ('staff-remove', asked on
 * the page) and confirming it's still needed ('staff-confirm'), which starts a paused one again. What each role
 * includes, why access stays safe, and the latest changes to the team. Once we sign members in ourselves (migration 182), the passkeys that
 * open the staff pages: a new one waits at the top for an owner's yes ('staff-key'), any of them can be taken off saying why, and somebody
 * can be logged out everywhere at once ('staff-out').
 */
@Component({
  selector: 'tb-admin-staff',
  imports: [StaffAction, StaffState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ w.heading }}</h1>
    <p class="lede" style="margin:0;font-size:18px">{{ w.lede }}</p>
    @if (notice(); as n) { <div class="notice ok" role="status" data-testid="staff-notice">{{ n }}</div> }
    <tb-staff-state [loading]="!page.data()" [failed]="page.failed()" (again)="page.load()" />
    @if (page.data(); as d) {
      @if (d.own && waiting(d).length) {
        <div class="admin-card" style="display:flex;flex-direction:column;gap:14px;border:2px solid var(--ink)" data-testid="staff-keys-waiting">
          <h2 style="font-size:22px;font-weight:800">{{ kw.waiting }}</h2>
          <span class="muted" style="font-size:15px">{{ kw.lede }}</span>
          @for (k of waiting(d); track k.id) {
            <div style="display:flex;flex-direction:column;gap:8px;padding-top:14px;border-top:1px solid var(--line)" [attr.data-testid]="'staff-key-' + k.id">
              <span><b>{{ k.who || w.noName }}</b><br /><span class="muted">{{ what(k) }} · {{ kw.asked(when(k.asked_at, '')) }}</span></span>
              @if (k.opens_at) { <div class="notice" style="margin:0">{{ kw.opens(when(k.opens_at, '')) }}</div> }
              @if (k.mine) { <span class="muted" style="font-size:14px">{{ kw.mine }}</span> } @else {
                <span class="pill-row">
                  <tb-staff-action action="staff-key" [payload]="{ id: k.id, do: 'yes' }" [label]="kw.yes" tone="blue" [confirmText]="kw.yesAsk" [testid]="'staff-key-yes-' + k.id" (done)="after(kw.saidYes)" />
                  <tb-staff-action action="staff-key" [payload]="{ id: k.id, do: 'no' }" [label]="kw.no" tone="bad" [field]="{ name: 'why', placeholder: kw.noWhy }" [testid]="'staff-key-no-' + k.id" (done)="after(kw.saidNo)" />
                </span>
              }
            </div>
          }
        </div>
      }

      <form class="admin-card" style="display:flex;flex-direction:column;gap:12px" (submit)="add($event)" data-testid="staff-add">
        <h2 style="font-size:22px;font-weight:800">{{ w.add }}</h2>
        <span class="muted" style="font-size:15px">{{ d.own ? w.addLedeOwn : w.addLede }}</span>
        <input class="input" type="email" name="email" autocomplete="off" [placeholder]="w.email" [attr.aria-label]="w.email" [value]="email()"
               (input)="email.set($any($event.target).value)" style="max-width:420px" data-testid="staff-add-email" />
        <fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:6px">
          <legend style="font-weight:700;margin-bottom:4px">{{ w.roles }}</legend>
          @for (k of keys; track k) {
            <label style="display:flex;gap:8px;align-items:flex-start">
              <input type="checkbox" [checked]="picked().includes(k)" (change)="toggleNew(k)" [attr.data-testid]="'staff-add-' + k" />
              <span style="display:flex;flex-direction:column"><b>{{ roles[k].name }}</b><span class="muted" style="font-size:14px">{{ roles[k].does }}</span></span>
            </label>
          }
        </fieldset>
        <span><button type="submit" class="btn btn-dark" [disabled]="busy()" data-testid="staff-add-go">{{ w.addButton }}</button></span>
        @if (addError(); as e) { <span class="errmsg" role="alert" data-testid="staff-add-error">{{ e }}</span> }
      </form>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:16px" data-testid="staff-team">
        <h2 style="font-size:22px;font-weight:800">{{ w.team(d.staff.length) }}</h2>
        @for (p of d.staff; track p.id) {
          <div style="display:flex;flex-direction:column;gap:8px;padding-top:14px;border-top:1px solid var(--line)" [attr.data-testid]="'staff-' + p.id">
            <span><b>{{ p.name || w.noName }}</b>@if (p.id === d.me) { <span class="tag" style="background:var(--sky);height:22px;margin-left:6px">{{ w.you }}</span> }
              <br /><span class="muted">{{ p.email }} · {{ line(p.roles) }}</span></span>
            <span style="font-size:14px">
              @if (d.own) {
                @if (keysOf(d, p.id).length) { <span class="sev good"><i aria-hidden="true"></i>{{ kw.has }}</span> } @else { <span class="sev act"><i aria-hidden="true"></i>{{ kw.none }}</span> }
              } @else if (p.two_step) { <span class="sev good"><i aria-hidden="true"></i>{{ w.twoStep }}: {{ w.setUp }}</span> }
              @else { <span class="sev act"><i aria-hidden="true"></i>{{ w.twoStep }}: {{ w.notYet }}</span> }
              <span class="muted"> · {{ w.lastUsed }}: {{ when(p.seen_at, w.never) }} · {{ w.addedOn(day(p.added_at), p.added_by) }}@if (p.confirmed_at) { · {{ w.checkedOn(day(p.confirmed_at), p.confirmed_by) }} }</span>
            </span>
            @if (d.own) {
              @for (k of keysOf(d, p.id); track k.id) {
                <span style="font-size:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap" [attr.data-testid]="'staff-has-key-' + k.id">
                  <span>{{ what(k) }} <span class="muted">· {{ k.there ? kw.okBy(by(k), when(k.ok_at ?? k.opens_at, '')) : kw.gone }}@if (k.used_at) { · {{ kw.used(when(k.used_at, '')) }} }</span></span>
                  <tb-staff-action action="staff-key" [payload]="{ id: k.id, do: 'end' }" [label]="kw.off" tone="soft" [confirmText]="kw.offAsk" [field]="{ name: 'why', placeholder: kw.offWhy }" [testid]="'staff-key-off-' + k.id" (done)="after(kw.takenOff)" />
                </span>
              }
            }
            @if (p.paused) {
              <div class="notice bad" role="status" style="margin:0" [attr.data-testid]="'staff-paused-' + p.id">{{ p.paused === 'check' ? w.pausedCheck : w.pausedIdle }}</div>
            } @else {
              <span class="muted" style="font-size:14px" [attr.data-testid]="'staff-pauses-' + p.id">{{ p.pauses_at ? w.pausesOn(day(p.pauses_at)) : w.ownerNeverPauses }}</span>
            }
            @if (p.id === d.me) {
              <span class="muted" style="font-size:14px">{{ w.yourself }}</span>
            } @else {
              <fieldset style="border:0;padding:0;margin:0;display:flex;gap:6px 14px;flex-wrap:wrap" [attr.aria-label]="w.roles">
                @for (k of keys; track k) {
                  <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" [checked]="rolesOf(p).includes(k)" (change)="toggle(p, k)"
                    [attr.data-testid]="'staff-role-' + p.id + '-' + k" />{{ roles[k].name }}</label>
                }
              </fieldset>
              <span class="pill-row">
                @if (changed(p)) {
                  <button type="button" class="btn btn-dark" style="height:38px;font-size:13px;padding:0 14px" [disabled]="busy()" (click)="saveRoles(p)"
                          [attr.data-testid]="'staff-save-' + p.id">{{ w.saveRoles }}</button>
                }
                @if (!p.roles.includes('owner')) {
                  <tb-staff-action action="staff-confirm" [payload]="{ userId: p.id }" [label]="w.confirm" tone="soft" [testid]="'staff-confirm-' + p.id" (done)="after(w.confirmed)" />
                }
                @if (d.own) { <tb-staff-action action="staff-out" [payload]="{ userId: p.id }" [label]="kw.out" tone="soft" [confirmText]="kw.outAsk(p.name || p.email || w.noName)" [testid]="'staff-out-' + p.id" (done)="said($event)" /> }
                <tb-staff-action action="staff-remove" [payload]="{ userId: p.id }" [label]="w.remove" tone="bad" [confirmText]="w.removeAsk(p.name || p.email || w.noName)"
                  [field]="{ name: 'why', placeholder: w.removeWhy }" [testid]="'staff-remove-' + p.id" (done)="after(w.removed)" />
              </span>
              @if (rowError()[p.id]; as e) { <span class="errmsg" role="alert">{{ e }}</span> }
            }
          </div>
        }
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px" data-testid="staff-what">
        <h2 style="font-size:22px;font-weight:800">{{ w.whatTitle }}</h2>
        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px">@for (k of keys; track k) { <li><b>{{ roles[k].name }}:</b> {{ roles[k].does }}</li> }</ul>
        <h2 style="font-size:22px;font-weight:800;margin-top:8px">{{ w.howTitle }}</h2>
        <ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px">@for (h of d.own ? w.howOwn : w.how; track $index) { <li>{{ h }}</li> }</ul>
      </div>

      <div class="admin-card" style="display:flex;flex-direction:column;gap:10px;overflow-x:auto" data-testid="staff-log">
        <h2 style="font-size:22px;font-weight:800">{{ w.logTitle }}</h2>
        @if (d.log.length) {
          <table class="table"><tbody>
            @for (e of d.log; track $index) {
              <tr><td style="white-space:nowrap">{{ when(e.at, '') }}</td><td>{{ e.by || '' }}</td><td>{{ log(e) }}</td></tr>
            }
          </tbody></table>
        } @else { <span class="muted">{{ w.logNone }}</span> }
      </div>
    }
  `,
})
export class AdminStaffPage {
  private readonly api = inject(Api);
  readonly w = STAFF_PAGE;
  readonly kw = STAFF_KEYS;
  readonly keys = STAFF_ROLE_KEYS;
  readonly roles = STAFF_ROLES;
  readonly page = staffData(() => firstValueFrom(this.api.get<StaffPageData>('/api/admin/staff')));
  readonly notice = signal<string | null>(null);
  readonly busy = signal(false);
  readonly email = signal('');
  readonly picked = signal<StaffRole[]>([]);
  readonly addError = signal<string | null>(null);
  /** roles ticked for someone, not saved yet */
  readonly edits = signal<Record<string, StaffRole[]>>({});
  readonly rowError = signal<Record<string, string>>({});
  readonly line = staffRolesLine;
  readonly day = staffDay;

  constructor() {
    privatePage(`${STAFF_PAGE.title} · Admin`);
    void this.page.load();
  }

  when(iso: string | null, never: string): string { return staffWhen(iso, never); }
  /** nobody's said yes to it yet */
  waiting(d: StaffPageData): StaffKey[] { return (d.keys ?? []).filter((k) => !k.ok_at && !k.good && k.there); }
  keysOf(d: StaffPageData, id: string): StaffKey[] { return (d.keys ?? []).filter((k) => k.user === id && (k.ok_at || k.good)); }
  /** what it is, where it's from */
  what(k: StaffKey): string { return [k.name, k.device, k.place].filter(Boolean).join(', '); }
  by(k: StaffKey): string { return k.ok_by ? this.kw.saidYesBy(k.ok_by) : k.ok_at ? this.kw.first : this.kw.itself; }
  said(answer: unknown): void { this.after(saidNote(answer) || this.kw.out); }
  log(e: StaffLogEntry): string { return staffLogText(e.action, e.detail); }
  rolesOf(p: StaffPerson): StaffRole[] { return this.edits()[p.id] ?? cleanRoles(p.roles); }
  changed(p: StaffPerson): boolean { return !!this.edits()[p.id] && this.edits()[p.id].join() !== cleanRoles(p.roles).join(); }

  toggleNew(k: StaffRole): void {
    const now = this.picked();
    this.picked.set(cleanRoles(now.includes(k) ? now.filter((r) => r !== k) : [...now, k]));
  }

  toggle(p: StaffPerson, k: StaffRole): void {
    const now = this.rolesOf(p);
    this.edits.update((e) => ({ ...e, [p.id]: cleanRoles(now.includes(k) ? now.filter((r) => r !== k) : [...now, k]) }));
  }

  async add(ev: Event): Promise<void> {
    ev.preventDefault();
    this.addError.set(null);
    const email = this.email().trim();
    if (!email) { this.addError.set(this.w.noEmail); return; }
    if (!this.picked().length) { this.addError.set(this.w.noRoles); return; }
    this.busy.set(true);
    try {
      const said = await firstValueFrom(this.api.post<{ staff?: { name?: string } }>('/api/admin/staff-add', { email, roles: this.picked() }));
      this.email.set('');
      this.picked.set([]);
      this.after(this.w.added(said.staff?.name || email));
    } catch (e) {
      this.addError.set(errorText(e, this.w.noEmail));
    } finally {
      this.busy.set(false);
    }
  }

  async saveRoles(p: StaffPerson): Promise<void> {
    const roles = this.edits()[p.id];
    if (!roles?.length) { this.rowError.update((r) => ({ ...r, [p.id]: this.w.noRoles })); return; }
    this.busy.set(true);
    this.rowError.update((r) => ({ ...r, [p.id]: '' }));
    try {
      await firstValueFrom(this.api.post('/api/admin/staff-roles', { userId: p.id, roles }));
      this.edits.update((e) => { const rest = { ...e }; delete rest[p.id]; return rest; });
      this.after(this.w.rolesSaved);
    } catch (e) {
      this.rowError.update((r) => ({ ...r, [p.id]: errorText(e, this.w.noRoles) }));
    } finally {
      this.busy.set(false);
    }
  }

  after(said: string): void {
    this.notice.set(said);
    void this.page.load();
  }
}
