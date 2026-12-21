import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { QUEUE_PAGE } from '@/lib/queueWords';

/**
 * The one item a staff page was opened for from the queue (?id=, queueLink() in src/lib/queueWords.ts), or null for
 * everything. Called where a page's fields are made.
 */
export function onlyOneId() {
  const route = inject(ActivatedRoute);
  return toSignal(route.queryParamMap.pipe(map((q) => {
    const id = q.get('id');
    return id && /^[A-Za-z0-9-]{1,60}$/.test(id) ? id : null;
  })), { initialValue: null });
}

/** On a staff page showing just the one from the queue: says so (or that it's been dealt with), and shows everything again. */
@Component({
  selector: 'tb-only-one',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display:contents' },
  template: `
    <div class="notice" role="status" data-testid="only-one">
      <span>{{ found() ? w.onlyOne : w.gone }}</span>&nbsp;<a class="blue" [routerLink]="[]" [queryParams]="{ id: null }" queryParamsHandling="merge" data-testid="only-one-all">{{ w.showAll }}</a>
    </div>
  `,
})
export class OnlyOne {
  readonly w = QUEUE_PAGE;
  /** whether the page has it */
  readonly found = input(true);
}
