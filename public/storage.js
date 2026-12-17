let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('pokelink-saves', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('saves', { keyPath: 'hash' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  }).catch(error => { database = null; throw error; });
  return database;
}

async function useStore(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('saves', mode);
    tx.onabort = () => reject(tx.error ?? new Error('Transacción cancelada.'));
    tx.oncomplete = () => resolve(request?.result);
    const request = action(tx.objectStore('saves'));
  });
}

export const getSave = hash => useStore('readonly', store => store.get(hash));
export const listSaves = () => useStore('readonly', store => store.getAll());

export function putSave(record) {
  return useStore('readwrite', store => {
    const read = store.get(record.hash);
    read.onsuccess = () => {
      const old = read.result;
      if (old && equalBytes(old.bytes, record.bytes)) return;
      store.put({ ...record, previous: old?.bytes ?? null, updated: Date.now() });
    };
  });
}

export function equalBytes(a, b) {
  return Boolean(a && b && a.length === b.length && a.every((byte, i) => byte === b[i]));
}

export async function claimSave(hash) {
  if (!navigator.locks) throw new Error('Este navegador necesita HTTPS o localhost y compatibilidad con bloqueos locales.');
  return new Promise((resolve, reject) => {
    navigator.locks.request('pokelink:' + hash, { ifAvailable: true }, lock => {
      if (!lock) {
        reject(new Error('Esta ROM ya está abierta en otra pestaña. Ciérrala antes de continuar.'));
        return;
      }
      return new Promise(release => resolve(release));
    }).catch(reject);
  });
}

export function downloadSave(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name + '.sav';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
