import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { STAFF_NAV, STAFF_SHELL } from '@/lib/staffWords';
import { STAFF_REFUSALS, STAFF_ROLE_SHELL, staffRolesLine } from '@/lib/staffRoles';
import { Staff } from '../../core/staff';
import { privatePage } from '../../core/page';

/**
 * Around every staff page (the first website's admin layout): the door first (Staff.door: sign in, two-step sign-in,
 * paused access told why, or home for anyone who isn't on the team), then the staff menu with the pages their roles
 * include (staff roles, migration 128), with a red dot on Site health while one of its checks is failing. A page their
 * roles don't include says so in place of the page. The pages themselves are made only once the door says yes and their
 * roles include them, so none of them asks the API for anything before then; on the server the page is only the
 * "checking" line.
 */
@Component({
  selector: 'tb-admin',
  imports: [RouterLink, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (state()) {
      @case ('ok') {
        <div class="wrap admin-shell" data-testid="admin-shell">
          <nav class="side-nav" aria-label="Admin" style="display:flex">
            <span class="h">{{ w.menu }}</span>
            @for (n of nav(); track n[0]) {
              <a [routerLink]="n[0]" [class.on]="on(n[0])" [attr.aria-current]="on(n[0]) ? 'page' : null">{{ n[1] }}@if (n[0] === '/admin/health' && staff.broken()) {<span class="navdot" [attr.aria-label]="w.broken(staff.broken())" [title]="w.broken(staff.broken())" data-testid="health-dot"></span>}</a>
            }
          </nav>
          @if (allowed()) {
            <div class="admin-page"><router-outlet /></div>
          } @else {
            <div class="admin-page">
              <div class="empty" data-testid="admin-no-role">
                <b>{{ r.noRole }}</b>
                <span class="muted">{{ r.noRoleLede }} {{ r.roles(rolesLine()) }}</span>
                <a class="btn btn-dark" routerLink="/admin">{{ r.home }}</a>
              </div>
            </div>
          }
        </div>
      }
      @case ('paused') {
        <div class="wrap" style="padding:96px 16px">
          <div class="empty" data-testid="admin-paused">
            <b>{{ r.pausedTitle }}</b>
            <span class="muted">{{ staff.paused() === 'check' ? stop.paused.check : stop.paused.idle }}</span>
            <a class="btn btn-dark" routerLink="/">{{ r.pausedHome }}</a>
          </div>
        </div>
      }
      @case ('failed') {
        <div class="wrap" style="padding:96px 16px">
          <div class="empty" data-testid="admin-failed"><span class="muted">{{ w.failed }}</span><button type="button" class="btn btn-dark" (click)="open()">{{ w.again }}</button></div>
        </div>
      }
      @default {
        <div class="wrap" style="padding:96px 16px"><p class="muted" data-testid="admin-checking">{{ w.checking }}</p></div>
      }
    }
  `,
})
export class AdminShell {
  readonly staff = inject(Staff);
  private readonly router = inject(Router);
  readonly w = STAFF_SHELL;
  readonly r = STAFF_ROLE_SHELL;
  readonly stop = STAFF_REFUSALS;
  /** the menu: the pages their roles include */
  readonly nav = computed(() => STAFF_NAV.filter(([href]) => this.staff.canOpen(href)));
  readonly rolesLine = computed(() => staffRolesLine(this.staff.roles()));
  readonly state = signal<'checking' | 'ok' | 'paused' | 'failed'>('checking');
  /** the page's address, kept current (the menu marks the page they're on; RouterLinkActive would add its weight to every page's first download) */
  private readonly path = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url.split(/[?#]/)[0])),
    { initialValue: this.router.url.split(/[?#]/)[0] });

  /** whether their roles include the page they're on */
  readonly allowed = computed(() => this.staff.canOpen(this.path()));

  private readonly host = inject(ElementRef<HTMLElement>);

  constructor() {
    privatePage(STAFF_SHELL.title);
    afterNextRender(() => void this.open());
    // on a phone the menu is one row that scrolls sideways: keep the page they're on in view (the row only, never the
    // page), once it's drawn (the shell is only ever "ok" in the browser)
    effect(() => {
      this.path();
      if (this.state() === 'ok') setTimeout(() => this.keepInView());
    });
  }

  private keepInView(): void {
    const nav = (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>('.side-nav');
    const on = nav?.querySelector<HTMLElement>('a.on');
    if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, on.offsetLeft - nav.offsetLeft - 16);
  }

  /** the menu item for the page they're on (a listing's page is under Listings) */
  on(href: string): boolean {
    const p = this.path();
    return href === '/admin' ? p === '/admin' : p === href || p.startsWith(`${href}/`);
  }

  async open(): Promise<void> {
    this.state.set('checking');
    const said = await this.staff.door(this.router.url);
    if (said !== 'away') this.state.set(said);
  }
}
