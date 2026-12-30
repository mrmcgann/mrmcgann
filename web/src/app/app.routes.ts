import { Routes } from '@angular/router';

// The site's addresses match the first website's, so links, bookmarks, the apps' universal links and search engines
// keep working as each part moves across (docs/rebuild-plan.md). Pages load on first use.
const building = (path: string, name: string) => ({ path, loadComponent: () => import('./pages/building').then((m) => m.BuildingPage), data: { name } });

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
  { path: 'account', loadComponent: () => import('./pages/member/account').then((m) => m.AccountPage) },
  // the vehicle history reports they've bought (migration 160)
  { path: 'account/reports', loadComponent: () => import('./pages/member/reports').then((m) => m.ReportsPage) },
  { path: 'account/reports/:id', loadComponent: () => import('./pages/member/report').then((m) => m.ReportPage) },
  { path: 'account/couriers', loadComponent: () => import('./pages/member/couriers').then((m) => m.CouriersPage) },
  { path: 'account/couriers/new', loadComponent: () => import('./pages/member/courier-new').then((m) => m.CourierNew) },
  { path: 'account/couriers/:id', loadComponent: () => import('./pages/member/courier').then((m) => m.CourierPage) },
  { path: 'account/balance', loadComponent: () => import('./pages/member/balance').then((m) => m.BalancePage) },
  { path: 'account/cards', loadComponent: () => import('./pages/member/cards').then((m) => m.SavedCardsPage) },
  { path: 'account/autopay', loadComponent: () => import('./pages/member/autopay').then((m) => m.AutoPayPage) },
  { path: 'account/notifications', loadComponent: () => import('./pages/member/notifications').then((m) => m.NotificationsPage) },
  { path: 'account/teams', loadComponent: () => import('./pages/member/teams').then((m) => m.TeamsPage) },
  { path: 'account/api', loadComponent: () => import('./pages/member/api-apps').then((m) => m.ApiAppsPage) },
  { path: 'oauth/authorise', loadComponent: () => import('./pages/member/authorise').then((m) => m.AuthorisePage) },
  { path: 'account/invoicing', loadComponent: () => import('./pages/member/invoicing').then((m) => m.InvoicingPage) },
  { path: 'account/advertising', loadComponent: () => import('./pages/member/advertising').then((m) => m.AdvertisingPage) },
  { path: 'account/recently-viewed', loadComponent: () => import('./pages/member/recently-viewed').then((m) => m.RecentlyViewedPage) },
  { path: 'account/chats', loadComponent: () => import('./pages/member/chats').then((m) => m.ChatsPage) },
  { path: 'account/chats/:id', loadComponent: () => import('./pages/member/chats').then((m) => m.ChatsPage) },
  { path: 'account/security', loadComponent: () => import('./pages/member/security').then((m) => m.LoginSecurityPage) },
  { path: 'watchlist', loadComponent: () => import('./pages/member/watchlist').then((m) => m.WatchlistPage) },
  { path: 'account/invoices/:id', loadComponent: () => import('./pages/member/purchase').then((m) => m.PurchasePage) },
  // dispute reports (migration 96): the buyer files one about a purchase; both of them see it and add to it
  { path: 'account/invoices/:id/dispute', loadComponent: () => import('./pages/member/dispute-new').then((m) => m.DisputeNewPage) },
  { path: 'account/disputes/:id', loadComponent: () => import('./pages/member/dispute').then((m) => m.DisputePage) },
  { path: 'members/:name', loadComponent: () => import('./pages/member/member-profile').then((m) => m.MemberPage) },
  { path: 'sell', loadComponent: () => import('./pages/sell/sell').then((m) => m.SellPage) },
  { path: 'sell/new', loadComponent: () => import('./pages/sell/list-item').then((m) => m.ListItemPage) },
  { path: 'sell/dashboard', loadComponent: () => import('./pages/sell/my-listings').then((m) => m.MyListingsPage) },
  { path: 'sell/shipping-templates', loadComponent: () => import('./pages/sell/shipping-templates').then((m) => m.ShippingTemplatesPage) },
  // stores, the category pages, help and the legal documents (phase 2, part 4)
  { path: 'stores', loadComponent: () => import('./pages/stores').then((m) => m.StoresPage) },
  { path: 'stores/:slug', loadComponent: () => import('./pages/store').then((m) => m.StorePage) },
  { path: 'account/store', loadComponent: () => import('./pages/member/store').then((m) => m.YourStorePage) },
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
  building('account/creator', 'Your creator link'),
  // the staff pages (phase 2, part 6): two-step sign-in first, then the shell around every page
  { path: 'security/two-step', loadComponent: () => import('./pages/security/two-step').then((m) => m.TwoStepPage) },
  {
    path: 'admin',
    loadComponent: () => import('./pages/admin/shell').then((m) => m.AdminShell),
    loadChildren: () => import('./pages/admin/routes').then((m) => m.STAFF_ROUTES),
  },
  { path: '**', loadComponent: () => import('./pages/not-found').then((m) => m.NotFoundPage) },
];
