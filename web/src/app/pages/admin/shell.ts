import { ChangeDetectionStrategy, Component, ElementRef, Injector, ViewEncapsulation, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { STAFF_NAV, STAFF_SHELL, staffWhen } from '@/lib/staffWords';
import { STAFF_KEY, STAFF_REFUSALS, STAFF_ROLE_SHELL, staffRolesLine } from '@/lib/staffRoles';
import { Staff } from '../../core/staff';
import { privatePage } from '../../core/page';

/**
 * Around every staff page (the first website's admin layout): the door first (Staff.door: sign in, two-step sign-in,
 * paused access told why, or home for anyone who isn't on the team), then the staff menu with the pages their roles
 * include (staff roles, migration 128), with a red dot on Site health while one of its checks is failing. A page their
 * roles don't include says so in place of the page. Once we sign members in ourselves, the door wants their passkey: here, in place, and it
 * says where a new one's up to (migration 182). The pages themselves are made only once the door says yes and their
 * roles include them, so none of them asks the API for anything before then; on the server the page is only the
 * "checking" line.
 */
@Component({
  selector: 'tb-admin',
  imports: [RouterLink, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // (for what's inside it too: its parts are components of their own)
  encapsulation: ViewEncapsulation.None,
  styleUrl: './admin.css',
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
            <b>{{ staff.paused() === 'shut' ? r.shutTitle : r.pausedTitle }}</b>
            <span class="muted">{{ stop.paused[staff.paused() ?? 'idle'] }}</span>
            <a class="btn btn-dark" routerLink="/">{{ r.pausedHome }}</a>
          </div>
        </div>
      }
      @case ('key') {
        <div class="wrap" style="padding:96px 16px">
          @switch (staff.key()?.state) {
            @case ('waiting') {
              <div class="empty" data-testid="admin-key-waiting">
                <b>{{ k.waitingTitle }}</b>
                <span class="muted">{{ staff.key()?.opens ? k.waitingAlone(when(staff.key()!.opens!)) : k.waitingLede }}</span>
                <button type="button" class="btn btn-dark" (click)="open()" data-testid="admin-key-again">{{ k.again }}</button>
              </div>
            }
            @case ('no') {
              <div class="empty" data-testid="admin-key-no"><b>{{ k.noTitle }}</b><span class="muted">{{ k.noLede }}</span><a class="btn btn-dark" routerLink="/">{{ r.pausedHome }}</a></div>
            }
            @case ('none') {
              <div class="empty" data-testid="admin-key-none"><b>{{ k.noneTitle }}</b><span class="muted">{{ k.noneLede }}</span><a class="btn btn-blue" routerLink="/account/security">{{ k.add }}</a></div>
            }
            @default {
              <div class="empty" data-testid="admin-key-touch">
                <b>{{ k.touchTitle }}</b>
                <span class="muted">{{ k.touchLede }}</span>
                <button type="button" class="btn btn-blue" (click)="use()" data-testid="admin-key-use">{{ k.use }}</button>
              </div>
            }
          }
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
  readonly k = STAFF_KEY;
  /** the menu: the pages their roles include */
  readonly nav = computed(() => STAFF_NAV.filter(([href]) => this.staff.canOpen(href)));
  readonly rolesLine = computed(() => staffRolesLine(this.staff.roles()));
  readonly state = signal<'checking' | 'ok' | 'paused' | 'key' | 'failed'>('checking');
  /** the page's address, kept current (the menu marks the page they're on; RouterLinkActive would add its weight to every page's first download) */
  private readonly path = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url.split(/[?#]/)[0])),
    { initialValue: this.router.url.split(/[?#]/)[0] });

  /** whether their roles include the page they're on */
  readonly allowed = computed(() => this.staff.canOpen(this.path()));

  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);

  constructor() {
    privatePage(STAFF_SHELL.title);
    afterNextRender(() => void this.open());
    // the door's been shut on a page they had open: asked again, so they're told why
    effect(() => {
      if (this.staff.shut()) untracked(() => void this.open());
    });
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

  when(iso: string): string { return staffWhen(iso, ''); }

  /** Their passkey, and nothing else, in place; then the door again. */
  async use(): Promise<void> {
    const { ask } = await import('../../core/first');
    if (await ask(this.injector, true)) await this.open();
  }

  async open(): Promise<void> {
    this.state.set('checking');
    const said = await this.staff.door(this.router.url);
    if (said !== 'away') this.state.set(said);
  }
}
