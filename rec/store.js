// 録画はこのブラウザの IndexedDB に保存する。
// 長い録画でも落ちたときに失わないよう、録画中から数秒ごとに「かけら（chunk）」として書き込む。
import { flattenMp4, flatBlob } from './remux.js';

const DB = 'onetake';
let dbp;

function open() {
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('recordings')) db.createObjectStore('recordings', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks', { keyPath: ['id', 'seq'] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(name, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(name, mode);
    const req = fn(t.objectStore(name));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('保存できませんでした（空き容量が足りない可能性があります）'));
  });
}

const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

export const store = {
  all: () => tx('recordings', 'readonly', (s) => s.getAll()).then((rows) => rows.sort((a, b) => b.createdAt - a.createdAt)),
  get: (id) => tx('recordings', 'readonly', (s) => s.get(id)),
  put: (rec) => tx('recordings', 'readwrite', (s) => s.put(rec)),
  async del(id) {
    await tx('chunks', 'readwrite', (s) => s.delete(range(id)));
    await tx('recordings', 'readwrite', (s) => s.delete(id));
  },
  addChunk: (id, seq, blob) => tx('chunks', 'readwrite', (s) => s.put({ id, seq, blob })),
  async chunks(id) {
    const rows = await tx('chunks', 'readonly', (s) => s.getAll(range(id)));
    return rows.sort((a, b) => a.seq - b.seq).map((r) => r.blob);
  },
  delChunks: (id) => tx('chunks', 'readwrite', (s) => s.delete(range(id))),
};

// この端末にある動画データ（なければ null）
export async function videoBlob(rec) {
  let raw = rec.blob; // 古い形式
  if (!raw) {
    const parts = await store.chunks(rec.id);
    if (!parts.length) return null;
    raw = new Blob(parts, { type: rec.mime });
  }
  return rec.flat ? flatBlob(raw, rec.flat) : raw;
}

// 録画データを「普通の MP4」に組み直す情報を作って記録に入れる
export async function finalize(rec) {
  if (!/mp4/.test(rec.mime) || rec.flat) return rec;
  const parts = await store.chunks(rec.id);
  if (!parts.length) return rec;
  try {
    const flat = await flattenMp4(new Blob(parts));
    if (flat) {
      rec.flat = flat;
      rec.mime = 'video/mp4';
      if (flat.duration > 0) rec.duration = flat.duration;
    }
  } catch (e) {
    console.warn('MP4 の組み直しに失敗しました', e);
  }
  return rec;
}

export function askPersist() {
  try {
    navigator.storage?.persist?.();
  } catch {}
}

export async function usage() {
  try {
    const e = await navigator.storage.estimate();
    return { used: e.usage || 0, quota: e.quota || 0 };
  } catch {
    return null;
  }
}
