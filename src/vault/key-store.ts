/** WebCrypto keys by name. Only this browser profile can use them, and nothing can read them. */
export interface KeyStore {
  get(name: string): Promise<CryptoKey | undefined>;
  set(name: string, key: CryptoKey): Promise<void>;
  delete(name: string): Promise<void>;
}

const STORE = "keys";

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** IndexedDB is the only storage that keeps a key without ever showing its bytes to a script. */
export function createKeyStore(database = "oriel-keys"): KeyStore {
  async function open(): Promise<IDBDatabase> {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    return settled(request);
  }
  async function use<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await open();
    try {
      const transaction = db.transaction(STORE, mode);
      const isDone = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      const [result] = await Promise.all([settled(run(transaction.objectStore(STORE))), isDone]);
      return result;
    } finally {
      db.close();
    }
  }

  return {
    get: (name) => use("readonly", (store) => store.get(name) as IDBRequest<CryptoKey | undefined>),
    async set(name, key) {
      await use("readwrite", (store) => store.put(key, name));
    },
    async delete(name) {
      await use("readwrite", (store) => store.delete(name));
    },
  };
}
