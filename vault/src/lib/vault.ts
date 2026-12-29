import {
  createVaultSecrets,
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  rewrapVaultKey,
  unlockVaultKey,
} from "./crypto";
import {
  deleteStoredItem,
  getStoredItem,
  listStoredItems,
  loadMeta,
  putStoredItem,
  saveMeta,
  wipeVault,
} from "./db";
import type { ItemKind, ItemMeta, StoredItem, VaultItem, VaultMeta } from "./types";
import { MAX_FILE_BYTES } from "./types";

const LOCK_AFTER = 5;
const LOCK_MS = 30_000;

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

export async function hasVault(): Promise<boolean> {
  return (await loadMeta()) !== null;
}

export async function setupVault(pin: string): Promise<CryptoKey> {
  if (await loadMeta()) throw new VaultError("صندوق از قبل ساخته شده است.");
  const secrets = await createVaultSecrets(pin);
  const meta: VaultMeta = {
    version: 1,
    salt: secrets.salt,
    iterations: secrets.iterations,
    wrappedKey: secrets.wrappedKey,
    wrapIv: secrets.wrapIv,
    verifier: secrets.verifier,
    verifierIv: secrets.verifierIv,
    failedAttempts: 0,
    lockUntil: 0,
  };
  await saveMeta(meta);
  return secrets.vaultKey;
}

export async function unlockVault(pin: string): Promise<CryptoKey> {
  const meta = await loadMeta();
  if (!meta) throw new VaultError("صندوق هنوز ساخته نشده است.");
  const now = Date.now();
  if (meta.lockUntil > now) {
    const seconds = Math.ceil((meta.lockUntil - now) / 1000);
    throw new VaultError(`به‌خاطر تلاش‌های ناموفق، ${seconds} ثانیه صبر کنید.`);
  }
  const key = await unlockVaultKey(pin, meta);
  if (!key) {
    const failedAttempts = meta.failedAttempts + 1;
    const lockUntil = failedAttempts >= LOCK_AFTER ? now + LOCK_MS : 0;
    await saveMeta({ ...meta, failedAttempts: lockUntil ? 0 : failedAttempts, lockUntil });
    throw new VaultError(lockUntil ? "رمز چند بار اشتباه بود. کمی بعد دوباره تلاش کنید." : "رمز درست نیست.");
  }
  if (meta.failedAttempts || meta.lockUntil) {
    await saveMeta({ ...meta, failedAttempts: 0, lockUntil: 0 });
  }
  return key;
}

export async function changePin(vaultKey: CryptoKey, currentPin: string, nextPin: string): Promise<void> {
  const meta = await loadMeta();
  if (!meta) throw new VaultError("صندوق پیدا نشد.");
  const unlocked = await unlockVaultKey(currentPin, meta);
  if (!unlocked) throw new VaultError("رمز فعلی درست نیست.");
  const rewrapped = await rewrapVaultKey(vaultKey, nextPin);
  await saveMeta({ ...meta, ...rewrapped, failedAttempts: 0, lockUntil: 0 });
}

async function toVaultItem(key: CryptoKey, stored: StoredItem): Promise<VaultItem> {
  const meta = await decryptJson<ItemMeta>(key, stored.metaIv, stored.metaCipher);
  return {
    id: stored.id,
    kind: stored.kind,
    createdAt: stored.createdAt,
    size: stored.size,
    meta,
    hasBlob: Boolean(stored.blobCipher),
    hasThumb: Boolean(stored.thumbCipher),
  };
}

export async function loadItems(key: CryptoKey): Promise<VaultItem[]> {
  const stored = await listStoredItems();
  const items: VaultItem[] = [];
  for (const item of stored) items.push(await toVaultItem(key, item));
  return items;
}

async function makeThumbnail(file: File): Promise<Blob | null> {
  if (!file.type.startsWith("image/")) return null;
  const bitmap = await createImageBitmap(file);
  const max = 480;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.78));
}

