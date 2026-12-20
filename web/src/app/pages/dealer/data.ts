import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { DealerDashboard, DealerDays, DealerMarket, InboxCounts, StockRow } from '@/lib/dealerWords';
import { Api } from '../../core/api';

/**
 * The business's numbers for the period chosen (GET /api/dealer/dashboard, stock and market), asked together and shared
 * by every page of the dealer dashboard (one for each shell). Only the latest period's answers are shown; a member
 * without a store is told to set one up (the API's 404).
 */
@Injectable()
export class DealerData {
  private readonly api = inject(Api);
  readonly days = signal<DealerDays>(30);
  readonly dash = signal<DealerDashboard | null>(null);
  readonly stock = signal<StockRow[] | null>(null);
  readonly market = signal<DealerMarket | null>(null);
  readonly failed = signal(false);
  readonly noStore = signal(false);
  /** the inbox's numbers for the menu (GET /api/dealer/inbox/counts): new emails, questions waiting */
  readonly inbox = signal<InboxCounts | null>(null);
  private asked = 0;

  async load(days: DealerDays = this.days()): Promise<void> {
    const mine = ++this.asked;
    this.days.set(days);
    this.failed.set(false);
    const q = { days: String(days) };
    try {
      const [dash, stock, market] = await Promise.all([
        firstValueFrom(this.api.get<DealerDashboard>('/api/dealer/dashboard', q)),
        firstValueFrom(this.api.get<{ stock: StockRow[] }>('/api/dealer/stock', q)),
        firstValueFrom(this.api.get<DealerMarket>('/api/dealer/market', q)),
      ]);
      if (mine !== this.asked) return;
      this.dash.set(dash);
      this.stock.set(stock.stock ?? []);
      this.market.set(market);
    } catch (e) {
      if (mine !== this.asked) return;
      if (e instanceof HttpErrorResponse && e.status === 404) this.noStore.set(true);
      else this.failed.set(true);
    }
  }

  /** How many emails are new and questions waiting (the menu's number), again after the inbox changes. Without it, the
   *  menu goes without its number. */
  async loadInbox(): Promise<void> {
    try {
      this.inbox.set(await firstValueFrom(this.api.get<InboxCounts>('/api/dealer/inbox/counts')));
    } catch {
      // the menu goes without its number
    }
  }
}
