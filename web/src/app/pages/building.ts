import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';

/** A part of Tyrebiter still being moved to the new site (rebuild plan: docs/rebuild-plan.md). */
@Component({
  selector: 'tb-building',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" style="padding:96px 16px">
      <div class="empty" data-testid="building">
        <h1 class="boxh">{{ name }} is on its way.</h1>
        <span class="muted">This part of the new Tyrebiter is being built. Browse and search everything in the meantime.</span>
        <a class="btn btn-blue" routerLink="/auctions">Search everything</a>
      </div>
    </div>
  `,
})
export class BuildingPage {
  readonly name: string = inject(ActivatedRoute).snapshot.data['name'] || 'This page';
  constructor() { inject(Title).setTitle(`${this.name} · Tyrebiter`); }
}
