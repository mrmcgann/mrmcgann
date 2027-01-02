import { ChangeDetectionStrategy, Component, DestroyRef, PLATFORM_ID, afterNextRender, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DEALER_STOCK_ACKS, STOCK_COLUMNS, STOCK_LIMITS, STOCK_SOURCES, STOCK_UPLOAD_PAGE, stockTemplate } from '@/lib/stockFile';
import { STATE_NAMES } from '@/lib/vehicles';
import { dealerName } from '@/lib/dealers';
import { dateLong, dateTime } from '@/lib/format';
import { TEAM_SHELL } from '@/lib/teamWords';
import { Api } from '../../core/api';
import { errorText } from '../../core/errors';

interface StockSettings {
  suburb: string | null; state: string | null; postcode: string | null; gst: boolean | null; remove_missing: boolean; feed_url: string | null;
  key_hint: string | null; key_made_at: string | null; acks: string[] | null; acks_version: string | null; acks_at: string | null;
  pulled_at: string | null; pull_problem: string | null; last_import: number | null;
}
/** A row with a problem (left out), or with a note (only part of it changed: a Buy Now only listing that has sold some). */
export interface StockProblem { n?: number | null; ref?: string | null; title?: string | null; why: string; lot?: number | null; note?: boolean }
interface ImportBrief {
  id: number; source: string; file: string | null; status: string; created_at: string; finished_at: string | null;
  checked: Record<string, number>; result: Record<string, number>; problems: number;
}
export interface StockHome {
  store: number; name: string; slug: string; live: boolean; package: boolean; tier: string | null; limit: number | null; used: number;
  cant: string | null; cantWords?: string; settings: StockSettings; imports: ImportBrief[]; version: string;
  /** the member's role on the business and what it allows (migration 80): the settings, the feed and its key need "settings" */
  access?: { role: string; rights: string[] };
}
interface Line { n?: number; ref?: string; title?: string; lot?: number; what?: string[]; sold?: boolean; why?: string }
export interface StockCheck {
  checked: Record<string, number | boolean>; problems: StockProblem[]; remove: boolean;
  lists: { add: Line[]; full: Line[]; change: Line[]; down: Line[] };
}
export interface StockImportView {
  id: number; source: string; file: string | null; status: string; created_at: string; finished_at: string | null;
  checked: Record<string, number>; result: Record<string, number>; problems: StockProblem[]; total: number; next: number;
  photos: { waiting: number; done: number; listings: number; failed: { lot: number; title: string; ref: string; url: string; why: string }[] };
}

const SHOWN = 30;

/**
 * Stock upload (/dealer/upload; migration 77, the reference site's dealer tool): a business with a dealer package loads its stock
 * from a spreadsheet, or has its dealer software send the same file (or keep it at an address read each hour). First its
 * stock settings: where its stock is, GST, and the declarations each listing a file makes carries. Then a file: read
 * here as text, checked by the API (nothing changes), then brought in, its progress followed until its photos are in.
 * The feed's address and key, and the latest files, below.
 */
