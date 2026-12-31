// The little of IndexedDB that Savour needs: open, read a store, and write several stores in one transaction.
// A wrapper library would add weight without removing any of the decisions below.
export type Write = { store: string; put?: unknown; key?: IDBValidKey; del?: IDBValidKey; clear?: boolean };
export class LocalDb {
  private constructor(private db: IDBDatabase) {}
  static open(name: string, version: number, stores: Record<string, string | null>): Promise<LocalDb> {
    return new Promise((ok, no) => {
      const r = indexedDB.open(name, version);
      r.onupgradeneeded = () => { for (const [s, keyPath] of Object.entries(stores)) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, keyPath ? { keyPath } : undefined); };
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(new LocalDb(r.result)); }; r.onerror = () => no(r.error); r.onblocked = () => no(new Error('Close other Savour tabs and reload.'));
    });
  }
  private req<T>(store: string, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> { return new Promise((ok, no) => { const r = f(this.db.transaction(store).objectStore(store)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
  all<T>(store: string) { return this.req<T[]>(store, (s) => s.getAll() as IDBRequest<T[]>); }
  get<T>(store: string, key: IDBValidKey) { return this.req<T | undefined>(store, (s) => s.get(key) as IDBRequest<T | undefined>); }
  /** All or nothing: a change and its queue entry are never saved apart. */
  write(writes: Write[]): Promise<void> {
    if (!writes.length) return Promise.resolve();
    return new Promise((ok, no) => {
      const tx = this.db.transaction([...new Set(writes.map((w) => w.store))], 'readwrite', { durability: 'strict' });
      for (const w of writes) { const s = tx.objectStore(w.store); if (w.clear) s.clear(); else if (w.del !== undefined) s.delete(w.del); else w.key !== undefined ? s.put(w.put, w.key) : s.put(w.put); }
      tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error ?? new Error('Could not save on this device.'));
    });
  }
  close() { this.db.close(); }
  static destroy(name: string) { return new Promise<void>((ok) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => ok(); }); }
}
