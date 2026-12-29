const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PBKDF2_ITERATIONS = 210_000;

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function bytesToBase64(bytes: ArrayBuffer | Uint8Array): string {
  return toBase64(bytes);
}

export function base64ToBytes(value: string): Uint8Array {
  return fromBase64(value);
}

async function deriveWrapKey(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createVaultSecrets(pin: string): Promise<{
  salt: string;
  iterations: number;
  wrappedKey: string;
  wrapIv: string;
  verifier: string;
  verifierIv: string;
  vaultKey: CryptoKey;
}> {
  const salt = randomBytes(16);
  const wrapIv = randomBytes(12);
  const verifierIv = randomBytes(12);
  const wrapKey = await deriveWrapKey(pin, salt, PBKDF2_ITERATIONS);
  const vaultKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const rawKey = await crypto.subtle.exportKey("raw", vaultKey);
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv }, wrapKey, rawKey);
  const verifier = await crypto.subtle.encrypt({ name: "AES-GCM", iv: verifierIv }, vaultKey, encoder.encode("vault-ok"));
  return {
    salt: toBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    wrappedKey: toBase64(wrapped),
    wrapIv: toBase64(wrapIv),
    verifier: toBase64(verifier),
    verifierIv: toBase64(verifierIv),
    vaultKey,
  };
}

export async function unlockVaultKey(
  pin: string,
  secrets: { salt: string; iterations: number; wrappedKey: string; wrapIv: string; verifier: string; verifierIv: string },
): Promise<CryptoKey | null> {
  try {
    const wrapKey = await deriveWrapKey(pin, fromBase64(secrets.salt), secrets.iterations);
    const rawKey = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(secrets.wrapIv) },
      wrapKey,
      fromBase64(secrets.wrappedKey),
    );
    const vaultKey = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(secrets.verifierIv) },
      vaultKey,
      fromBase64(secrets.verifier),
    );
    if (decoder.decode(plain) !== "vault-ok") return null;
    return vaultKey;
  } catch {
    return null;
  }
}

export async function rewrapVaultKey(
  vaultKey: CryptoKey,
  newPin: string,
): Promise<{ salt: string; iterations: number; wrappedKey: string; wrapIv: string }> {
  const salt = randomBytes(16);
  const wrapIv = randomBytes(12);
  const wrapKey = await deriveWrapKey(newPin, salt, PBKDF2_ITERATIONS);
  const rawKey = await crypto.subtle.exportKey("raw", vaultKey);
  const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv }, wrapKey, rawKey);
  return {
    salt: toBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    wrappedKey: toBase64(wrapped),
    wrapIv: toBase64(wrapIv),
  };
}

export async function encryptBytes(key: CryptoKey, data: BufferSource): Promise<{ iv: string; cipher: ArrayBuffer }> {
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return { iv: toBase64(iv), cipher };
}

export async function decryptBytes(key: CryptoKey, iv: string, cipher: ArrayBuffer): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, cipher);
}

export async function encryptJson(key: CryptoKey, value: unknown): Promise<{ iv: string; cipher: ArrayBuffer }> {
  return encryptBytes(key, encoder.encode(JSON.stringify(value)));
}

export async function decryptJson<T>(key: CryptoKey, iv: string, cipher: ArrayBuffer): Promise<T> {
  const plain = await decryptBytes(key, iv, cipher);
  return JSON.parse(decoder.decode(plain)) as T;
}
