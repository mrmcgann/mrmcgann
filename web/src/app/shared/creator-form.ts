import { ChangeDetectionStrategy, Component, inject, input, OnInit, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { cleanCode, codeFromHandle, isCode } from '@/lib/creators';
import { CREATORS_PAGE } from '@/lib/staffWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/** A creator as Admin → Creators has them (the creators table). */
export interface StaffCreator {
  id: string; code: string; name: string; handle: string | null; email: string | null; user_id: string | null; status: string;
  commission_rate: number; abn: string | null; business_name: string | null; gst_registered: boolean; no_abn_statement: boolean;
  signed_on: string | null; agreement_version: string | null; note: string | null; ended_at: string | null; ended_reason: string | null; created_at: string;
}

interface CreatorFields {
  name: string; business: string; handle: string; code: string; email: string; abn: string; gst: boolean; noAbnStatement: boolean;
  signedOn: string; version: string; note: string;
}

/**
 * A creator's details from their signed agreement (Schedule 1), or a new creator (the first website's CreatorForm),
 * saved through the server (creator-save), which records who changed what. The code goes on their posts: chosen with
 * them, suggested from their handle. Their share stays as it is: what creators earn in the marketplace isn't set yet.
 */
@Component({
  selector: 'tb-creator-form',
  host: { style: 'display:contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!open()) {
      <button type="button" class="btn btn-dark" style="align-self:flex-start;height:46px" (click)="open.set(true)" data-testid="creator-add">{{ w.add }}</button>
    } @else {
      <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="creator-form">
        <h2 style="font-size:20px;font-weight:800">{{ creator() ? w.title : w.newTitle }}</h2>
        <p class="hint" style="margin:0">{{ w.hint }}</p>
        <div class="grid2">
          <label class="field"><span>{{ w.name }}</span><input class="input" [value]="f().name" (input)="set('name', $any($event.target).value)" [placeholder]="w.namePlaceholder" data-testid="creator-name" /></label>
          <label class="field"><span>{{ w.business }}</span><input class="input" [value]="f().business" (input)="set('business', $any($event.target).value)" [placeholder]="w.businessPlaceholder" /></label>
        </div>
        <div class="grid2">
          <label class="field"><span>{{ w.handle }}</span><input class="input" [value]="f().handle" (input)="set('handle', $any($event.target).value)" (blur)="suggest()" [placeholder]="w.handlePlaceholder" data-testid="creator-handle" /></label>
          <label class="field"><span>{{ w.code }}</span><input class="input" [value]="f().code" (input)="set('code', $any($event.target).value)" [placeholder]="w.codePlaceholder" autocapitalize="none" spellcheck="false" data-testid="creator-code" /></label>
        </div>
        <div class="grid2">
          <label class="field"><span>{{ w.email }}</span><input class="input" type="email" [value]="f().email" (input)="set('email', $any($event.target).value)" [placeholder]="w.emailPlaceholder" data-testid="creator-email" /></label>
          <label class="field"><span>{{ w.abn }}</span><input class="input" inputmode="numeric" [value]="f().abn" (input)="set('abn', $any($event.target).value)" [placeholder]="w.abnPlaceholder" data-testid="creator-abn" /></label>
        </div>
        <div class="grid2">
          <label class="checkrow"><input type="checkbox" [checked]="f().gst" (change)="set('gst', $any($event.target).checked)" />{{ w.gst }}</label>
          @if (!f().abn.trim()) { <label class="checkrow"><input type="checkbox" [checked]="f().noAbnStatement" (change)="set('noAbnStatement', $any($event.target).checked)" />{{ w.noAbn }}</label> }
        </div>
        <div class="grid2">
          <label class="field"><span>{{ w.signedOn }}</span><input class="input" type="date" [value]="f().signedOn" (input)="set('signedOn', $any($event.target).value)" /></label>
          <label class="field"><span>{{ w.version }}</span><input class="input" [value]="f().version" (input)="set('version', $any($event.target).value)" [placeholder]="w.versionPlaceholder" /></label>
        </div>
        <label class="field"><span>{{ w.note }}</span><textarea class="input" rows="2" [value]="f().note" (input)="set('note', $any($event.target).value)"></textarea></label>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <button type="button" class="btn btn-blue" style="height:46px" [disabled]="busy()" (click)="save()" data-testid="creator-save">{{ busy() ? w.saving : creator() ? w.save : w.addIt }}</button>
          @if (!creator()) { <button type="button" class="linkbtn" (click)="open.set(false)">{{ w.cancel }}</button> }
          @if (said(); as s) { <span [class]="s.ok ? 'hint' : 'errmsg'" role="status" data-testid="creator-said">{{ s.text }}</span> }
        </div>
      </div>
    }
  `,
})
export class CreatorForm implements OnInit {
  private readonly api = inject(Api);
  readonly w = CREATORS_PAGE.form;
  /** the creator being changed, or null for a new one */
  readonly creator = input<StaffCreator | null>(null);
  readonly saved = output<void>();
  readonly open = signal(false);
  readonly f = signal<CreatorFields>(this.blank());
  readonly busy = signal(false);
  readonly said = signal<{ ok: boolean; text: string } | null>(null);

  ngOnInit(): void {
    const c = this.creator();
    if (!c) return;
    this.open.set(true);
    this.f.set({
      name: c.name ?? '', business: c.business_name ?? '', handle: c.handle ?? '', code: c.code ?? '', email: c.email ?? '', abn: c.abn ?? '',
      gst: !!c.gst_registered, noAbnStatement: !!c.no_abn_statement, signedOn: c.signed_on ?? '', version: c.agreement_version ?? '', note: c.note ?? '',
    });
  }

  private blank(): CreatorFields {
    return { name: '', business: '', handle: '', code: '', email: '', abn: '', gst: false, noAbnStatement: false, signedOn: '', version: '', note: '' };
  }

  set<K extends keyof CreatorFields>(k: K, v: CreatorFields[K]): void { this.f.update((x) => ({ ...x, [k]: v })); }

  /** a code from their handle, while there isn't one */
  suggest(): void {
    const x = this.f();
    if (!x.code && x.handle) this.set('code', codeFromHandle(x.handle));
  }

  async save(): Promise<void> {
    const x = this.f();
    const code = cleanCode(x.code || codeFromHandle(x.handle));
    if (!isCode(code)) { this.said.set({ ok: false, text: this.w.badCode }); return; }
    this.busy.set(true);
    this.said.set(null);
    const c = this.creator();
    try {
      // their share is kept as it is (a new creator takes the setting's)
      await firstValueFrom(this.api.post('/api/admin/creator-save', { creatorId: c?.id, ...x, code, rate: c ? c.commission_rate : null }));
      this.said.set({ ok: true, text: c ? this.w.saved : this.w.added(code) });
      if (!c) this.f.set(this.blank());
      this.saved.emit();
    } catch (e) {
      this.said.set({ ok: false, text: errorText(e, this.w.failed) });
    } finally {
      this.busy.set(false);
    }
  }
}
