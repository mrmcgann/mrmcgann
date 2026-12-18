import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, type Routes } from '@angular/router';
import { STAFF_NAV, STAFF_SHELL } from '@/lib/staffWords';
import { privatePage } from '../../core/page';

/** A staff page that moves to the new website in the next part (docs/rebuild-plan.md): until then it's on the current one. */
@Component({
  selector: 'tb-admin-moving',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="d2">{{ name }}.</h1>
    <div class="empty" data-testid="admin-moving"><span class="muted">{{ words }}</span></div>
  `,
})
export class StaffMovingPage {
  readonly name: string = inject(ActivatedRoute).snapshot.data['name'] || 'This page';
  readonly words = STAFF_SHELL.moving(this.name);
  constructor() { privatePage(`${this.name} · Admin`); }
}

/** The staff menu's label for a page (its name on the "moving" page). */
const named = (path: string) => STAFF_NAV.find(([href]) => href === `/admin/${path}`)?.[1] ?? path;
const moving = (path: string) => ({ path, component: StaffMovingPage, data: { name: named(path) } });

/** The staff pages, inside the shell (pages/admin/shell.ts), each loaded on first use. */
export const STAFF_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./today').then((m) => m.AdminTodayPage) },
  { path: 'listings', loadComponent: () => import('./listings').then((m) => m.AdminListingsPage) },
  { path: 'listings/:id', loadComponent: () => import('./listing').then((m) => m.AdminListingPage) },
  { path: 'balances', loadComponent: () => import('./balances').then((m) => m.AdminBalancesPage) },
  { path: 'sales-problems', loadComponent: () => import('./problems').then((m) => m.AdminProblemsPage) },
  { path: 'reports', loadComponent: () => import('./reports').then((m) => m.AdminReportsPage) },
  { path: 'questions', loadComponent: () => import('./questions').then((m) => m.AdminQuestionsPage) },
  { path: 'feedback', loadComponent: () => import('./feedback').then((m) => m.AdminFeedbackPage) },
  { path: 'users', loadComponent: () => import('./members').then((m) => m.AdminMembersPage) },
  { path: 'stores', loadComponent: () => import('./stores').then((m) => m.AdminStoresPage) },
  { path: 'messages', loadComponent: () => import('./messages').then((m) => m.AdminMessagesPage) },
  { path: 'leads', loadComponent: () => import('./leads').then((m) => m.AdminLeadsPage) },
  { path: 'partners', loadComponent: () => import('./partners').then((m) => m.AdminPartnersPage) },
  { path: 'ads', loadComponent: () => import('./ads').then((m) => m.AdminAdsPage) },
  { path: 'creators', loadComponent: () => import('./creators').then((m) => m.AdminCreatorsPage) },
  { path: 'newsletter', loadComponent: () => import('./newsletter').then((m) => m.AdminNewsletterPage) },
  { path: 'settings', loadComponent: () => import('./settings').then((m) => m.AdminSettingsPage) },
  { path: 'security', loadComponent: () => import('./security').then((m) => m.AdminSecurityPage) },
  // the agent model's address for a listing's staff page, as the first website sends it on in the marketplace
  { path: 'lots/:id', redirectTo: 'listings/:id' },
  { path: 'lots', redirectTo: 'listings' },
  // the information machine's pages, next
  ...['insights', 'seo', 'health'].map(moving),
];
