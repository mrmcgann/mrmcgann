import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS_PAGE } from '@/lib/pageWords';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

/**
 * How everybody can use Tyrebiter (build 30; register section 135): with a screen reader, a keyboard alone, big words or a voice, what doesn't work as well
 * as it should, how it's checked (tests/access), and how to tell us. In the footer and Help.
 */
@Component({
  selector: 'tb-accessibility-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    section { display: flex; flex-direction: column; gap: 12px; padding: 0; }
    h2 { font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
    dl { display: flex; flex-direction: column; gap: 14px; margin: 0; }
    dt { font-size: 17px; font-weight: 700; }
    dd, p { margin: 0; font-size: 17px; line-height: 1.65; color: var(--ink2); }
  `],
  template: `
    <div class="wrap" style="max-width:820px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:36px">
      <div style="display:flex;flex-direction:column;gap:14px">
        <h1 class="d2">{{ w.heading }}</h1>
        <p class="lede" style="margin:0">{{ w.lede }}</p>
      </div>
      @for (s of w.sections; track s[0]) {
        <section>
          <h2>{{ s[0] }}</h2>
          <dl>@for (x of s[1]; track x[0]) { <div><dt>{{ x[0] }}</dt><dd>{{ x[1] }}</dd></div> }</dl>
        </section>
      }
      <section data-testid="access-tell">
        <h2>{{ w.tell }}</h2>
        <p>{{ w.tellHow }}</p>
        @if (site.config.phone; as phone) { <p>{{ w.ring(phone) }}</p> }
        <p>{{ w.email }}&ngsp;<a class="blue" [href]="'mailto:' + site.config.email">{{ site.config.email }}</a></p>
        <span><a class="btn btn-blue" routerLink="/contact" [queryParams]="{ topic: w.topic }" data-testid="access-write">{{ w.write }}</a></span>
      </section>
      <section>
        <h2>{{ w.complain }}</h2>
        <p>{{ w.complainHow }}&ngsp;<a class="blue" [href]="w.complainUrl" target="_blank" rel="noopener">{{ w.complainAt }}</a>.</p>
      </section>
    </div>
  `,
})
export class AccessibilityPage {
  readonly w = ACCESS_PAGE;
  readonly site = inject(Site);

  constructor() {
    pageMeta()({ title: ACCESS_PAGE.title, description: ACCESS_PAGE.description, path: '/accessibility' });
  }
}
