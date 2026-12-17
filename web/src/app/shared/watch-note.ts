import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NOTE_ADD, NOTE_HINT, NOTE_PLACEHOLDER } from '@/lib/buyWords';
import { WATCH_NOTE_MAX, watchNote } from '@/lib/reminders';
import { Api } from '../core/api';

/** A private note on a watched listing (only the member sees it), saved when they leave the box. */
@Component({
  selector: 'tb-watch-note',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    @if (!open()) {
      <button type="button" class="linkbtn" style="align-self:flex-start;font-size:14px" (click)="open.set(true)" [attr.data-testid]="'note-add-' + lotId()">{{ add }}</button>
    } @else {
      <span style="display:flex;flex-direction:column;gap:4px;max-width:420px">
        <textarea class="input" style="min-height:56px;font-size:14px" [attr.maxlength]="max" [value]="text()" (input)="edit($any($event.target).value)" (blur)="save()"
                  [placeholder]="placeholder" aria-label="Private note" [attr.data-testid]="'note-' + lotId()"></textarea>
        <span class="hint">{{ hint[state()] }}</span>
      </span>
    }
  `,
})
export class WatchNote {
  private readonly api = inject(Api);
  readonly lotId = input.required<number>();
  readonly initial = input('');
  /** the note as it was kept (null: none), so the page showing it keeps it */
  readonly saved = output<string | null>();
  readonly max = WATCH_NOTE_MAX;
  readonly hint = NOTE_HINT;
  readonly add = NOTE_ADD;
  readonly placeholder = NOTE_PLACEHOLDER;
  readonly open = linkedSignal(() => !!this.initial());
  readonly text = linkedSignal(() => this.initial());
  private readonly kept = linkedSignal(() => this.initial());
  readonly state = signal<'idle' | 'saving' | 'saved' | 'error'>('idle');

  edit(v: string) { this.text.set(v); this.state.set('idle'); }

  async save() {
    if (this.text() === this.kept()) return;
    this.state.set('saving');
    try {
      await firstValueFrom(this.api.post('/api/watch', { lotId: this.lotId(), note: this.text() }));
      this.kept.set(this.text());
      this.state.set('saved');
      this.saved.emit(watchNote(this.text()));
    } catch {
      this.state.set('error');
    }
  }
}
