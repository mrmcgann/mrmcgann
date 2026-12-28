import { inject, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { Api } from './api';

/** GET /api/app/config's `vehicle` (migrations 159 and 160): what another background check and a history report cost while
 *  each can be bought (null while they can't), and whether there's anyone to book an inspection or a mechanic with. */
export interface VehicleConfig { check: number | null; report: number | null; inspections: boolean; mechanics: boolean }
const NONE: VehicleConfig = { check: null, report: null, inspections: false, mechanics: false };

/** What's on now, for a page that shows it: null until the API has answered (nothing's on if it can't be asked). Call in a
 *  page's constructor or a field of it. */
export function vehicleConfig(): Signal<VehicleConfig | null> {
  return toSignal(inject(Api).get<{ vehicle?: VehicleConfig }>('/api/app/config').pipe(map((c) => c?.vehicle ?? NONE), catchError(() => of(NONE))), { initialValue: null });
}
