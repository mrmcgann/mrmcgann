import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DEVELOPER_PAGE, PARTNER_ENDPOINTS, PARTNER_ERRORS, PARTNER_STATUS, partnerExamples, partnerFields } from '@/lib/partnerApi';
import { pageMeta } from '../core/meta';
import { Site } from '../core/site';

/**
 * The partner API's reference (/developers; migration 81, register section 35), for dealer software providers, as
 * the reference site publishes its developer documentation: how a business connects their software, getting a token (OAuth 2.0's
 * client credentials), the calls, a listing's fields (the stock file's own columns), where a listing is up to, leads and
 * questions, the errors and the rules. Every word and list is src/lib/partnerApi.ts', the API's own.
 */
@Component({
  selector: 'tb-developers-page',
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
    .dv-rules{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:8px;font-size:17px;line-height:1.6;color:var(--ink2);max-width:72ch}
  `,
  template: `
    <div class="wrap dv">
      <div class="dv-part">
        <h1 class="d2">{{ w.title }}</h1>
        <p class="lede">{{ w.lede }}</p>
        <p class="hint" style="font-size:15px" data-testid="dv-other-api">{{ w.otherApi }} <a class="blue" routerLink="/developers/api" style="font-weight:700">{{ w.otherApiLink }} ›</a></p>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-connect" data-testid="dv-connect">
        <h2 id="dv-connect">{{ w.connectTitle }}</h2>
        @for (p of w.connect; track $index) { <p>{{ p }}</p> }
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-token" data-testid="dv-token">
        <h2 id="dv-token">{{ w.tokenTitle }}</h2>
        @for (p of w.token; track $index) { <p>{{ p }}</p> }
        <div class="dv-ex"><b>{{ examples[0][0] }}</b><pre class="dv-pre" data-testid="dv-example-token">{{ examples[0][1] }}</pre><pre class="dv-pre">{{ w.tokenAnswer }}</pre></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-calls" data-testid="dv-calls">
        <h2 id="dv-calls">{{ w.callsTitle }}</h2>
        @for (p of w.calls; track $index) { <p>{{ p }}</p> }
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-endpoints" data-testid="dv-endpoints">
        <h2 id="dv-endpoints">{{ w.endpointsTitle }}</h2>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.method }}</th><th scope="col">{{ w.path }}</th><th scope="col">{{ w.scope }}</th><th scope="col">{{ w.what }}</th></tr></thead>
            <tbody>
              @for (e of endpoints; track e[0] + e[1]) {
                <tr><td><b>{{ e[0] }}</b></td><td><code>{{ e[1] }}</code></td><td>{{ scopeName(e[2]) }}</td><td>{{ e[3] }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-stock" data-testid="dv-stock">
        <h2 id="dv-stock">{{ w.stockTitle }}</h2>
        @for (p of w.stock; track $index) { <p>{{ p }}</p> }
        <div class="dv-ex"><b>{{ examples[1][0] }}</b><pre class="dv-pre" data-testid="dv-example-put">{{ examples[1][1] }}</pre></div>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.field }}</th><th scope="col">{{ w.fieldWhat }}</th><th scope="col">{{ w.example }}</th><th scope="col">{{ w.needed }}</th></tr></thead>
            <tbody>
              @for (f of fields; track f.key) {
                <tr [attr.data-testid]="'dv-field-' + f.key"><td><code>{{ f.key }}</code></td><td>{{ f.what }}</td><td>{{ f.example }}</td><td>{{ f.need ? w.yes : '' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <div class="dv-ex"><b>{{ examples[2][0] }}</b><pre class="dv-pre">{{ examples[2][1] }}</pre></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-status" data-testid="dv-status">
        <h2 id="dv-status">{{ w.statusTitle }}</h2>
        <div class="dv-wide">
          <table>
            <tbody>
              @for (s of statuses; track s[0]) { <tr><td><code>{{ s[0] }}</code></td><td>{{ s[1] }}</td></tr> }
            </tbody>
          </table>
        </div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-top-picks" data-testid="dv-top-picks">
        <h2 id="dv-top-picks">{{ w.topPicksTitle }}</h2>
        @for (p of w.topPicks; track $index) { <p>{{ p }}</p> }
        <div class="dv-ex"><b>{{ examples[3][0] }}</b><pre class="dv-pre" data-testid="dv-example-picks">{{ examples[3][1] }}</pre></div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-leads" data-testid="dv-leads">
        <h2 id="dv-leads">{{ w.leadsTitle }}</h2>
        @for (p of w.leads; track $index) { <p>{{ p }}</p> }
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-questions">
        <h2 id="dv-questions">{{ w.questionsTitle }}</h2>
        @for (p of w.questions; track $index) { <p>{{ p }}</p> }
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-errors" data-testid="dv-errors">
        <h2 id="dv-errors">{{ w.errorsTitle }}</h2>
        <p>{{ w.errors }}</p>
        <div class="dv-wide">
          <table>
            <thead><tr><th scope="col">{{ w.code }}</th><th scope="col">{{ w.status }}</th><th scope="col">{{ w.what }}</th></tr></thead>
            <tbody>
              @for (e of errors; track e[0]) { <tr><td><code>{{ e[0] }}</code></td><td>{{ e[1] }}</td><td>{{ e[2] }}</td></tr> }
            </tbody>
          </table>
        </div>
      </div>

      <div class="dv-part" role="region" aria-labelledby="dv-rules" data-testid="dv-rules">
        <h2 id="dv-rules">{{ w.rulesTitle }}</h2>
        <ul class="dv-rules">@for (r of w.rules; track $index) { <li>{{ r }}</li> }</ul>
      </div>
    </div>
  `,
})
export class DevelopersPage {
  readonly w = DEVELOPER_PAGE;
  readonly endpoints = PARTNER_ENDPOINTS;
  readonly fields = partnerFields();
  readonly statuses = PARTNER_STATUS;
  readonly errors = PARTNER_ERRORS;
  readonly examples = partnerExamples(inject(Site).config.publicOrigin);

  constructor() {
    pageMeta()({ title: DEVELOPER_PAGE.title, description: DEVELOPER_PAGE.description, path: '/developers' });
  }

  scopeName(scope: string): string {
    return scope === '' ? this.w.anyToken : scope === 'public' ? this.w.noToken : scope;
  }
}
