import { inject, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { Api } from './api';

/** Whether couriers can be priced and booked (/api/app/config's `couriers`, migration 162): null until the API has answered, and no if it
 *  can't be asked. Call in a page's constructor or a field of it. */
export function couriersOn(): Signal<boolean | null> {
  return toSignal(inject(Api).get<{ couriers?: boolean }>('/api/app/config').pipe(map((c) => c?.couriers === true), catchError(() => of(false))), { initialValue: null });
}
