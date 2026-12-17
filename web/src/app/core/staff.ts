import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Api } from './api';

/** What GET /api/admin/access says: not an admin, an admin who hasn't passed two-step sign-in this session, or in. */
export interface StaffAccess { access: 'no' | 'mfa' | 'ok'; broken?: number }

/**
 * Who may use the staff pages: the first website's requireAdmin(), asked in the browser (GET /api/admin/access, the
 * database's own admin_access()). Signed out: sign in first, then back. An admin who hasn't given their authenticator
 * code this session: two-step sign-in first, then back. Anyone else: home. The API refuses each page's data on its own
 * too, so this only decides what the page shows.
 */
@Injectable({ providedIn: 'root' })
export class Staff {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  /** how many of Site health's checks are failing (the menu's red dot) */
  readonly broken = signal(0);

  /** 'ok': show the page; 'away': sent elsewhere; 'failed': the API didn't answer (the page offers to try again). */
  async door(back: string): Promise<'ok' | 'away' | 'failed'> {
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
      return 'ok';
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
  let asked = 0;
  const load = async (): Promise<void> => {
    const mine = ++asked;
    try {
      const got = await ask();
      // only the latest question's answer is shown (a slower earlier one never replaces it)
      if (mine === asked) { data.set(got); failed.set(false); }
    } catch {
      if (mine === asked) failed.set(true);
    }
  };
  return { data, failed, load };
}