@Component({
  selector: 'tb-dealer-upload',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  styles: `
    .su-package{margin:0;font-size:15px;font-weight:600;color:var(--ink2)}
    .su-card{display:flex;flex-direction:column;gap:14px;min-width:0}
    .su-card h3{font-size:18px;font-weight:800;letter-spacing:-0.01em;margin:0}
    .su-card h4{font-size:15px;font-weight:800;margin:0}
    .su-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
    .su-summary{margin:0;font-size:15px}
    .su-form{display:flex;flex-direction:column;gap:16px;min-width:0}
    .su-fieldset{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:10px;min-width:0}
    .su-fieldset legend{font-size:15px;font-weight:800;padding:0;margin-bottom:4px}
    .su-place{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr);gap:10px}
    .su-choices{display:flex;gap:10px;flex-wrap:wrap}
    .su-choice{display:flex;align-items:center;gap:8px;padding:10px 18px;border:1px solid var(--line);border-radius:14px;font-size:15px;font-weight:600;cursor:pointer}
    .su-choice:has(input:checked){border-color:var(--ink);background:var(--panel)}
    .su-choice input,.su-ack input{width:20px;height:20px;flex:none;margin:0}
    .su-ack{display:flex;gap:12px;align-items:flex-start;font-size:15px;line-height:1.45;max-width:72ch}
    .su-ack input{margin-top:2px}
    .su-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .su-small{height:40px;font-size:14px;padding:0 16px}
    .su-drop{position:relative;display:flex;align-items:center;justify-content:center;min-height:96px;padding:20px;border:2px dashed var(--line);border-radius:18px;background:var(--panel);text-align:center;cursor:pointer}
    .su-drop:hover,.su-drop:focus-within{border-color:var(--ink2)}
    .su-drop input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
    .su-drop-t{font-weight:700;font-size:15px;overflow-wrap:anywhere}
    .su-columns summary,.su-block summary{cursor:pointer;font-weight:700;font-size:15px}
    .su-block summary h4{display:inline}
    .su-table{min-width:520px}
    .su-table td{vertical-align:top;font-size:14px}
    .su-need{font-size:12px;font-weight:700;color:var(--muted)}
    .su-counts{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:8px}
    .su-count{display:flex;flex-direction:column;gap:2px;padding:12px;border-radius:14px;background:var(--panel)}
    .su-count b{font-size:24px;font-weight:800;font-variant-numeric:tabular-nums}
    .su-count span{font-size:13px;font-weight:600;color:var(--muted)}
    .su-count.bad b{color:#B42323}
    .su-block{display:flex;flex-direction:column;gap:8px;min-width:0}
    .su-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
    .su-list li{display:flex;flex-wrap:wrap;gap:2px 10px;padding:9px 0;border-bottom:1px solid var(--line);font-size:14px;min-width:0}
    .su-list li:last-child{border-bottom:0}
    .su-where{color:var(--muted);font-weight:600}
    .su-why{flex:1 1 100%;color:var(--ink2)}
    .su-url{font-size:13px;color:var(--muted);overflow-wrap:anywhere}
    .su-bar{height:10px;border-radius:5px;background:var(--panel);overflow:hidden}
    .su-bar span{display:block;height:100%;background:var(--ink);border-radius:5px;transition:width .3s}
    .su-code{display:block;padding:10px 14px;border-radius:12px;background:var(--panel);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere;min-width:0}
    .su-key{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
    .su-key .su-code{flex:1 1 260px}
    .su-history{min-width:640px}
    .su-history td:first-child{white-space:nowrap}
    .su-history td.n,.su-history th.n{text-align:right;font-variant-numeric:tabular-nums}
    @media (max-width:600px){.su-place{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.su-place .field:first-child{grid-column:1/-1}}
    @media (prefers-reduced-motion:reduce){.su-bar span{transition:none}}
  `,
  template: `
    <div style="display:flex;flex-direction:column;gap:8px">
      <h2>{{ w.title }}</h2>
      <p class="muted" style="margin:0;max-width:72ch">{{ w.lede }}</p>
    </div>
    @if (loadFailed()) {
      <div class="empty" data-testid="su-failed"><span class="muted">{{ w.failedWords }}</span><button type="button" class="btn btn-dark" (click)="load()">{{ w.again }}</button></div>
    } @else if (!home()) {
      <p class="muted">{{ w.loading }}</p>
    } @else if (!home()!.live) {
      <div class="empty" data-testid="su-not-live"><span>{{ w.notLive }}</span>@if (owner()) {<a class="btn btn-dark" routerLink="/account/store">{{ w.storeLink }}</a>}</div>
    } @else {
      @let h = home()!;
      @if (h.package) {
        <p class="su-package" data-testid="su-package">{{ w.package(tierName(), h.used, h.limit ?? 0) }}</p>
      } @else {
        <p class="su-package" data-testid="su-no-package">{{ w.noPackage }}@if (owner()) {&nbsp;<a routerLink="/account/store">{{ w.noPackageLink }}</a>}</p>
      }

      <!-- the stock settings -->
      <section class="admin-card su-card" data-testid="su-settings">
        <div class="su-head">
          <h3>{{ w.settingsTitle }}</h3>
          @if (!editing() && manage()) { <button type="button" class="btn btn-soft su-small" (click)="editing.set(true)" data-testid="su-settings-change">{{ w.change }}</button> }
        </div>
        @if (!editing()) {
          <p class="su-summary">{{ summary() }}</p>
          @if (!manage()) { <p class="hint" style="margin:0" data-testid="su-settings-team">{{ team.settingsOnly }}</p> }
          @if (h.settings.acks_at) { <p class="hint" style="margin:0">{{ w.acksTitle }}: {{ w.acksDone(longDay(h.settings.acks_at)) }}</p> }
        } @else {
          <p class="muted" style="margin:0">{{ w.settingsLede }}</p>
          <form class="su-form" (submit)="saveSettings($event)" novalidate>
            <fieldset class="su-fieldset">
              <legend>{{ w.place }}</legend>
              <p class="hint" style="margin:0">{{ w.placeHint }}</p>
              <div class="su-place">
                <label class="field"><span>{{ w.suburb }}</span><input class="input" autocomplete="address-level2" [value]="suburb()" (input)="suburb.set($any($event.target).value)" data-testid="su-suburb" /></label>
                <label class="field"><span>{{ w.state }}</span>
                  <select class="input" [value]="state()" (change)="state.set($any($event.target).value)" data-testid="su-state">
                    <option value="">–</option>
                    @for (s of states; track s[0]) { <option [value]="s[0]" [selected]="s[0] === state()">{{ s[1] }}</option> }
                  </select>
                </label>
                <label class="field"><span>{{ w.postcode }}</span><input class="input" inputmode="numeric" maxlength="4" autocomplete="postal-code" [value]="postcode()" (input)="postcode.set($any($event.target).value)" data-testid="su-postcode" /></label>
              </div>
            </fieldset>
            <fieldset class="su-fieldset">
              <legend>{{ w.gst }}</legend>
              <p class="hint" style="margin:0">{{ w.gstHint }}</p>
              <div class="su-choices">
                <label class="su-choice"><input type="radio" name="su-gst" [checked]="gst() === true" (change)="gst.set(true)" data-testid="su-gst-yes" /><span>{{ w.yes }}</span></label>
                <label class="su-choice"><input type="radio" name="su-gst" [checked]="gst() === false" (change)="gst.set(false)" data-testid="su-gst-no" /><span>{{ w.no }}</span></label>
              </div>
            </fieldset>
            <fieldset class="su-fieldset">
              <legend>{{ w.acksTitle }}</legend>
              <p class="hint" style="margin:0">{{ w.acksLede }}</p>
              @for (a of acksList; track a[0]) {
                <label class="su-ack"><input type="checkbox" [checked]="acks().includes(a[0])" (change)="tick(a[0], $any($event.target).checked)" [attr.data-testid]="'su-ack-' + a[0]" /><span>{{ a[1] }}</span></label>
              }
            </fieldset>
            <div class="su-actions">
              <button class="btn btn-dark" [disabled]="saving()" data-testid="su-settings-save">{{ saving() ? w.saving : w.save }}</button>
              @if (settingsError(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
            </div>
          </form>
        }
        @if (savedNote()) { <p class="notice ok" role="status" style="margin:0">{{ w.saved }}</p> }
      </section>

      <!-- a file -->
      <section class="admin-card su-card" data-testid="su-file">
        <h3>{{ w.fileTitle }}</h3>
        <p class="muted" style="margin:0;max-width:72ch">{{ w.fileLede }}</p>
        <div class="su-actions">
          <button type="button" class="btn btn-soft su-small" (click)="downloadTemplate()" data-testid="su-template">{{ w.template }}</button>
        </div>
        <details class="su-columns">
          <summary>{{ w.columnsTitle }}</summary>
          <div class="dl-table-wrap">
            <table class="table su-table">
              <thead><tr><th>{{ w.columnHead[0] }}</th><th>{{ w.columnHead[1] }}</th></tr></thead>
              <tbody>
                @for (c of columns; track c.key) {
                  <tr><td><b>{{ c.head }}</b>@if (c.need) {<br /><span class="su-need">{{ w.needed }}</span>}</td><td>{{ c.what }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </details>
        <form class="su-form" (submit)="checkFile($event)" novalidate>
          <label class="su-drop">
            <span class="su-drop-t">{{ fileName() || w.choose }}</span>
            <input type="file" accept=".csv,text/csv,text/plain,.txt" (change)="pick($event)" data-testid="su-input" />
          </label>
          <label class="su-ack"><input type="checkbox" [checked]="removeMissing()" (change)="removeMissing.set($any($event.target).checked)" data-testid="su-remove" /><span>{{ w.removeMissing }}<br /><span class="hint">{{ w.removeHint }}</span></span></label>
          <div class="su-actions">
            <button class="btn btn-dark" [disabled]="busy() || !text()" data-testid="su-check">{{ busy() && !check() ? w.checking : w.check }}</button>
            @if (fileError(); as e) { <span class="errmsg" role="alert" data-testid="su-file-error">{{ e }}</span> }
          </div>
        </form>
      </section>

      <!-- what it will do -->
      @if (check(); as c) {
        <section class="admin-card su-card" data-testid="su-check-result">
          <h3>{{ w.checkTitle }}</h3>
          <p class="muted" style="margin:0">{{ w.checkLede }}</p>
          <div class="su-counts">
            @for (k of countKeys; track k) {
              @if (k === 'add' || k === 'change' || k === 'problems' || num(c.checked[k]) > 0) {
                <div class="su-count" [class.bad]="k === 'problems' && num(c.checked[k]) > 0" [attr.data-testid]="'su-count-' + k"><b>{{ num(c.checked[k]) }}</b><span>{{ w.counts[k] }}</span></div>
              }
            }
          </div>
          @if (!c.checked['photos'] && num(c.checked['add']) > 0) { <p class="notice" style="margin:0">{{ w.noPhotos }}</p> }
          @if (nothing()) { <p class="notice" style="margin:0" data-testid="su-nothing">{{ w.nothing }}</p> }
          @let bad = rowsLeftOut(c.problems);
          @if (bad.length) {
            <div class="su-block" data-testid="su-problems">
              <h4>{{ w.problemsTitle }}</h4>
              <p class="hint" style="margin:0">{{ w.problemsLede }}</p>
              <ul class="su-list">
                @for (p of bad.slice(0, shownProblems()); track $index) {
                  <li><span class="su-where">{{ where(p) }}</span>@if (p.title) {<b>{{ p.title }}</b>}<span class="su-why">{{ p.why }}</span></li>
                }
              </ul>
              @if (bad.length > shownProblems()) { <button type="button" class="btn btn-soft su-small" (click)="shownProblems.set(bad.length)">{{ w.more(bad.length - shownProblems()) }}</button> }
            </div>
          }
          @let notes = rowNotes(c.problems);
          @if (notes.length) {
            <div class="su-block" data-testid="su-notes">
              <h4>{{ w.notesTitle }}</h4>
              <ul class="su-list">
                @for (p of notes.slice(0, 200); track $index) {
                  <li><span class="su-where">{{ where(p) }}</span>@if (p.title) {<b>{{ p.title }}</b>}<span class="su-why">{{ p.why }}</span></li>
                }
              </ul>
            </div>
          }
          @for (b of blocks(); track b.key) {
            <details class="su-block" [attr.data-testid]="'su-list-' + b.key">
              <summary><h4>{{ b.title }} ({{ b.lines.length }})</h4></summary>
              @if (b.key === 'full') { <p class="hint" style="margin:0">{{ w.fullLede }}</p> }
              <ul class="su-list">
                @for (l of b.lines.slice(0, 200); track $index) {
                  <li><span class="su-where">{{ where(l) }}</span><b>{{ l.title }}</b>@if (l.what?.length) {<span class="su-why">{{ l.what!.join(', ') }}</span>}@if (l.sold) {<span class="su-why">{{ w.sold }}</span>}@if (l.why === 'stock') {<span class="su-why">{{ w.outOfStock }}</span>}</li>
                }
              </ul>
            </details>
          }
          @if (h.cant) { <p class="notice" role="status" style="margin:0" data-testid="su-cant">{{ h.cantWords }}</p> }
          <div class="su-actions">
            <button type="button" class="btn btn-dark" [disabled]="busy() || !!h.cant || nothing()" (click)="bringIn()" data-testid="su-bring">{{ w.bringIn }}</button>
            <button type="button" class="btn btn-soft" (click)="reset()" data-testid="su-another">{{ w.another }}</button>
            @if (importError(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
          </div>
        </section>
      }

      <!-- bringing it in, or a file's record -->
      @if (view(); as v) {
        <section class="admin-card su-card" data-testid="su-view">
          <h3>{{ v.status === 'running' ? w.progressTitle : v.status === 'stopped' ? w.stoppedTitle : w.doneTitle }}</h3>
          <p class="hint" style="margin:0">{{ source(v.source) }}@if (v.file) {, {{ v.file }}}, {{ when(v.created_at) }}</p>
          @if (v.status === 'running') {
            <div class="su-bar" role="progressbar" [attr.aria-valuenow]="v.next" aria-valuemin="0" [attr.aria-valuemax]="v.total"><span [style.width.%]="v.total ? (100 * v.next / v.total) : 0"></span></div>
            <p class="muted" style="margin:0">{{ w.progress(v.next, v.total) }}</p>
          }
          <div class="su-counts">
            @for (k of resultKeys; track k) {
              @if (num(v.result[k]) > 0 || k === 'added' || k === 'changed') {
                <div class="su-count" [class.bad]="k === 'failed'" [attr.data-testid]="'su-result-' + k"><b>{{ num(v.result[k]) }}</b><span>{{ w.result[k] }}</span></div>
              }
            }
          </div>
          @if (v.photos.waiting > 0) { <p class="notice" role="status" style="margin:0" data-testid="su-photos-waiting">{{ w.photosWaiting(v.photos.waiting) }}</p> }
          @let vBad = rowsLeftOut(v.problems);
          @if (vBad.length) {
            <div class="su-block">
              <h4>{{ w.problemsTitle }} ({{ vBad.length }})</h4>
              <ul class="su-list">
                @for (p of vBad.slice(0, 200); track $index) {
                  <li><span class="su-where">{{ where(p) }}</span>@if (p.title) {<b>{{ p.title }}</b>}<span class="su-why">{{ p.why }}</span></li>
                }
              </ul>
            </div>
          }
          @let vNotes = rowNotes(v.problems);
          @if (vNotes.length) {
            <div class="su-block" data-testid="su-view-notes">
              <h4>{{ w.notesTitle }} ({{ vNotes.length }})</h4>
              <ul class="su-list">
                @for (p of vNotes.slice(0, 200); track $index) {
                  <li><span class="su-where">{{ where(p) }}</span>@if (p.title) {<b>{{ p.title }}</b>}<span class="su-why">{{ p.why }}</span></li>
                }
              </ul>
            </div>
          }
          @if (v.photos.failed.length) {
            <div class="su-block" data-testid="su-photos-failed">
              <h4>{{ w.photosFailed }} ({{ v.photos.failed.length }})</h4>
              <ul class="su-list">
                @for (f of v.photos.failed; track $index) {
                  <li><span class="su-where">{{ where({ ref: f.ref }) }}</span><b>{{ f.title }}</b><span class="su-why su-url">{{ f.url }}</span><span class="su-why">{{ f.why }}</span></li>
                }
              </ul>
            </div>
          }
          <div class="su-actions"><a class="btn btn-soft" routerLink="/dealer/stock">{{ w.seeStock }}</a></div>
        </section>
      }

      <!-- the feed -->
      <section class="admin-card su-card" data-testid="su-feed">
        <h3>{{ w.feedTitle }}</h3>
        <p class="muted" style="margin:0;max-width:72ch">{{ w.feedLede }}</p>
        @if (manage()) {
        <form class="su-form" (submit)="saveFeed($event)" novalidate>
          <label class="field"><span>{{ w.feedUrl }}</span>
            <input class="input" type="url" inputmode="url" placeholder="https://" [value]="feedUrl()" (input)="feedUrl.set($any($event.target).value)" data-testid="su-feed-url" />
            <span class="hint">{{ w.feedUrlHint }}</span>
          </label>
          <label class="su-ack"><input type="checkbox" [checked]="feedRemove()" (change)="feedRemove.set($any($event.target).checked)" data-testid="su-feed-remove" /><span>{{ w.feedRemove }}<br /><span class="hint">{{ w.feedRemoveHint }}</span></span></label>
          <div class="su-actions">
            <button class="btn btn-dark" [disabled]="saving()" data-testid="su-feed-save">{{ saving() ? w.saving : w.feedSave }}</button>
            @if (feedError(); as e) { <span class="errmsg" role="alert">{{ e }}</span> }
          </div>
          @if (h.settings.pulled_at) { <p class="hint" style="margin:0">{{ w.lastRead(when(h.settings.pulled_at)) }}</p> }
          @if (h.settings.pull_problem) { <p class="notice bad" style="margin:0" data-testid="su-pull-problem">{{ h.settings.pull_problem }}</p> }
        </form>
        } @else {
          @if (h.settings.feed_url) { <p class="hint" style="margin:0">{{ w.feedUrl }}: {{ h.settings.feed_url }}</p> }
          @if (h.settings.pull_problem) { <p class="notice bad" style="margin:0" data-testid="su-pull-problem">{{ h.settings.pull_problem }}</p> }
        }
        <div class="su-block">
          <h4>{{ w.sendTitle }}</h4>
          <p class="hint" style="margin:0">{{ w.sendLede }}</p>
          <code class="su-code" data-testid="su-feed-address">{{ feedAddress() }}</code>
          @if (newKey(); as k) {
            <p class="notice" role="status" style="margin:0">{{ w.keyOnce }}</p>
            <div class="su-key"><code class="su-code" data-testid="su-key">{{ k }}</code><button type="button" class="btn btn-soft su-small" (click)="copy(k)">{{ copied() ? w.copied : w.copy }}</button></div>
          } @else if (h.settings.key_hint) {
            <p class="hint" style="margin:0" data-testid="su-key-hint">{{ w.keyHint(h.settings.key_hint, when(h.settings.key_made_at)) }}</p>
          }
          @if (manage()) {
            <div class="su-actions">
              <button type="button" class="btn btn-soft su-small" [disabled]="busy()" (click)="makeKey()" data-testid="su-make-key">{{ h.settings.key_hint || newKey() ? w.newKey : w.key }}</button>
              @if (h.settings.key_hint || newKey()) { <button type="button" class="btn btn-soft su-small" [disabled]="busy()" (click)="removeKey()" data-testid="su-remove-key">{{ w.removeKey }}</button> }
            </div>
          }
        </div>
      </section>

      <!-- the latest files -->
      <section class="admin-card su-card" data-testid="su-history">
        <h3>{{ w.historyTitle }}</h3>
        @if (h.imports.length) {
          <div class="dl-table-wrap">
            <table class="table su-table su-history">
              <thead><tr>@for (c of w.historyHead; track c; let i = $index) { <th [class.n]="i > 1">{{ c }}</th> }<th><span class="sr-only">What you can do</span></th></tr></thead>
              <tbody>
                @for (i of h.imports; track i.id) {
                  <tr>
                    <td>{{ when(i.created_at) }}@if (i.status !== 'done') {<br /><span class="hint">{{ i.status === 'running' ? w.running : w.stopped }}</span>}</td>
                    <td>{{ source(i.source) }}@if (i.file) {<br /><span class="hint">{{ i.file }}</span>}</td>
                    <td class="n">{{ num(i.result['added']) }}</td>
                    <td class="n">{{ num(i.result['changed']) }}</td>
                    <td class="n">{{ num(i.result['down']) + num(i.result['sold']) }}</td>
                    <td class="n">{{ i.problems }}</td>
                    <td><button type="button" class="btn btn-soft su-small" (click)="open(i.id)" [attr.data-testid]="'su-open-' + i.id">{{ w.open }}</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="muted" style="margin:0">{{ w.none }}</p>
        }
      </section>
    }
  `,
})
export class DealerUploadPage {
  private readonly api = inject(Api);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly w = STOCK_UPLOAD_PAGE;
  readonly columns = STOCK_COLUMNS;
  readonly acksList = DEALER_STOCK_ACKS;
  readonly states = Object.entries(STATE_NAMES);
  readonly countKeys = ['add', 'change', 'down', 'sold', 'same', 'full', 'problems'];
  readonly resultKeys = ['added', 'changed', 'down', 'sold', 'full', 'failed'];

