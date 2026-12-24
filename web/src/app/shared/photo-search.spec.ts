import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { PHOTO_SAID, PHOTO_SEARCH } from '@/lib/photoSearchWords';
import { Api } from '../core/api';
import { PhotoSearchPanel, type PhotoAnswer } from './photo-search';

const answer: PhotoAnswer = { ok: true, f: { cat: 'cars', make: 'Toyota', model: 'HiLux' }, href: '/auctions?cat=cars&make=Toyota&model=HiLux',
  parts: ['Toyota HiLux'], heading: 'Toyota HiLux for sale', total: 12, widened: null };
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const realPrepare = PhotoSearchPanel.prepare;
const realThumb = PhotoSearchPanel.thumb;

function panel(post: (path: string, body: unknown) => unknown) {
  // the browser's own drawing stands in: the photo as it's sent, and its small copy
  PhotoSearchPanel.prepare = async (file: File) => new Blob([await file.arrayBuffer()], { type: 'image/jpeg' });
  PhotoSearchPanel.thumb = async () => 'data:image/jpeg;base64,AAAA';
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: { post } }] });
  const f = TestBed.createComponent(PhotoSearchPanel);
  const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const closed = vi.fn();
  f.componentInstance.closed.subscribe(closed);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const choose = async (name = 'ute.jpg') => {
    const input = el.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: 'image/jpeg' })], configurable: true });
    input.dispatchEvent(new Event('change'));
    await wait();
    f.detectChanges();
  };
  return { f, el, go, closed, choose };
}

describe('PhotoSearchPanel', () => {
  afterEach(() => {
    PhotoSearchPanel.prepare = realPrepare;
    PhotoSearchPanel.thumb = realThumb;
  });

  it("says what it does and that the photo goes to Claude and isn't kept, before anything is chosen", () => {
    const { el } = panel(() => of(answer));
    expect(el.querySelector('h2')?.textContent).toBe(PHOTO_SEARCH.title);
    expect(el.textContent).toContain(PHOTO_SEARCH.lede);
    expect(el.textContent).toContain(PHOTO_SEARCH.privacy);
    expect(el.querySelector('a[href="/privacy"]')?.textContent).toBe(PHOTO_SEARCH.privacyLink);
    expect(el.querySelector('[data-testid="photo-choose"]')?.textContent).toBe(PHOTO_SEARCH.choose);
    // the camera is offered on a phone, from its own picker that opens the back camera
    expect(el.querySelector('input[capture="environment"]')).not.toBeNull();
  });

  it('sends the photo once, as it was redrawn, and opens the search it became with the line for the results page', async () => {
    const sent: { path: string; body: unknown }[] = [];
    const { go, closed, choose } = panel((path, body) => { sent.push({ path, body }); return of(answer); });
    await choose();
    await wait(10);
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe('/api/lots/search/photo');
    const form = sent[0].body as FormData;
    expect(form.get('photo')).toBeInstanceOf(Blob);
    expect(go).toHaveBeenCalledWith(answer.href, { state: { photo: { thumb: 'data:image/jpeg;base64,AAAA', parts: ['Toyota HiLux'], widened: null } } });
    expect(closed).toHaveBeenCalled();
  });

  it('shows the photo while Claude looks at it', async () => {
    const answers = new Subject<PhotoAnswer>();
    const { el, choose, f } = panel(() => answers);
    await choose();
    f.detectChanges();
    expect(el.querySelector('[role="status"]')?.textContent).toContain(PHOTO_SEARCH.looking);
    expect(el.querySelector('.ps-thumb')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    answers.next(answer);
    answers.complete();
  });

  it("says what went wrong in the API's words, and offers another photo", async () => {
    const { el, go, closed, choose } = panel(() => throwError(() => new HttpErrorResponse({ status: 422, error: { error: PHOTO_SAID.notFound } })));
    await choose();
    await wait(10);
    expect(el.querySelector('[data-testid="photo-search-said"]')?.textContent).toBe(PHOTO_SAID.notFound);
    expect(go).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="photo-choose"]')?.textContent).toBe(PHOTO_SEARCH.another);
  });

  it("a file that isn't a photo it can draw never leaves the browser", async () => {
    const sent: string[] = [];
    const { el, choose } = panel((path) => { sent.push(path); return of(answer); });
    PhotoSearchPanel.prepare = () => Promise.reject(new Error('not a photo'));
    await choose('notes.pdf');
    expect(sent).toEqual([]);
    expect(el.querySelector('[data-testid="photo-search-said"]')?.textContent).toBe(PHOTO_SAID.notImage);
  });
});
