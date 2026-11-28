// 録画はこのブラウザの IndexedDB に保存する（サーバーには送らない）
const DB = 'onetake';
const STORE = 'recordings';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

export const store = {
  all: () => tx('readonly', (s) => s.getAll()).then((rows) => rows.sort((a, b) => b.createdAt - a.createdAt)),
  get: (id) => tx('readonly', (s) => s.get(id)),
  put: (rec) => tx('readwrite', (s) => s.put(rec)),
  del: (id) => tx('readwrite', (s) => s.delete(id)),
};

// 保存容量をなるべく消されないようにお願いする
export function askPersist() {
  try {
    navigator.storage?.persist?.();
  } catch {}
}
