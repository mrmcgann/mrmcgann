import { Routes } from '@angular/router';
import { HomePage } from './pages/home';
import { BuildingPage } from './pages/building';
import { NotFoundPage } from './pages/not-found';

// The site's addresses match the first website's, so links, bookmarks, the apps' universal links and search engines
// keep working as each part moves across (docs/rebuild-plan.md). Pages load on first use.
const building = (path: string, name: string) => ({ path, component: BuildingPage, data: { name } });

export const routes: Routes = [
  { path: '', component: HomePage },
  { path: 'auctions', loadComponent: () => import('./pages/search').then((m) => m.SearchPage) },
  { path: 'lot/:id', loadComponent: () => import('./pages/lot').then((m) => m.LotPage) },
  // members: signing in, joining and My Tyrebiter (phase 2, part 1)
  { path: 'signin', loadComponent: () => import('./pages/member/signin').then((m) => m.SignInPage) },
  { path: 'join', loadComponent: () => import('./pages/member/join').then((m) => m.JoinPage) },
  { path: 'forgot', loadComponent: () => import('./pages/member/forgot').then((m) => m.ForgotPage) },
  { path: 'reset', loadComponent: () => import('./pages/member/reset').then((m) => m.ResetPage) },
  { path: 'auth/callback', loadComponent: () => import('./pages/member/callback').then((m) => m.CallbackPage) },
  { path: 'account', loadComponent: () => import('./pages/member/account').then((m) => m.AccountPage) },
  { path: 'account/balance', loadComponent: () => import('./pages/member/balance').then((m) => m.BalancePage) },
  { path: 'account/notifications', loadComponent: () => import('./pages/member/notifications').then((m) => m.NotificationsPage) },
  building('account/invoices/:id', 'Your purchase'),
  building('account/creator', 'Your creator link'),
  building('sell', 'Selling'),
  building('sell/new', 'Listing an item'),
  building('sell/dashboard', 'My listings'),
  building('watchlist', 'Your watchlist'),
  building('account/store', 'Your store'),
  building('stores', 'Stores'),
  building('members/:name', 'Member profiles'),
  building('for-sale/:cat', 'Category pages'),
  building('help', 'The help centre'),
  building('terms', 'The terms'),
  building('privacy', 'The privacy policy'),
  building('admin', 'The staff pages'),
  { path: '**', component: NotFoundPage },
];
