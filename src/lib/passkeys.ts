// Passkeys (WebAuthn) between the browser and our own sign-in (the API's Services/Passkeys.cs): the API's options come
// as JSON with every byte string in base64url, the browser's navigator.credentials wants bytes, and what it makes goes
// back as JSON again (PublicKeyCredential.toJSON(), written out here for browsers that don't have it yet). Pure: no
// Next or Node imports, and nothing that runs on its own.

type Json = Record<string, unknown>;

/** base64url (no padding) to bytes. */
export function fromB64url(s: string): ArrayBuffer {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** Bytes to base64url (no padding). */
export function toB64url(b: ArrayBuffer | ArrayBufferView): string {
  const bytes = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const withIds = (list: unknown) => (Array.isArray(list) ? list : []).map((c: Json) => ({ ...c, id: fromB64url(String(c.id)) }));

/** The API's options for adding a passkey, as navigator.credentials.create() takes them ({ publicKey }). */
export function creationOptions(o: Json): Json {
  const user = (o.user ?? {}) as Json;
  return { ...o, challenge: fromB64url(String(o.challenge)), user: { ...user, id: fromB64url(String(user.id)) }, excludeCredentials: withIds(o.excludeCredentials) };
}

/** The API's options for logging in with a passkey, as navigator.credentials.get() takes them ({ publicKey }). */
export function requestOptions(o: Json): Json {
  return { ...o, challenge: fromB64url(String(o.challenge)), allowCredentials: withIds(o.allowCredentials) };
}

/** The parts of a PublicKeyCredential we read (the browser's object, or a test's). */
export interface MadeCredential {
  id: string;
  rawId: ArrayBuffer;
  type: string;
  authenticatorAttachment?: string | null;
  response: {
    clientDataJSON: ArrayBuffer;
    attestationObject?: ArrayBuffer;
    getTransports?: () => string[];
    authenticatorData?: ArrayBuffer;
    signature?: ArrayBuffer;
    userHandle?: ArrayBuffer | null;
  };
  getClientExtensionResults?: () => Json;
}

/** What the browser made or signed, as the JSON the API reads (RegistrationResponseJSON or AuthenticationResponseJSON). */
export function credentialJson(c: MadeCredential): Json {
  const r = c.response;
  const response: Json = { clientDataJSON: toB64url(r.clientDataJSON) };
  if (r.attestationObject) {
    response.attestationObject = toB64url(r.attestationObject);
    response.transports = typeof r.getTransports === "function" ? r.getTransports() : [];
  } else {
    if (r.authenticatorData) response.authenticatorData = toB64url(r.authenticatorData);
    if (r.signature) response.signature = toB64url(r.signature);
    if (r.userHandle) response.userHandle = toB64url(r.userHandle);
  }
  const out: Json = {
    id: c.id, rawId: toB64url(c.rawId), type: c.type,
    clientExtensionResults: typeof c.getClientExtensionResults === "function" ? c.getClientExtensionResults() : {}, response,
  };
  if (c.authenticatorAttachment) out.authenticatorAttachment = c.authenticatorAttachment;
  return out;
}

/**
 * Whether a refusal from the browser means the member closed the prompt (or it timed out): nothing to say then, as
 * the reference site says nothing. Anything else did go wrong.
 */
export const passkeyCancelled = (e: unknown) => !!e && typeof e === "object" && ["NotAllowedError", "AbortError"].includes(String((e as { name?: unknown }).name));
