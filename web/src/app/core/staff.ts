import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { staffCanDo, staffCanOpen } from '@/lib/staffRoles';
import { Api } from './api';
import { errorCode } from './errors';

/**
 * What GET /api/admin/access says: not staff, staff whose access is paused (and why), staff who haven't passed
 * two-step sign-in this session, or in, with their roles (migration 128).
 */
export interface StaffAccess { access: 'no' | 'mfa' | 'key' | 'ok' | 'paused'; roles?: string[]; paused?: 'idle' | 'check' | 'shut'; key?: StaffKeyState; broken?: number }

/**
 * Once we sign members in ourselves, the staff pages open with a passkey (migration 182): 'touch', to use it; 'waiting' for an owner to say
 * yes to it (`opens`: when it opens by itself, for an only owner); 'no', one did say no; 'none', they haven't got one.
 */
export interface StaffKeyState { state: 'touch' | 'waiting' | 'no' | 'none'; since?: string; opens?: string | null }

/**
 * Who may use the staff pages: the first website's requireAdmin(), asked in the browser (GET /api/admin/access, the
 * database's own staff_access()). Signed out: sign in first, then back. Staff who haven't given their authenticator
 * code this session: two-step sign-in first, then back (once we sign members in ourselves, their passkey, in place). Staff whose access is
 * paused: told why. Anyone else: home.
 * In, the menu and each page show what their roles include (src/lib/staffRoles.ts); the API refuses each page's data
 * and each action on its own too, so this only decides what the pages show.
 */
@Injectable({ providedIn: 'root' })
export class Staff {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  /** how many of Site health's checks are failing (the menu's red dot) */
  readonly broken = signal(0);
  /** their roles (none until the door has said) */
  readonly roles = signal<string[]>([]);
  /** why their access is paused, while it is */
  readonly paused = signal<'idle' | 'check' | 'shut' | null>(null);

  /** where their passkey is up to, while the door wants it */
  readonly key = signal<StaffKeyState | null>(null);
  /** goes up each time the API says the door's shut while they're on a page (an owner has taken their passkey off, say): the shell asks again */
  readonly shut = signal(0);

  /** Whether their roles include the page at this address (an owner, every one). */
  canOpen(path: string): boolean {
    return staffCanOpen(this.roles(), path);
  }

  /** Whether their roles include the action (with what it sends, for a setting or closing an account). */
  can(action: string, body?: Record<string, unknown>): boolean {
    return staffCanDo(this.roles(), action, body);
  }

  /** 'ok': show the page; 'away': sent elsewhere; 'paused': their access is paused; 'key': it wants their passkey; 'failed': the API didn't answer (the page offers to try again). */
  async door(back: string): Promise<'ok' | 'away' | 'paused' | 'key' | 'failed'> {
    let a: StaffAccess;
    try {
      a = await firstValueFrom(this.api.get<StaffAccess>('/api/admin/access'));
    } catch (e) {
      // not signed in (a pass that ran out has already been refreshed once): sign in, then back here
      if (e instanceof HttpErrorResponse && e.status === 401) {
        await this.router.navigate(['/signin'], { queryParams: { next: back }, replaceUrl: true });
        return 'away';
      }
      return 'failed';
    }
    if (a.access === 'ok') {
      this.broken.set(a.broken ?? 0);
      this.roles.set(Array.isArray(a.roles) ? a.roles.filter((r) => typeof r === 'string') : []);
      this.paused.set(null);
      this.key.set(null);
      return 'ok';
    }
    if (a.access === 'key') {
      this.roles.set([]);
      this.key.set(a.key ?? { state: 'touch' });
      return 'key';
    }
    if (a.access === 'paused') {
      this.roles.set([]);
      this.paused.set(a.paused === 'check' || a.paused === 'shut' ? a.paused : 'idle');
      return 'paused';
    }
    if (a.access === 'mfa') await this.router.navigate(['/security/two-step'], { queryParams: { next: back }, replaceUrl: true });
    else await this.router.navigateByUrl('/', { replaceUrl: true });
    return 'away';
  }
}

/** What a staff action said back: its own words to show (a note or message), if any. */
export function saidNote(answer: unknown): string | null {
  const o = (answer ?? {}) as { note?: unknown; message?: unknown };
  const said = typeof o.note === 'string' && o.note ? o.note : typeof o.message === 'string' && o.message ? o.message : null;
  return said;
}

/**
 * A staff page's data from the API: asked when the page opens (and again whenever the page asks: its address's
 * search changed, or an action was done). failed: it didn't come (the page offers to try again).
 */
export function staffData<T>(ask: () => Promise<T>) {
  const data = signal<T | null>(null);
  const failed = signal(false);
  const staff = inject(Staff);
  let asked = 0;
  const load = async (): Promise<void> => {
    const mine = ++asked;
    try {
      const got = await ask();
      // only the latest question's answer is shown (a slower earlier one never replaces it)
      if (mine === asked) { data.set(got); failed.set(false); }
    } catch (e) {
      if (mine !== asked) return;
      failed.set(true);
      // (the door's shut: their passkey was taken off, or they're off the team)
      if (errorCode(e) === 'staff_key') staff.shut.update((n) => n + 1);
    }
  };
  return { data, failed, load };
}
