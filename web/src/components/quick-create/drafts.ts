import type { Flyer } from './catalog';

// Editable working copies (including custom images) stay on this browser.
// Only the finished PNG goes to the organization's content library.
async function drafts<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('vizora-quick-create', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('flyers');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('flyers', mode);
      const req = work(tx.objectStore('flyers'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function saveDraft(scope: string, flyer: Flyer) {
  return drafts('readwrite', (s) => s.put(flyer, [scope, flyer.id]));
}
export function getDrafts(scope: string): Promise<Flyer[]> {
  return drafts('readonly', (s) =>
    s.getAll(IDBKeyRange.bound([scope], [scope, []])),
  );
}
export function deleteDraft(scope: string, id: string) {
  return drafts('readwrite', (s) => s.delete([scope, id]));
}
