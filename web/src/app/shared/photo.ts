import { Directive, computed, input } from '@angular/core';
import { photoSrcset, sizedPhoto } from '@/lib/photoSizes';

/**
 * A listing photo or a store's picture at the size it's shown, the way the reference site serves its photos (Fastly's Image
 * Optimizer, infra/fastly.tf; src/lib/photoSizes.ts): `<img [tbPhoto]="url" photoSizes="…">` hands the browser every
 * width the photo comes in (srcset) and how wide it's drawn (sizes), so it downloads the smallest that's sharp on that
 * screen; a lazy one can start its sizes with "auto" (the browser then measures it). A photo that can't be resized (in
 * development, or from another address) is used as it is.
 */
@Directive({
  selector: 'img[tbPhoto]',
  host: { '[attr.src]': 'src()', '[attr.srcset]': 'srcset()', '[attr.sizes]': 'sizes()' },
})
export class Photo {
  readonly tbPhoto = input<string | null | undefined>(null);
  /** how wide it's drawn, as an img's sizes says it (a CSS width, or widths by screen) */
  readonly photoSizes = input('100vw');

  readonly srcset = computed(() => photoSrcset(this.tbPhoto()));
  readonly sizes = computed(() => (this.srcset() ? this.photoSizes() : null));
  /** for anything that doesn't read srcset (a link's preview, say): twice the width it's drawn at when sizes ends in one
   *  ("…, 340px"), else a middling width */
  readonly src = computed(() => {
    const px = /(?:^|,)\s*(\d+)px\s*$/.exec(this.photoSizes());
    return sizedPhoto(this.tbPhoto(), px ? Number(px[1]) * 2 : 960);
  });
}
