/**
 * Things too big for localStorage (pictures, sounds, replays), by key, such as `skin:image`.
 * In a database of its own, so that it never gets in the way of the songs. Nothing here rejects.
 */
const DB_NAME = 'rhythm-files';
const OPEN_TIMEOUT_MS = 4000;

/** What could not be stored. Lost on reload. */
const memory = new Map<string, unknown>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  return (dbPromise ??= new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS);
    const done = (db: IDBDatabase | null): void => {
      clearTimeout(timer);
      resolve(db);
    };
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onerror = () => done(null);
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => (dbPromise = null);
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        done(db);
      };
    } catch {
      done(null);
    }
  }));
}

async function transact<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  if (!db) throw new Error('IndexedDB is unavailable');
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const request = work(tx.objectStore('files'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

/** Keep bytes as ArrayBuffer: Blobs in IndexedDB have been unreliable in Safari. Resolves to whether it will last. */
export async function putFile(key: string, value: unknown): Promise<boolean> {
  try {
    await transact('readwrite', (files) => files.put(value, key));
    memory.delete(key);
    return true;
  } catch {
    memory.set(key, value);
    return false;
  }
}

/** Check what comes back: an older version of the game may have written it. */
export async function getFile(key: string): Promise<unknown> {
  if (memory.has(key)) return memory.get(key);
  try {
    return (await transact('readonly', (files) => files.get(key))) ?? null;
  } catch {
    return null;
  }
}

export async function removeFile(key: string): Promise<void> {
  memory.delete(key);
  try {
    await transact('readwrite', (files) => files.delete(key));
  } catch {
    // Nothing was stored.
  }
}
