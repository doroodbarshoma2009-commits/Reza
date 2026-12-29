import type { StoredItem, VaultMeta } from "./types";

const DB_NAME = "private-vault";
const DB_VERSION = 1;
const META_KEY = "vault";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("items")) db.createObjectStore("items", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexedDB open failed"));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexedDB request failed"));
  });
}

export async function loadMeta(): Promise<VaultMeta | null> {
  const db = await openDb();
  try {
    const tx = db.transaction("meta", "readonly");
    const value = await requestToPromise(tx.objectStore("meta").get(META_KEY));
    return (value as VaultMeta | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function saveMeta(meta: VaultMeta): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction("meta", "readwrite");
    await requestToPromise(tx.objectStore("meta").put(meta, META_KEY));
  } finally {
    db.close();
  }
}

export async function listStoredItems(): Promise<StoredItem[]> {
  const db = await openDb();
  try {
    const tx = db.transaction("items", "readonly");
    const items = await requestToPromise(tx.objectStore("items").getAll());
    return (items as StoredItem[]).sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function getStoredItem(id: string): Promise<StoredItem | null> {
  const db = await openDb();
  try {
    const tx = db.transaction("items", "readonly");
    const item = await requestToPromise(tx.objectStore("items").get(id));
    return (item as StoredItem | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function putStoredItem(item: StoredItem): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction("items", "readwrite");
    await requestToPromise(tx.objectStore("items").put(item));
  } finally {
    db.close();
  }
}

export async function deleteStoredItem(id: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction("items", "readwrite");
    await requestToPromise(tx.objectStore("items").delete(id));
  } finally {
    db.close();
  }
}

export async function wipeVault(): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(["meta", "items"], "readwrite");
    await requestToPromise(tx.objectStore("meta").clear());
    await requestToPromise(tx.objectStore("items").clear());
  } finally {
    db.close();
  }
}