export async function importMedia(key: CryptoKey, file: File, kind: ItemKind): Promise<VaultItem> {
  if (file.size > MAX_FILE_BYTES) {
    throw new VaultError("حجم فایل بیشتر از ۴۰ مگابایت است.");
  }
  const bytes = await file.arrayBuffer();
  const blob = await encryptBytes(key, bytes);
  let thumbIv: string | undefined;
  let thumbCipher: ArrayBuffer | undefined;
  try {
    const thumb = await makeThumbnail(file);
    if (thumb) {
      const packed = await encryptBytes(key, await thumb.arrayBuffer());
      thumbIv = packed.iv;
      thumbCipher = packed.cipher;
    }
  } catch {
    thumbIv = undefined;
    thumbCipher = undefined;
  }
  const meta: ItemMeta = { name: file.name || "بدون نام", mime: file.type || "application/octet-stream" };
  const packedMeta = await encryptJson(key, meta);
  const stored: StoredItem = {
    id: crypto.randomUUID(),
    kind,
    createdAt: Date.now(),
    size: file.size,
    metaIv: packedMeta.iv,
    metaCipher: packedMeta.cipher,
    blobIv: blob.iv,
    blobCipher: blob.cipher,
    thumbIv,
    thumbCipher,
  };
  await putStoredItem(stored);
  return toVaultItem(key, stored);
}

export async function saveNote(key: CryptoKey, title: string, body: string, existingId?: string): Promise<VaultItem> {
  const meta: ItemMeta = { name: title.trim() || "یادداشت", mime: "text/plain", title: title.trim(), body };
  const packedMeta = await encryptJson(key, meta);
  const previous = existingId ? await getStoredItem(existingId) : null;
  const stored: StoredItem = {
    id: previous?.id ?? crypto.randomUUID(),
    kind: "note",
    createdAt: previous?.createdAt ?? Date.now(),
    size: new Blob([body]).size,
    metaIv: packedMeta.iv,
    metaCipher: packedMeta.cipher,
  };
  await putStoredItem(stored);
  return toVaultItem(key, stored);
}

export async function saveLink(
  key: CryptoKey,
  kind: "webapp" | "shortcut",
  name: string,
  url: string,
): Promise<VaultItem> {
  const meta: ItemMeta = { name: name.trim() || url, mime: "text/uri-list", url };
  const packedMeta = await encryptJson(key, meta);
  const stored: StoredItem = {
    id: crypto.randomUUID(),
    kind,
    createdAt: Date.now(),
    size: url.length,
    metaIv: packedMeta.iv,
    metaCipher: packedMeta.cipher,
  };
  await putStoredItem(stored);
  return toVaultItem(key, stored);
}

export async function readBlob(key: CryptoKey, id: string): Promise<{ blob: Blob; meta: ItemMeta }> {
  const stored = await getStoredItem(id);
  if (!stored?.blobCipher || !stored.blobIv) throw new VaultError("فایل پیدا نشد.");
  const meta = await decryptJson<ItemMeta>(key, stored.metaIv, stored.metaCipher);
  const bytes = await decryptBytes(key, stored.blobIv, stored.blobCipher);
  return { blob: new Blob([bytes], { type: meta.mime }), meta };
}

export async function readThumb(key: CryptoKey, id: string): Promise<Blob | null> {
  const stored = await getStoredItem(id);
  if (!stored?.thumbCipher || !stored.thumbIv) return null;
  const bytes = await decryptBytes(key, stored.thumbIv, stored.thumbCipher);
  return new Blob([bytes], { type: "image/jpeg" });
}

export async function removeItem(id: string): Promise<void> {
  await deleteStoredItem(id);
}

export async function destroyVault(): Promise<void> {
  await wipeVault();
}

export function kindFromFile(file: File): ItemKind {
  if (file.type.startsWith("image/")) return "photo";
  if (file.type.startsWith("video/")) return "video";
  return "file";
}