  readonly home = signal<StockHome | null>(null);
  readonly team = TEAM_SHELL;
  /** their role has the business's settings: the stock settings, the feed and its key (migration 80; no answer: the owner's) */
  readonly manage = computed(() => { const a = this.home()?.access; return !a || a.rights.includes('settings'); });
  /** the business's own account: its package is theirs to change */
  readonly owner = computed(() => { const a = this.home()?.access; return !a || a.role === 'owner'; });
  readonly loadFailed = signal(false);
  // the settings form
  readonly editing = signal(false);
  readonly suburb = signal('');
  readonly state = signal('');
  readonly postcode = signal('');
  readonly gst = signal<boolean | null>(null);
  readonly acks = signal<string[]>([]);
  readonly saving = signal(false);
  readonly settingsError = signal<string | null>(null);
  readonly savedNote = signal(false);
  // a file
  readonly text = signal<string | null>(null);
  readonly fileName = signal('');
  readonly removeMissing = signal(false);
  readonly busy = signal(false);
  readonly fileError = signal<string | null>(null);
  readonly check = signal<StockCheck | null>(null);
  readonly importError = signal<string | null>(null);
  readonly shownProblems = signal(SHOWN);
  readonly view = signal<StockImportView | null>(null);
  // the feed
  readonly feedUrl = signal('');
  readonly feedRemove = signal(true);
  readonly feedError = signal<string | null>(null);
  readonly newKey = signal<string | null>(null);
  readonly copied = signal(false);

