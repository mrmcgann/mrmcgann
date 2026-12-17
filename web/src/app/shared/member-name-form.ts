import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MEMBER_NAME_HINT, memberNameProblem } from '@/lib/feedback';
import { Api } from '../core/api';
import { errorText } from '../core/errors';

/** A member chooses (or changes) their member name (migration 48): on their listings, their profile and feedback. */
@Component({
  selector: 'tb-member-name-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="save($event)" style="display:flex;flex-direction:column;gap:8px" novalidate data-testid="member-name-form">
      <label class="field"><span>{{ label() }}</span>
        <span style="display:flex;gap:8px;flex-wrap:wrap">
          <input class="input" style="flex:1 1 220px;min-width:0" [value]="name()" (input)="name.set($any($event.target).value)" maxlength="20"
                 autocomplete="nickname" placeholder="e.g. hilux_dave" data-testid="member-name" />
          <button class="btn btn-dark" [disabled]="busy()" style="height:52px">{{ busy() ? 'Saving…' : current() ? 'Change' : 'Save' }}</button>
        </span>
        <span class="hint">{{ hint }}</span>
      </label>
      @if (msg(); as m) { <div class="notice" [class.ok]="m.ok" [class.bad]="!m.ok" role="status">{{ m.text }}</div> }
    </form>
  `,
})
export class MemberNameForm implements OnInit {
  private readonly api = inject(Api);
  readonly current = input<string | null>(null);
  readonly label = input('Your member name');
  readonly changed = output<string>();
  readonly hint = MEMBER_NAME_HINT;
  readonly name = signal('');
  readonly busy = signal(false);
  readonly msg = signal<{ ok: boolean; text: string } | null>(null);

  ngOnInit() { this.name.set(this.current() || ''); }

  async save(e: Event) {
    e.preventDefault();
    const problem = memberNameProblem(this.name());
    if (problem) { this.msg.set({ ok: false, text: problem }); return; }
    if (this.name().trim() === this.current()) { this.msg.set(null); return; }
    this.busy.set(true);
    this.msg.set(null);
    try {
      const d = await firstValueFrom(this.api.post<{ name: string }>('/api/member-name', { name: this.name() }));
      this.msg.set({ ok: true, text: `You're ${d.name} on Tyrebiter.` });
      this.changed.emit(d.name);
    } catch (x) {
      this.msg.set({ ok: false, text: errorText(x) });
    } finally {
      this.busy.set(false);
    }
  }
}
