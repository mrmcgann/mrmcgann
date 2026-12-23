import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { NOTES_WORDS, type MemberNote } from '@/lib/noteWords';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { MemberNotes } from './member-notes';

const ID = '9a9a0002-0000-4000-8000-000000000902';
const note = (id: number, mine: boolean, pinned = false): MemberNote => ({
  id, user_id: ID, text: `Note ${id}`, pinned, pinned_at: pinned ? '2026-12-23T01:00:00Z' : null, by: mine ? 'Sid Support' : 'Ada Admin',
  at: '2026-12-23T01:00:00Z', mine, removed: null,
});

function make(roles: string[], notes: MemberNote[]) {
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { post: () => of({}) } }] });
  TestBed.inject(Staff).roles.set(roles);
  const f = TestBed.createComponent(MemberNotes);
  f.componentRef.setInput('userId', ID);
  f.componentRef.setInput('notes', notes);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return (id: string, from: ParentNode = el) => from.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
}

describe('staff notes on a member (migration 129)', () => {
  it('whoever opens a member\'s page writes them; only whoever wrote one, or an owner, removes it', () => {
    let q = make(['support'], [note(1, false, true), note(2, true)]);
    expect(q('notes-form')).not.toBeNull();
    expect(q('note-remove', q('note-1')!)).toBeNull();
    expect(q('note-remove', q('note-2')!)).not.toBeNull();
    expect(q('note-unpin-open', q('note-1')!)).not.toBeNull();
    expect(q('note-pin-open', q('note-2')!)).not.toBeNull();
    expect(q('note-1')!.textContent).toContain(NOTES_WORDS.pinned);
    TestBed.resetTestingModule();
    q = make(['owner'], [note(1, false), note(2, true)]);
    expect(q('note-remove', q('note-1')!)).not.toBeNull();
    expect(q('note-remove', q('note-2')!)).not.toBeNull();
  });

  it('a role that doesn\'t open members\' pages only reads them', () => {
    const q = make(['sales'], [note(1, false)]);
    expect(q('notes-form')).toBeNull();
    expect(q('note-remove')).toBeNull();
    expect(q('note-pin-open')).toBeNull();
    expect(q('note-1')!.textContent).toContain('Ada Admin');
  });
});