  private polling: ReturnType<typeof setTimeout> | null = null;
  private pollUntil = 0;

  readonly tierName = computed(() => dealerName(this.home()?.tier ?? ''));
  /** The rows left out, and those only partly changed (a Buy Now only listing that has sold some: migration 91). */
  rowsLeftOut(list: StockProblem[]): StockProblem[] { return list.filter((p) => !p.note); }
  rowNotes(list: StockProblem[]): StockProblem[] { return list.filter((p) => p.note); }
  readonly summary = computed(() => {
    const s = this.home()?.settings;
    if (!s) return '';
    const place = [s.suburb, s.state, s.postcode].filter(Boolean).join(' ');
    return this.w.summary(place, s.gst === true);
  });
  readonly nothing = computed(() => {
    const c = this.check()?.checked;
    return !!c && ['add', 'change', 'down', 'sold'].every((k) => !this.num(c[k]));
  });
  readonly blocks = computed(() => {
    const c = this.check();
    if (!c) return [];
    const all: { key: string; title: string; lines: Line[] }[] = [
      { key: 'add', title: this.w.addTitle, lines: c.lists.add },
      { key: 'change', title: this.w.changeTitle, lines: c.lists.change },
      { key: 'down', title: this.w.downTitle, lines: c.lists.down },
      { key: 'full', title: this.w.fullTitle, lines: c.lists.full },
    ];
    return all.filter((b) => b.lines.length > 0);
  });
  readonly feedAddress = computed(() => (this.browser ? `${location.origin}/api/feeds/stock` : '/api/feeds/stock'));

