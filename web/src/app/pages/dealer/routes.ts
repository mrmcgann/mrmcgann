import type { Routes } from '@angular/router';

/** The dealer dashboard's pages, inside its shell (pages/dealer/shell.ts), each loaded on first use. */
export const DEALER_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./dashboard').then((m) => m.DealerHomePage) },
  { path: 'inbox', loadComponent: () => import('./inbox').then((m) => m.DealerInboxPage) },
  { path: 'chat', loadComponent: () => import('./chat').then((m) => m.DealerChatPage) },
  { path: 'special-offers', loadComponent: () => import('./special-offers').then((m) => m.ListingOffersPage) },
  { path: 'offers', loadComponent: () => import('./offers').then((m) => m.DealerOffersPage) },
  { path: 'enquiry-forms', loadComponent: () => import('./forms').then((m) => m.DealerFormsPage) },
  { path: 'listing-text', loadComponent: () => import('./listing-text').then((m) => m.DealerListingTextPage) },
  { path: 'services', loadComponent: () => import('./services').then((m) => m.DealerServicesPage) },
  { path: 'locations', loadComponent: () => import('./locations').then((m) => m.DealerLocationsPage) },
  { path: 'makes', loadComponent: () => import('./makes').then((m) => m.DealerMakesPage) },
  { path: 'stock', loadComponent: () => import('./stock').then((m) => m.DealerStockPage) },
  { path: 'top-picks', loadComponent: () => import('./top-picks').then((m) => m.DealerTopPicksPage) },
  { path: 'upload', loadComponent: () => import('./upload').then((m) => m.DealerUploadPage) },
  { path: 'shop', loadComponent: () => import('./shop').then((m) => m.DealerShopPage) },
  { path: 'spins', loadComponent: () => import('./spins').then((m) => m.DealerSpinsPage) },
  { path: 'insights', loadComponent: () => import('./insights').then((m) => m.DealerInsightsPage) },
  { path: 'leads', loadComponent: () => import('./reports').then((m) => m.DealerLeadsPage) },
  { path: 'aged', loadComponent: () => import('./reports').then((m) => m.DealerAgedPage) },
  { path: 'popular', loadComponent: () => import('./reports').then((m) => m.DealerPopularPage) },
  { path: 'time-to-sell', loadComponent: () => import('./reports').then((m) => m.DealerTimeToSellPage) },
  { path: 'audience', loadComponent: () => import('./reports').then((m) => m.DealerAudiencePage) },
  { path: 'searches', loadComponent: () => import('./reports').then((m) => m.DealerWantPage) },
  { path: 'team', loadComponent: () => import('./team').then((m) => m.DealerTeamPage) },
  { path: 'software', loadComponent: () => import('./software').then((m) => m.DealerSoftwarePage) },
];
