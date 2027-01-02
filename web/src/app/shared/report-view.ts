import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ReportSection } from '@/lib/vehicleReport';
import { RecordMark } from './background-check';

/**
 * A vehicle history report in words (migration 160): each part's line and how it looks, its details, and what to do about
 * it, in the order a buyer needs them; then when it was read and what it isn't. The API sends the sections of a bought one
 * (reportSections(), the same words its PDF has); the example's are worked out here.
 */
@Component({
  selector: 'tb-report-view',
  imports: [RecordMark],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:flex;flex-direction:column' },
  styles: `
    section{display:grid;grid-template-columns:26px minmax(0,1fr);gap:14px;padding:20px 0;border-top:1px solid var(--line)}
    section:first-of-type{border-top:0;padding-top:4px}
    .in{display:flex;flex-direction:column;gap:10px;min-width:0}
    h2{font-size:14px;font-weight:700;letter-spacing:0;line-height:1.5;color:var(--muted);margin:0}
    .says{font-size:20px;letter-spacing:-0.02em;line-height:1.25;overflow-wrap:anywhere}
    dl{margin:0;display:grid;grid-template-columns:minmax(120px,max-content) minmax(0,1fr);gap:6px 20px;font-size:15px}
    dt{color:var(--muted)}
    dd{margin:0;font-weight:600;overflow-wrap:anywhere}
    p{margin:0;font-size:15px;max-width:68ch}
    .foot{font-size:14px;color:var(--muted);padding-top:16px;border-top:1px solid var(--line)}
    @media (max-width:520px){dl{grid-template-columns:minmax(0,1fr)}dd{margin-bottom:6px}}
  `,
  template: `
    @for (s of sections(); track s.key) {
      <section [attr.data-testid]="'report-' + s.key" [attr.data-look]="s.look">
        <tb-record-mark [look]="s.look" />
        <div class="in">
          <span style="display:flex;flex-direction:column;gap:2px"><h2>{{ s.title }}</h2><b class="says">{{ s.says }}</b></span>
          @if (s.rows.length) { <dl>@for (r of s.rows; track $index) { <dt>{{ r.label }}</dt><dd>{{ r.value }}</dd> }</dl> }
          @for (n of s.notes; track n) { <p>{{ n }}</p> }
        </div>
      </section>
    }
    @if (foot()) { <p class="foot" data-testid="report-foot">{{ foot() }}</p> }
  `,
})
export class ReportView {
  readonly sections = input.required<ReportSection[]>();
  readonly foot = input('');
}
