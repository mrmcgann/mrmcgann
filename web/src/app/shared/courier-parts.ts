import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { COURIER_SAID, type CourierBooking } from '@/lib/courier';
import { errorText } from '../core/errors';

/** A booking's colour, by how it's going (courier_said()'s tone). */
export const COURIER_TONES: Record<CourierBooking['tone'], string> = { wait: 'var(--panel)', good: 'var(--mint)', bad: 'var(--sun)', off: 'var(--panel)' };

/** A courier's label (GET /api/couriers/{id}/label), saved as a PDF: null once it is, or what the API said instead. */
export async function courierLabel(http: HttpClient, id: number, ref: string): Promise<string | null> {
  try {
    const pdf = await firstValueFrom(http.get(`/api/couriers/${id}/label`, { responseType: 'blob' }));
    const url = URL.createObjectURL(pdf), a = document.createElement('a');
    a.href = url;
    a.download = `Courier label ${ref}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return null;
  } catch (e) {
    // the refusal's words come back as a file too
    let said: string | undefined;
    if (e instanceof HttpErrorResponse && e.error instanceof Blob) {
      try { said = (JSON.parse(await e.error.text()) as { error?: string }).error; } catch { /* not in words */ }
    }
    return said || errorText(e, COURIER_SAID.failed);
  }
}
