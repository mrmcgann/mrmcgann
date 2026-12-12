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
  building('signin', 'Signing in'),
  building('join', 'Joining'),
  building('sell', 'Selling'),
  building('sell/new', 'Listing an item'),
  building('sell/dashboard', 'My listings'),
  building('watchlist', 'Your watchlist'),
  building('account', 'My Tyrebiter'),
  building('account/balance', 'Your balance'),
  building('account/notifications', 'Notifications'),
  building('account/store', 'Your store'),
  building('stores', 'Stores'),
  building('members/:name', 'Member profiles'),
  building('for-sale/:cat', 'Category pages'),
  building('help', 'The help centre'),
  building('terms', 'The terms'),
  building('privacy', 'The privacy policy'),
  { path: '**', component: NotFoundPage },
];
