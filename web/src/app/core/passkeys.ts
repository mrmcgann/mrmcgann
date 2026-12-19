import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { creationOptions, credentialJson, requestOptions, type MadeCredential } from '@/lib/passkeys';

type Json = Record<string, unknown>;

/**
 * This browser's passkeys (navigator.credentials), for logging in and the security page: the API's options in, the
 * passkey's answer out, both as the JSON our own sign-in reads (src/lib/passkeys.ts). In the browser only.
 */
@Injectable({ providedIn: 'root' })
export class Passkeys {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  /** Whether this browser can make and use passkeys. */
  get works(): boolean {
    return this.browser && typeof window.PublicKeyCredential === 'function' && !!navigator.credentials;
  }

  /** The member's passkey signing the API's challenge (they're asked by the browser or phone). */
  async sign(options: Json): Promise<Json> {
    const made = await navigator.credentials.get({ publicKey: requestOptions(options) as unknown as PublicKeyCredentialRequestOptions });
    if (!made) throw new DOMException('No passkey was chosen', 'NotAllowedError');
    return credentialJson(made as unknown as MadeCredential);
  }

  /** A new passkey for this member, made by the browser or phone. */
  async create(options: Json): Promise<Json> {
    const made = await navigator.credentials.create({ publicKey: creationOptions(options) as unknown as PublicKeyCredentialCreationOptions });
    if (!made) throw new DOMException('No passkey was made', 'NotAllowedError');
    return credentialJson(made as unknown as MadeCredential);
  }
}
