import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API_ACCESS, API_DOCS, API_ENDPOINTS, API_ERRORS, API_FIELDS, apiExamples, type ApiAccess } from '@/lib/publicApi';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

/**
 * The Tyrebiter API's reference (/developers/api; migration 140, register section 89), as the reference site publishes its
 * developer documentation: who it's for (businesses' own listings, never buyer tools), registering an application,
 * members allowing it (OAuth 2.0 with PKCE), tokens, calling it, its methods, a listing's fields, an example, the errors
 * and the rules. Every word and list is src/lib/publicApi.ts', the API's own.
 */
@Component({
  selector: 'tb-developers-api-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .dv{max-width:980px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:36px}
    .dv-part{display:flex;flex-direction:column;gap:12px;min-width:0}
    .dv-part h2{font-size:26px;font-weight:800;letter-spacing:-0.02em;margin:0}
    .dv-part p{overflow-wrap:anywhere;font-size:17px;line-height:1.65;color:var(--ink2);margin:0;max-width:72ch}
    .dv-ex{display:flex;flex-direction:column;gap:6px;min-width:0}
    .dv-ex b{font-size:14px}
    .dv-pre{margin:0;padding:14px 16px;border-radius:14px;background:var(--panel);overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.55;white-space:pre}
    .dv-wide{overflow-x:auto;min-width:0;border:1px solid var(--line);border-radius:14px}
    .dv-wide table{border-collapse:collapse;width:100%;font-size:15px;min-width:560px}
    .dv-wide th,.dv-wide td{text-align:left;vertical-align:top;padding:10px 14px;border-bottom:1px solid var(--line)}
    .dv-wide tr:last-child td{border-bottom:0}
    .dv-wide th{font-size:13px;font-weight:800;background:var(--panel)}
    .dv-wide code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere}
    .dv-wide td:first-child code{white-space:nowrap;overflow-wrap:normal}
    .dv-ends{display:flex;flex-direction:column;gap:6px;font-size:15px}
    .dv-ends code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere}
    .dv-links{display:flex;flex-wrap:wrap;gap:12px 22px;font-weight:700}
  `,
  template: `
    <div class="wrap dv">
      <div class="dv-part">
        <h1 class="d2">{{ w.title }}</h1>
        <p class="lede">{{ w.lede }}</p>
        @for (p of w.forWhom; track $index) { <p>{{ p }}</p> }
        <p class="hint" data-testid="dva-dealer">{{ w.dealerSoftware }} <a class="blue" routerLink="/developers" style="font-weight:700">{{ w.dealerSoftwareLink }} ›</a></p>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-register" data-testid="dva-register">
        <h2 id="dva-register">{{ w.registerTitle }}</h2>
        @for (p of w.register; track $index) { <p>{{ p }}</p> }
        <div class="dv-links"><a class="blue" routerLink="/account/api">{{ w.registerLink }} ›</a><a class="blue" routerLink="/api-terms">{{ w.termsLink }} ›</a></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-allow" data-testid="dva-allow">
        <h2 id="dva-allow">{{ w.allowTitle }}</h2>
        @for (p of w.allow; track $index) { <p>{{ p }}</p> }
        <div class="dv-ends">
          <span>{{ w.authoriseEndpoint }}: <code data-testid="dva-authorise">{{ origin }}/oauth/authorise</code></span>
          <span>{{ w.tokenEndpoint }}: <code>{{ origin }}/api/oauth/token</code></span>
          <span>{{ w.revokeEndpoint }}: <code>{{ origin }}/api/oauth/revoke</code></span>
        </div>
        <h3 style="font-size:18px;font-weight:800;margin:8px 0 0">{{ w.authoriseTitle }}</h3>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.parameter }}</th><th scope="col">{{ w.value }}</th></tr></thead>
            <tbody>@for (p of w.authoriseParams; track p[0]) { <tr><td><code>{{ p[0] }}</code></td><td>{{ p[1] }}</td></tr> }</tbody>
          </table>
        </div>
        <div class="dv-ex"><b>{{ examples[0].title }}</b><pre class="dv-pre" data-testid="dva-example-ask">{{ examples[0].code }}</pre></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-token" data-testid="dva-token">
        <h2 id="dva-token">{{ w.tokenTitle }}</h2>
        <p>{{ w.token }}</p>
        <div class="dv-ex"><b>{{ examples[1].title }}</b><pre class="dv-pre" data-testid="dva-example-token">{{ examples[1].code }}</pre></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-calling" data-testid="dva-calling">
        <h2 id="dva-calling">{{ w.callingTitle }}</h2>
        @for (p of w.calling; track $index) { <p>{{ p }}</p> }
        <ul style="margin:0;padding-left:22px;display:flex;flex-direction:column;gap:6px;font-size:16px;color:var(--ink2);max-width:72ch">
          @for (a of accesses; track a) { <li><b>{{ access[a].name }}</b>: {{ access[a].what }}</li> }
        </ul>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-methods" data-testid="dva-methods">
        <h2 id="dva-methods">{{ w.methodsTitle }}</h2>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.method }}</th><th scope="col">{{ w.path }}</th><th scope="col">{{ w.needs }}</th><th scope="col">{{ w.what }}</th></tr></thead>
            <tbody>
              @for (e of endpoints; track e[0] + e[1]) {
                <tr><td><b>{{ e[0] }}</b></td><td><code>{{ e[1] }}</code></td><td>{{ needs(e[2]) }}</td><td>{{ e[3] }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-fields" data-testid="dva-fields">
        <h2 id="dva-fields">{{ w.fieldsTitle }}</h2>
        <p>{{ w.fieldsLede }}</p>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.field }}</th><th scope="col">{{ w.type }}</th><th scope="col">{{ w.what }}</th></tr></thead>
            <tbody>
              @for (f of fields; track f[0]) { <tr [attr.data-testid]="'dva-field-' + f[0]"><td><code>{{ f[0] }}</code></td><td>{{ f[1] }}</td><td>{{ f[2] }}</td></tr> }
            </tbody>
          </table>
        </div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-example" data-testid="dva-example">
        <h2 id="dva-example">{{ w.exampleTitle }}</h2>
        <div class="dv-ex"><b>{{ examples[2].title }}</b><pre class="dv-pre" data-testid="dva-example-list">{{ examples[2].code }}</pre></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-errors" data-testid="dva-errors">
        <h2 id="dva-errors">{{ w.errorsTitle }}</h2>
        <p>{{ w.errorsLede }}</p>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.code }}</th><th scope="col">{{ w.status }}</th><th scope="col">{{ w.what }}</th></tr></thead>
            <tbody>@for (e of errors; track e[0]) { <tr><td><code>{{ e[0] }}</code></td><td>{{ e[1] }}</td><td>{{ e[2] }}</td></tr> }</tbody>
          </table>
        </div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dva-rules" data-testid="dva-rules">
        <h2 id="dva-rules">{{ w.rulesTitle }}</h2>
        <p>{{ w.rules }}</p>
        <div class="dv-links"><a class="blue" routerLink="/api-terms">{{ w.termsLink }} ›</a><a class="blue" routerLink="/account/api">{{ w.registerLink }} ›</a></div>
      </div>
    </div>
  `,
})
export class DevelopersApiPage {
  readonly w = API_DOCS;
  readonly access = API_ACCESS;
  readonly accesses: ApiAccess[] = ['read', 'write'];
  readonly endpoints = API_ENDPOINTS;
  readonly fields = API_FIELDS;
  readonly errors = API_ERRORS;
  readonly origin = inject(Site).config.publicOrigin;
  readonly examples = apiExamples(this.origin);

  constructor() {
    pageMeta()({ title: API_DOCS.title, description: API_DOCS.description, path: '/developers/api' });
  }

  needs(access: 'none' | ApiAccess): string { return access === 'none' ? this.w.noToken : API_ACCESS[access].name; }
}
