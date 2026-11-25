// The last GPX file opened, kept in this browser's IndexedDB so it can be
// opened again on the next visit. Nothing leaves the browser.
//
// Storage can be missing or refused (a private window, blocked site data):
// then nothing is remembered, and the app works the same.

const DATABASE = "immersive-track-view";
const STORE = "files";
const KEY = "last";

export interface RememberedFile {
  readonly name: string;
  readonly text: string;
  readonly savedAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

/** Keeps the file; false when the browser would not store it. */
export async function rememberFile(name: string, text: string): Promise<boolean> {
  try {
    await transact("readwrite", (store) => store.put({ name, text, savedAt: Date.now() } satisfies RememberedFile, KEY));
    return true;
  } catch {
    return false;
  }
}

/** The file kept last, or null when there is none or storage is unavailable. */
export async function lastFile(): Promise<RememberedFile | null> {
  try {
    const value = await transact("readonly", (store) => store.get(KEY) as IDBRequest<RememberedFile | undefined>);
    return value && typeof value.name === "string" && typeof value.text === "string" ? value : null;
  } catch {
    return null;
  }
}
