import type { Routes } from '@angular/router';

/** The staff pages, inside the shell (pages/admin/shell.ts), each loaded on first use. */
export const STAFF_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./today').then((m) => m.AdminTodayPage) },
  { path: 'listings', loadComponent: () => import('./listings').then((m) => m.AdminListingsPage) },
  { path: 'listings/:id', loadComponent: () => import('./listing').then((m) => m.AdminListingPage) },
  { path: 'balances', loadComponent: () => import('./balances').then((m) => m.AdminBalancesPage) },
  { path: 'money', loadComponent: () => import('./money').then((m) => m.AdminMoneyPage) },
  { path: 'prices', loadComponent: () => import('./prices').then((m) => m.AdminPricesPage) },
  { path: 'invoicing', loadComponent: () => import('./invoicing').then((m) => m.AdminInvoicingPage) },
  { path: 'sales-problems', loadComponent: () => import('./problems').then((m) => m.AdminProblemsPage) },
  { path: 'disputes', loadComponent: () => import('./disputes').then((m) => m.AdminDisputesPage) },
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
  { path: 'insights', loadComponent: () => import('./insights').then((m) => m.AdminInsightsPage) },
  { path: 'seo', loadComponent: () => import('./seo').then((m) => m.AdminSeoPage) },
  { path: 'health', loadComponent: () => import('./health').then((m) => m.AdminHealthPage) },
  { path: 'health/errors/:id', loadComponent: () => import('./health-error').then((m) => m.AdminHealthErrorPage) },
  // the agent model's address for a listing's staff page, as the first website sends it on in the marketplace
  { path: 'lots/:id', redirectTo: 'listings/:id' },
  { path: 'lots', redirectTo: 'listings' },
];
