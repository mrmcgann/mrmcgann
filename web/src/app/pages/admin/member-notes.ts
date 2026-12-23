import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { dateTime } from '@/lib/format';
import { NOTE_LIMITS, NOTES_WORDS, noteClean, noteLength, noteProblem, type MemberNote } from '@/lib/noteWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';
import { Staff } from '../../core/staff';
import { StaffAction } from '../../shared/staff-action';

/**
 * Staff notes on a member (migration 129), on their page (/admin/users/:id): what they asked and what was done, written
 * by whoever opens a member's page (customer support, trust & safety, finance, owners). A note is never changed: one
 * that's wrong is removed (by whoever wrote it, or an owner), saying why, and its words go. A pinned one shows at the top
 * of their page and beside anything about them in the queue. Checked here first (noteProblem(): the database's own
 * rules), then posted as 'member-note' { do: "add", userId, noteText, pin }; pinning and removing through StaffAction.
 */
@Component({
  selector: 'tb-member-notes',
  imports: [StaffAction],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .mn-form { display: flex; flex-direction: column; gap: 8px; }
    .mn-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .mn-note { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border-radius: 12px; border: 2px solid var(--line, #e6e6ef); }
    .mn-note.pinned { border-color: var(--sun, #ffd25e); background: var(--panel, #f6f6fb); }
    .mn-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .mn-meta { font-size: 14px; }
  `,
  template: `
    <div class="admin-card" style="display:flex;flex-direction:column;gap:12px" data-testid="admin-member-notes">
      <h2 style="font-size:22px;font-weight:800">{{ w.title }}</h2>
      <p class="hint" style="margin:0">{{ w.lead }}</p>
      @if (deleted()) {
        <p class="muted" style="margin:0" data-testid="notes-deleted">{{ w.deleted }}</p>
      } @else if (staff.can('member-note')) {
        <form class="mn-form" (submit)="add($event)" data-testid="notes-form">
          <label class="field"><span>{{ w.label }}</span>
            <textarea class="input" [placeholder]="w.placeholder" [attr.maxlength]="limits.max + 200" [value]="text()"
              (input)="typed($any($event.target).value)" data-testid="notes-text"></textarea></label>
          <span class="muted" style="font-size:13px" [class.errmsg]="length() > limits.max" data-testid="notes-count">{{ w.count(length()) }}</span>
          <label style="display:flex;gap:8px;align-items:center;font-weight:600">
            <input type="checkbox" [checked]="pin()" (change)="pin.set($any($event.target).checked)" data-testid="notes-pin" />{{ w.pin }}
          </label>
          <span class="hint" style="margin:0">{{ w.pinHint }}</span>
          @if (error(); as e) { <span class="errmsg" role="alert" data-testid="notes-error">{{ e }}</span> }
          <span class="pill-row"><button type="submit" class="btn btn-dark" style="height:40px;font-size:14px;padding:0 16px" [disabled]="busy()" data-testid="notes-add">{{ busy() ? w.adding : w.add }}</button></span>
        </form>
      }
      <ul class="mn-list">
        @for (n of notes(); track n.id) {
          @if (n.removed; as r) {
            <li class="muted mn-meta" [attr.data-testid]="'note-' + n.id">{{ w.removed(n.by, when(n.at), r.by, when(r.at), r.why) }}</li>
          } @else {
            <li class="mn-note" [class.pinned]="n.pinned" [attr.data-testid]="'note-' + n.id">
              @if (n.pinned) { <span><span class="tag" style="background:var(--sun);height:22px">{{ w.pinned }}</span></span> }
              <p class="mn-text">{{ n.text }}</p>
              <span class="muted mn-meta">{{ w.byLine(n.by, when(n.at)) }}</span>
              @if (staff.can('member-note')) {
                <span class="pill-row">
                  @if (n.pinned) {
                    <tb-staff-action action="member-note" [payload]="{ 'do': 'unpin', userId: userId(), noteId: n.id }" [label]="w.unpin" tone="soft" testid="note-unpin" (done)="changed.emit($event)" />
                  } @else if (!deleted()) {
                    <tb-staff-action action="member-note" [payload]="{ 'do': 'pin', userId: userId(), noteId: n.id }" [label]="w.pinIt" tone="soft" testid="note-pin" (done)="changed.emit($event)" />
                  }
                  @if (n.mine || owner()) {
                    <tb-staff-action action="member-note" [payload]="{ 'do': 'remove', userId: userId(), noteId: n.id }" [label]="w.remove" [field]="{ name: 'why', placeholder: w.removeWhy }"
                      tone="bad" testid="note-remove" (done)="changed.emit($event)" />
                  }
                </span>
              }
            </li>
          }
        } @empty { <li class="muted" data-testid="notes-none">{{ w.none }}</li> }
      </ul>
      @if (notes().length) { <p class="hint" style="margin:0">{{ w.removeHint }}</p> }
    </div>
  `,
})
export class MemberNotes {
  private readonly api = inject(Api);
  /** what their roles include (migration 128): notes are written by whoever opens a member's page; an owner removes anyone's */
  readonly staff = inject(Staff);
  readonly w = NOTES_WORDS;
  readonly limits = NOTE_LIMITS;
  readonly when = dateTime;
  readonly userId = input.required<string>();
  readonly notes = input<MemberNote[]>([]);
  /** their account has been deleted: no new notes */
  readonly deleted = input(false);
  /** a note was added, pinned, unpinned or removed: what the API said */
  readonly changed = output<unknown>();
  readonly text = signal('');
  readonly pin = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly length = computed(() => noteLength(noteClean(this.text())));
  readonly owner = computed(() => this.staff.roles().includes('owner'));

  typed(v: string): void {
    this.text.set(v);
    this.error.set(null);
  }

  async add(e: Event): Promise<void> {
    e.preventDefault();
    const problem = noteProblem(this.text());
    if (problem) { this.error.set(problem); return; }
    this.busy.set(true);
    this.error.set(null);
    try {
      const said = await firstValueFrom(this.api.post<unknown>('/api/admin/member-note', { do: 'add', userId: this.userId(), noteText: this.text(), pin: this.pin() }));
      this.text.set('');
      this.pin.set(false);
      this.changed.emit(said);
    } catch (err) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
