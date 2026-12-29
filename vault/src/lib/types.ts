export type ItemKind = "photo" | "video" | "file" | "note" | "webapp" | "shortcut";

export interface VaultMeta {
  version: 1;
  salt: string;
  iterations: number;
  wrappedKey: string;
  wrapIv: string;
  verifier: string;
  verifierIv: string;
  failedAttempts: number;
  lockUntil: number;
}

export interface StoredItem {
  id: string;
  kind: ItemKind;
  createdAt: number;
  size: number;
  metaIv: string;
  metaCipher: ArrayBuffer;
  blobIv?: string;
  blobCipher?: ArrayBuffer;
  thumbIv?: string;
  thumbCipher?: ArrayBuffer;
}

export interface ItemMeta {
  name: string;
  mime: string;
  title?: string;
  body?: string;
  url?: string;
}

export interface VaultItem {
  id: string;
  kind: ItemKind;
  createdAt: number;
  size: number;
  meta: ItemMeta;
  hasBlob: boolean;
  hasThumb: boolean;
}

export const MAX_FILE_BYTES = 40 * 1024 * 1024;
export const PIN_MIN = 4;
export const PIN_MAX = 8;
