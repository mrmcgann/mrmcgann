import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CONTACT_PAGE } from '@/lib/pageWords';
import { Api } from '../core/api';
import { errorText } from '../core/errors';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

/**
 * Contact us (the first website's /contact): our phone and hours, the marketplace's scam check, and a message to our
 * team (POST /api/contact: kept for the team and emailed to them, replies to the sender). Both websites' words.
 */
@Component({
  selector: 'tb-contact-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:760px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:22px">
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="lede" style="margin:0">{{ w.lede(site.config.phone) }}</p>
      <div class="notice" data-testid="contact-scam"><b>{{ w.scamLabel }}</b> {{ w.scam }}</div>
      @if (sent()) {
        <div class="notice ok" role="status" data-testid="contact-sent">{{ w.sent }}</div>
      } @else {
        <form class="formcard" (submit)="send($event)" novalidate data-testid="contact-form">
          <div class="row2">
            <label class="field"><span>{{ w.name }}</span><input class="input" name="name" autocomplete="name" required /></label>
            <label class="field"><span>{{ w.email }}</span><input class="input" name="email" type="email" autocomplete="email" required /></label>
          </div>
          <label class="field"><span>{{ w.topic }}</span><select class="input" name="topic">@for (t of w.topics; track t) { <option [selected]="t === topic">{{ t }}</option> }</select></label>
          <label class="field"><span>{{ w.message }}</span><textarea class="input" name="message" required minlength="10"></textarea></label>
          @if (err()) { <div class="notice bad" role="alert">{{ err() }}</div> }
          <button class="btn btn-blue" [disabled]="busy()">{{ busy() ? w.sending : w.send }}</button>
        </form>
      }
      <p class="hint">{{ details() }}</p>
    </div>
  `,
})
export class ContactPage {
  readonly w = CONTACT_PAGE;
  readonly site = inject(Site);
  /** what it's about, already chosen by the page they came from (the accessibility page) */
  readonly topic = inject(ActivatedRoute).snapshot.queryParamMap.get('topic') ?? '';
  private readonly api = inject(Api);
  readonly sent = signal(false);
  readonly busy = signal(false);
  readonly err = signal('');

  constructor() {
    pageMeta()({ title: CONTACT_PAGE.title, description: CONTACT_PAGE.description, path: '/contact' });
  }

  details(): string {
    const c = this.site.config;
    return [c.legalName, c.abn ? `ABN ${c.abn}` : '', c.address].filter(Boolean).join(' · ');
  }

  async send(e: Event) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>;
    this.busy.set(true);
    this.err.set('');
    try {
      await firstValueFrom(this.api.post('/api/contact', f));
      this.sent.set(true);
    } catch (x) {
      this.err.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }
}
