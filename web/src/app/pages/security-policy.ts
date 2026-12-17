import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { SECURITY_PAGE } from '@/lib/pageWords';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

/**
 * Reporting a security problem (the first website's /security-policy): how to tell us, what we ask, what we'll do, and
 * what isn't a security problem. The email is the site's security address (SECURITY_EMAIL), else the help address.
 */
@Component({
  selector: 'tb-security-policy-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="max-width:820px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px">
      <h1 class="d2">{{ w.heading }}</h1>
      <p class="lede" style="margin:0">{{ w.lede }}</p>
      @for (s of sections; track s[0]) {
        <section style="display:flex;flex-direction:column;gap:10px">
          <h2 style="font-size:26px;font-weight:800;letter-spacing:-0.02em">{{ s[0] }}</h2>
          @for (p of s[1]; track $index) { <p style="font-size:17px;line-height:1.65;color:var(--ink2)" [innerHTML]="p"></p> }
        </section>
      }
    </div>
  `,
})
export class SecurityPolicyPage {
  readonly w = SECURITY_PAGE;
  readonly sections = SECURITY_PAGE.sections(inject(Site).config.securityEmail);

  constructor() {
    pageMeta()({ title: SECURITY_PAGE.title, description: SECURITY_PAGE.description, path: '/security-policy' });
  }
}
