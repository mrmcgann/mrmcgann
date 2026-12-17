import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
import { LEGAL_PAGES, type LegalPage } from '@/lib/pageWords';
import type { LegalDocName } from '@/content/marketplace';
import { Api } from '../core/api';
import { pageMeta } from '../core/meta';

type Doc = Exclude<LegalDocName, 'help'>;
/** A document as the API serves it (GET /api/legal/{doc}): numbered sections of paragraphs, or the privacy policy's headed paragraphs. */
interface Served { doc: Doc; version: string | null; html: boolean; sections: unknown[] }
type Section = { id: string; title: string; paras: string[] };

/**
 * The legal documents (the first website's /terms, /seller-agreement, /website-terms and /privacy): the copy is the
 * API's (filled with the live fees and the business's details, the website's way; the apps read the same), the page's
 * own words are both websites' (LEGAL_PAGES). The same for everyone, so rendered on the server and kept at the edge.
 */
@Component({
  selector: 'tb-legal-page',
  imports: [RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = page();
    @if (p.path === '/terms') {
      <div class="wrap">
        <div class="center hero" style="padding-bottom:0">
          <span class="eyebrow" style="color:var(--grape)">{{ p.eyebrow }}</span>
          <h1 class="d2" data-testid="legal-title">{{ p.heading }}</h1>
          <p class="lede">{{ p.lede(version()) }}</p>
        </div>
        @if (p.notice) { <div class="notice" style="margin:32px auto 0;max-width:880px">{{ p.notice(version()) }}</div> }
        <div class="acctgrid" style="padding-top:48px">
          <nav class="side-nav legal-nav" aria-label="Sections">
            @for (s of sections(); track s.id) { <a [routerLink]="p.path" [fragment]="s.id">{{ s.title }}</a> }
          </nav>
          <div style="display:flex;flex-direction:column;gap:48px;max-width:760px;min-width:0" (click)="follow($event)">
            @for (s of sections(); track s.id; let first = $first) {
              <section [id]="s.id" class="legal-sec" [class.legal-first]="first">
                <h2>{{ s.title }}</h2>
                @if (first) {
                  <ul>@for (x of s.paras; track $index) { <li [innerHTML]="x"></li> }</ul>
                } @else {
                  @for (x of s.paras; track $index) { <p [innerHTML]="x"></p> }
                }
              </section>
            }
            <ng-container *ngTemplateOutlet="links" />
          </div>
        </div>
      </div>
    } @else if (p.path === '/privacy') {
      <div class="wrap">
        <div class="center hero" style="padding-bottom:0">
          <h1 class="d2" data-testid="legal-title">{{ p.heading }}</h1>
          <p class="lede">{{ p.lede(version()) }}</p>
        </div>
        @if (p.notice) { <div class="notice" style="margin:32px auto 0;max-width:880px">{{ p.notice(version()) }}</div> }
        <div style="max-width:760px;margin:48px auto 0;display:flex;flex-direction:column;gap:36px" (click)="follow($event)">
          @for (s of sections(); track s.id) {
            <div class="legal-sec">
              <h2>{{ s.title }}</h2>
              @for (x of s.paras; track $index) { <p>{{ x }}</p> }
            </div>
          }
          <ng-container *ngTemplateOutlet="links" />
        </div>
      </div>
    } @else {
      <div class="wrap" style="max-width:820px;padding-block:clamp(40px,6vw,72px);display:flex;flex-direction:column;gap:28px" (click)="follow($event)">
        @if (p.eyebrow) { <span class="eyebrow" style="color:var(--grape)">{{ p.eyebrow }}</span> }
        <h1 class="d2" data-testid="legal-title">{{ p.heading }}</h1>
        <p class="lede" style="margin:0">{{ p.lede(version()) }}</p>
        @if (p.notice) { <div class="notice">{{ p.notice(version()) }}</div> }
        @for (s of sections(); track s.id) {
          <section [id]="s.id" class="legal-sec">
            <h2>{{ s.title }}</h2>
            @for (x of s.paras; track $index) { <p [innerHTML]="x"></p> }
          </section>
        }
        <ng-container *ngTemplateOutlet="links" />
      </div>
    }
    @if (failed()) { <div class="wrap"><div class="notice bad" style="margin:24px auto;max-width:880px" role="alert">This page didn't load. Refresh to try again.</div></div> }

    <ng-template #links>
      <div class="pill-row">
        @for (l of p.links; track l[1]; let i = $index) { <a class="btn" [class.btn-blue]="i === 0" [class.btn-soft]="i > 0" [routerLink]="l[1]">{{ l[0] }}</a> }
      </div>
    </ng-template>
  `,
  styles: `
    .legal-nav{position:sticky;top:80px;align-self:start}
    .legal-nav a{height:auto;min-height:40px;padding:8px 16px;font-size:14px}
    .legal-sec{display:flex;flex-direction:column;gap:14px;scroll-margin-top:96px}
    .legal-sec h2{font-size:26px;font-weight:800;letter-spacing:-0.025em}
    .legal-sec p{font-size:17px;line-height:1.65;color:var(--ink2)}
    .legal-first{padding:32px;border-radius:32px;background:var(--panel)}
    .legal-first h2{font-size:32px}
    .legal-first ul{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:10px;font-size:17px}
  `,
})
export class LegalDocPage {
  private readonly router = inject(Router);
  private readonly api = inject(Api);
  private readonly setMeta = pageMeta();
  private readonly doc = toSignal(inject(ActivatedRoute).data.pipe(map((d) => d['doc'] as Doc)), { requireSync: true });
  readonly page = computed<LegalPage>(() => LEGAL_PAGES[this.doc()]);

  private readonly served = toSignal(inject(ActivatedRoute).data.pipe(
    map((d) => d['doc'] as Doc),
    switchMap((doc) => {
      const p = LEGAL_PAGES[doc];
      this.setMeta({ title: p.title, description: p.description, path: p.path });
      return this.api.get<Served>(`/api/legal/${doc}`).pipe(catchError(() => of(null)));
    }),
  ), { initialValue: undefined });

  readonly failed = computed(() => this.served() === null);
  readonly version = computed(() => this.served()?.version ?? null);
  /** the sections, as [id, title, paragraphs] or (the privacy policy) [title, text] */
  readonly sections = computed<Section[]>(() => (this.served()?.sections || []).map((s) => {
    const r = s as unknown[];
    return Array.isArray(r[2]) ? { id: String(r[0]), title: String(r[1]), paras: (r[2] as unknown[]).map(String) } : { id: String(r[0]), title: String(r[0]), paras: [String(r[1])] };
  }));

  /** A link in the copy to one of our own pages opens here, without loading the site again. */
  follow(e: MouseEvent): void {
    const a = (e.target as HTMLElement | null)?.closest?.('a');
    const href = a?.getAttribute('href');
    if (e.defaultPrevented || !a || !href || !href.startsWith('/') || href.startsWith('//') || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    void this.router.navigateByUrl(href);
  }
}
