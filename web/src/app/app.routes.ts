import { Routes } from '@angular/router';

// The site's addresses match the first website's, so links, bookmarks, the apps' universal links and search engines
// keep working as each part moves across (docs/rebuild-plan.md). Pages load on first use.

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/home').then((m) => m.HomePage) },
  { path: 'auctions', loadComponent: () => import('./pages/search').then((m) => m.SearchPage) },
  { path: 'lot/:id', loadComponent: () => import('./pages/lot').then((m) => m.LotPage) },
  // members: signing in, joining and My Tyrebiter (phase 2, part 1)
  { path: 'signin', loadComponent: () => import('./pages/member/signin').then((m) => m.SignInPage) },
  { path: 'join', loadComponent: () => import('./pages/member/join').then((m) => m.JoinPage) },
  { path: 'forgot', loadComponent: () => import('./pages/member/forgot').then((m) => m.ForgotPage) },
  { path: 'reset', loadComponent: () => import('./pages/member/reset').then((m) => m.ResetPage) },
  { path: 'auth/callback', loadComponent: () => import('./pages/member/callback').then((m) => m.CallbackPage) },
  { path: 'account', loadChildren: () => import('./pages/member/routes').then((m) => m.MEMBER_ROUTES) },
  { path: 'oauth/authorise', loadComponent: () => import('./pages/member/authorise').then((m) => m.AuthorisePage) },
  { path: 'not-me', loadComponent: () => import('./pages/member/not-me').then((m) => m.NotMePage) },
  { path: 'watchlist', loadComponent: () => import('./pages/member/watchlist').then((m) => m.WatchlistPage) },
  { path: 'members/:name', loadComponent: () => import('./pages/member/member-profile').then((m) => m.MemberPage) },
  { path: 'sell', loadComponent: () => import('./pages/sell/sell').then((m) => m.SellPage) },
  { path: 'sell/new', loadComponent: () => import('./pages/sell/list-item').then((m) => m.ListItemPage) },
  { path: 'sell/dashboard', loadComponent: () => import('./pages/sell/my-listings').then((m) => m.MyListingsPage) },
  { path: 'sell/shipping-templates', loadComponent: () => import('./pages/sell/shipping-templates').then((m) => m.ShippingTemplatesPage) },
  // stores, the category pages, help and the legal documents (phase 2, part 4)
  { path: 'stores', loadComponent: () => import('./pages/stores').then((m) => m.StoresPage) },
  { path: 'stores/:slug', loadComponent: () => import('./pages/store').then((m) => m.StorePage) },
  // the dealer dashboard (migration 76): a business's stock and numbers, the way the reference site's dealer tool shows them
  {
    path: 'dealer',
    loadComponent: () => import('./pages/dealer/shell').then((m) => m.DealerShell),
    loadChildren: () => import('./pages/dealer/routes').then((m) => m.DEALER_ROUTES),
  },
  // the dealer directory (migration 110): every store on show by state, suburb and kind, the way the reference site's is
  { path: 'dealers', loadComponent: () => import('./pages/dealers').then((m) => m.DealersPage) },
  { path: 'dealers/all-categories', loadComponent: () => import('./pages/dealer-categories').then((m) => m.DealerCategoriesPage) },
  // a make's dealers (migration 111), each checked on the maker's own dealer list: before /dealers/:a/:b, which would take them
  { path: 'dealers/make/:make', loadComponent: () => import('./pages/dealers').then((m) => m.DealersPage) },
  { path: 'dealers/make/:make/:state', loadComponent: () => import('./pages/dealers').then((m) => m.DealersPage) },
  { path: 'dealers/:a', loadComponent: () => import('./pages/dealers').then((m) => m.DealersPage) },
  { path: 'dealers/:a/:b', loadComponent: () => import('./pages/dealers').then((m) => m.DealersPage) },
  { path: 'for-sale/:cat', loadComponent: () => import('./pages/for-sale').then((m) => m.ForSalePage) },
  { path: 'for-sale/:cat/:state', loadComponent: () => import('./pages/for-sale').then((m) => m.ForSalePage) },
  { path: 'help', loadComponent: () => import('./pages/help').then((m) => m.HelpPage) },
  { path: 'terms', loadComponent: () => import('./pages/legal').then((m) => m.LegalDocPage), data: { doc: 'terms' } },
  { path: 'seller-agreement', loadComponent: () => import('./pages/legal').then((m) => m.LegalDocPage), data: { doc: 'seller-terms' } },
  { path: 'website-terms', loadComponent: () => import('./pages/legal').then((m) => m.LegalDocPage), data: { doc: 'website-terms' } },
  { path: 'api-terms', loadComponent: () => import('./pages/legal').then((m) => m.LegalDocPage), data: { doc: 'api-terms' } },
  { path: 'privacy', loadComponent: () => import('./pages/legal').then((m) => m.LegalDocPage), data: { doc: 'privacy' } },
  // the last public pages (phase 2, part 5)
  { path: 'contact', loadComponent: () => import('./pages/contact').then((m) => m.ContactPage) },
  { path: 'accessibility', loadComponent: () => import('./pages/accessibility').then((m) => m.AccessibilityPage) },
  { path: 'advertise', loadComponent: () => import('./pages/advertise').then((m) => m.AdvertisePage) },
  { path: 'delete-account', loadComponent: () => import('./pages/delete-account').then((m) => m.DeleteAccountPage) },
  { path: 'security-policy', loadComponent: () => import('./pages/security-policy').then((m) => m.SecurityPolicyPage) },
  { path: 'status', loadComponent: () => import('./pages/status').then((m) => m.StatusPageView) },
  // the partner API's reference, for dealer software (migration 81)
  { path: 'developers', loadComponent: () => import('./pages/developers').then((m) => m.DevelopersPage) },
  { path: 'developers/api', loadComponent: () => import('./pages/developers-api').then((m) => m.DevelopersApiPage) },
  { path: 'finance', loadComponent: () => import('./pages/finance').then((m) => m.FinancePage) },
  { path: 'insurance', loadComponent: () => import('./pages/insurance').then((m) => m.InsurancePage) },
  // before you buy (migration 160): a history report to buy, an inspection to book, and Find a mechanic
  { path: 'history-report', loadComponent: () => import('./pages/history-report').then((m) => m.HistoryReportPage) },
  { path: 'inspections', loadComponent: () => import('./pages/inspections').then((m) => m.InspectionsPage) },
  { path: 'mechanics', loadComponent: () => import('./pages/mechanics').then((m) => m.MechanicsPage) },
  { path: 'value-my-car', loadComponent: () => import('./pages/value').then((m) => m.ValuePage) },
  { path: 'value', redirectTo: 'value-my-car' },
  // Reviews & advice and the New Car Showroom (migration 168)
  { path: 'reviews-advice', loadComponent: () => import('./pages/reading').then((m) => m.ReadingPage) },
  { path: 'reviews-advice/search', loadComponent: () => import('./pages/reading').then((m) => m.ReadingListPage) },
  { path: 'reviews-advice/:section', loadComponent: () => import('./pages/reading').then((m) => m.ReadingListPage) },
  { path: 'reviews-advice/:section/:slug', loadComponent: () => import('./pages/article').then((m) => m.ArticlePage) },
  { path: 'new-cars', loadComponent: () => import('./pages/new-cars').then((m) => m.NewCarsPage) },
  { path: 'new-cars/:make', loadComponent: () => import('./pages/new-cars').then((m) => m.NewMakePage) },
  { path: 'new-cars/:make/:model', loadComponent: () => import('./pages/new-cars').then((m) => m.NewModelPage) },
  { path: 'compare', loadComponent: () => import('./pages/compare').then((m) => m.ComparePage) },
  { path: 'makes', loadComponent: () => import('./pages/makes').then((m) => m.MakesPage) },
  { path: 'makes/:make', loadComponent: () => import('./pages/makes').then((m) => m.MakePage) },
  { path: 'makes/:make/:model', loadComponent: () => import('./pages/makes').then((m) => m.MakePage) },
  { path: 'u/:token', loadComponent: () => import('./pages/member/alerts-link').then((m) => m.AlertsLinkPage) },
  // the staff pages (phase 2, part 6): two-step sign-in first, then the shell around every page
  { path: 'security/two-step', loadComponent: () => import('./pages/security/two-step').then((m) => m.TwoStepPage) },
  {
    path: 'admin',
    loadComponent: () => import('./pages/admin/shell').then((m) => m.AdminShell),
    loadChildren: () => import('./pages/admin/routes').then((m) => m.STAFF_ROUTES),
  },
  { path: '**', loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage) },
];