  constructor() {
    afterNextRender(() => void this.load());
    inject(DestroyRef).onDestroy(() => this.stopPolling());
  }

  num(v: unknown): number { return typeof v === 'number' && Number.isFinite(v) ? v : 0; }
  when(iso: string | null | undefined): string { return dateTime(iso); }
  longDay(iso: string | null | undefined): string { return dateLong(iso); }
  source(s: string): string { return STOCK_SOURCES[s] ?? s; }
  where(p: { n?: number | null; ref?: string | null }): string { return this.w.row(p.n, p.ref); }

  async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      const h = await firstValueFrom(this.api.get<StockHome>('/api/dealer/stock-upload'));
      this.home.set(h);
      const s = h.settings;
      this.suburb.set(s.suburb ?? '');
      this.state.set(s.state ?? '');
      this.postcode.set(s.postcode ?? '');
      this.gst.set(s.gst);
      this.acks.set(s.acks_version === h.version ? (s.acks ?? []) : []);
      this.feedUrl.set(s.feed_url ?? '');
      this.feedRemove.set(s.remove_missing !== false);
      // the settings open until they're done (for the owner and managers: they're theirs to change)
      this.editing.set((h.cant === 'gst' || h.cant === 'acks') && (!h.access || h.access.rights.includes('settings')));
      // a file still being brought in is followed
      const running = h.imports.find((i) => i.status === 'running');
      if (running && !this.view()) void this.open(running.id);
    } catch {
      this.loadFailed.set(true);
    }
  }

  tick(key: string, on: boolean): void {
    this.acks.update((a) => (on ? [...new Set([...a, key])] : a.filter((x) => x !== key)));
  }

  private settingsBody(extra: Record<string, unknown> = {}) {
    return { op: 'settings', suburb: this.suburb(), state: this.state(), postcode: this.postcode(), gst: this.gst(), removeMissing: this.feedRemove(), feedUrl: this.feedUrl(), ...extra };
  }

  async saveSettings(e: Event): Promise<void> {
    e.preventDefault();
    this.saving.set(true);
    this.settingsError.set(null);
    this.savedNote.set(false);
    try {
      const saved = await firstValueFrom(this.api.post<StockHome>('/api/dealer/stock-upload', this.settingsBody({ acks: this.acks() })));
      this.home.update((h) => (h ? { ...h, ...saved, imports: h.imports, version: h.version } : h));
      if (!saved.cant || (saved.cant !== 'gst' && saved.cant !== 'acks')) this.editing.set(false);
      this.savedNote.set(true);
    } catch (x) {
      this.settingsError.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }

  async saveFeed(e: Event): Promise<void> {
    e.preventDefault();
    this.saving.set(true);
    this.feedError.set(null);
    try {
      const saved = await firstValueFrom(this.api.post<StockHome>('/api/dealer/stock-upload', this.settingsBody()));
      this.home.update((h) => (h ? { ...h, ...saved, imports: h.imports, version: h.version } : h));
    } catch (x) {
      this.feedError.set(errorText(x));
    } finally {
      this.saving.set(false);
    }
  }

  async pick(e: Event): Promise<void> {
    const f = (e.target as HTMLInputElement).files?.[0] ?? null;
    this.reset(false);
    if (!f) return;
    if (f.size > STOCK_LIMITS.bytes) { this.fileError.set(this.w.tooBig); return; }
    try {
      this.text.set(await f.text());
      this.fileName.set(this.w.chosen(f.name, f.size / 1024));
      this.name = f.name;
    } catch {
      this.fileError.set(this.w.notText);
    }
  }
  private name = '';

  reset(clearInput = true): void {
    this.check.set(null);
    this.fileError.set(null);
    this.importError.set(null);
    this.shownProblems.set(SHOWN);
    if (clearInput) {
      this.text.set(null);
      this.fileName.set('');
      if (this.browser) document.querySelectorAll<HTMLInputElement>('[data-testid="su-input"]').forEach((i) => (i.value = ''));
    }
  }

  async checkFile(e: Event): Promise<void> {
    e.preventDefault();
    const text = this.text();
    if (!text) { this.fileError.set(this.w.choose); return; }
    this.busy.set(true);
    this.fileError.set(null);
    this.check.set(null);
    try {
      this.check.set(await firstValueFrom(this.api.post<StockCheck>('/api/dealer/stock-upload', { op: 'check', text, removeMissing: this.removeMissing() })));
    } catch (x) {
      this.fileError.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async bringIn(): Promise<void> {
    const text = this.text();
    if (!text) return;
    this.busy.set(true);
    this.importError.set(null);
    try {
      const v = await firstValueFrom(this.api.post<StockImportView>('/api/dealer/stock-upload', { op: 'import', text, name: this.name, removeMissing: this.removeMissing() }));
      this.view.set(v);
      this.reset();
      this.follow();
      void this.refreshHome();
    } catch (x) {
      this.importError.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async open(id: number): Promise<void> {
    try {
      this.view.set(await firstValueFrom(this.api.get<StockImportView>(`/api/dealer/stock-upload/${id}`)));
      this.follow();
    } catch {
      // the list stays as it is
    }
  }

  /** a file being brought in, or its photos coming in, is asked about every 3 seconds for up to 15 minutes */
  private follow(): void {
    this.stopPolling();
    this.pollUntil = Date.now() + 15 * 60_000;
    const tick = async () => {
      const v = this.view();
      if (!v || (v.status !== 'running' && v.photos.waiting === 0) || Date.now() > this.pollUntil) {
        this.polling = null;
        void this.refreshHome();
        return;
      }
      try {
        this.view.set(await firstValueFrom(this.api.get<StockImportView>(`/api/dealer/stock-upload/${v.id}`)));
      } catch {
        // asked again next time
      }
      this.polling = setTimeout(tick, 3000);
    };
    if (this.browser) this.polling = setTimeout(tick, 3000);
  }

  private stopPolling(): void {
    if (this.polling) clearTimeout(this.polling);
    this.polling = null;
  }

  private async refreshHome(): Promise<void> {
    try {
      const h = await firstValueFrom(this.api.get<StockHome>('/api/dealer/stock-upload'));
      this.home.update((was) => (was ? { ...was, imports: h.imports, used: h.used, settings: { ...was.settings, pulled_at: h.settings.pulled_at, pull_problem: h.settings.pull_problem } } : h));
    } catch {
      // the page stays as it is
    }
  }

  async makeKey(): Promise<void> {
    this.busy.set(true);
    this.feedError.set(null);
    try {
      const r = await firstValueFrom(this.api.post<{ key: string; hint: string }>('/api/dealer/stock-upload', { op: 'key' }));
      this.newKey.set(r.key);
      this.copied.set(false);
      this.home.update((h) => (h ? { ...h, settings: { ...h.settings, key_hint: r.hint, key_made_at: new Date().toISOString() } } : h));
    } catch (x) {
      this.feedError.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async removeKey(): Promise<void> {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.post('/api/dealer/stock-upload', { op: 'key-remove' }));
      this.newKey.set(null);
      this.home.update((h) => (h ? { ...h, settings: { ...h.settings, key_hint: null, key_made_at: null } } : h));
    } catch (x) {
      this.feedError.set(errorText(x));
    } finally {
      this.busy.set(false);
    }
  }

  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
    } catch {
      // the key stays on screen to copy by hand
    }
  }

  downloadTemplate(): void {
    if (!this.browser) return;
    const url = URL.createObjectURL(new Blob([stockTemplate()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tyrebiter-stock-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
