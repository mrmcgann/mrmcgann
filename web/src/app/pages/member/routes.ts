import type { Routes } from '@angular/router';

/** My Tyrebiter's pages (/account), each loaded on first use; listed here so that the first page anybody opens doesn't carry their names. */
export const MEMBER_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./account').then((m) => m.AccountPage) },
  // the vehicle history reports they've bought (migration 160)
  { path: 'reports', loadComponent: () => import('./reports').then((m) => m.ReportsPage) },
  { path: 'reports/:id', loadComponent: () => import('./report').then((m) => m.ReportPage) },
  { path: 'couriers', loadComponent: () => import('./couriers').then((m) => m.CouriersPage) },
  { path: 'couriers/new', loadComponent: () => import('./courier-new').then((m) => m.CourierNew) },
  { path: 'couriers/:id', loadComponent: () => import('./courier').then((m) => m.CourierPage) },
  { path: 'balance', loadComponent: () => import('./balance').then((m) => m.BalancePage) },
  { path: 'cards', loadComponent: () => import('./cards').then((m) => m.SavedCardsPage) },
  { path: 'autopay', loadComponent: () => import('./autopay').then((m) => m.AutoPayPage) },
  { path: 'notifications', loadComponent: () => import('./notifications').then((m) => m.NotificationsPage) },
  { path: 'teams', loadComponent: () => import('./teams').then((m) => m.TeamsPage) },
  { path: 'api', loadComponent: () => import('./api-apps').then((m) => m.ApiAppsPage) },
  { path: 'invoicing', loadComponent: () => import('./invoicing').then((m) => m.InvoicingPage) },
  { path: 'advertising', loadComponent: () => import('./advertising').then((m) => m.AdvertisingPage) },
  { path: 'recently-viewed', loadComponent: () => import('./recently-viewed').then((m) => m.RecentlyViewedPage) },
  { path: 'chats', loadComponent: () => import('./chats').then((m) => m.ChatsPage) },
  { path: 'chats/:id', loadComponent: () => import('./chats').then((m) => m.ChatsPage) },
  { path: 'security', loadComponent: () => import('./security').then((m) => m.LoginSecurityPage) },
  { path: 'invoices/:id', loadComponent: () => import('./purchase').then((m) => m.PurchasePage) },
  // dispute reports (migration 96): the buyer files one about a purchase; both of them see it and add to it
  { path: 'invoices/:id/dispute', loadComponent: () => import('./dispute-new').then((m) => m.DisputeNewPage) },
  { path: 'disputes/:id', loadComponent: () => import('./dispute').then((m) => m.DisputePage) },
  // a message that reads like a known scam, from the email that carried it (migration 186)
  { path: 'warning/:id', loadComponent: () => import('./warning').then((m) => m.WarningPage) },
  { path: 'store', loadComponent: () => import('./store').then((m) => m.YourStorePage) },
  { path: 'creator', loadComponent: () => import('../building').then((m) => m.BuildingPage), data: { name: 'Your creator link' } },
];
