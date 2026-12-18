import { APP } from './config.js';
// 録画はこのブラウザの IndexedDB に保存する。
// 長い録画でも落ちたときに失わないよう、録画中から数秒ごとに「かけら（chunk）」として書き込む。
import { flattenMp4, flatBlob, FLAT_VERSION } from './remux.js';

const DB = APP.db;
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
  // 読み込みと書き込みを1つのトランザクションで行う（同時に書き換えても消し合わない）
  async patch(id, fields) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('recordings', 'readwrite');
      const st = t.objectStore('recordings');
      let out = null;
      const req = st.get(id);
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        Object.assign(cur, typeof fields === 'function' ? fields(cur) : fields);
        st.put(cur);
        out = cur;
      };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
    });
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
  // 古いやり方で組み直した録画は、その場で今のやり方で組み直す（iPhone で再生できるように）
  if (rec.flat && (rec.flat.version || 1) >= FLAT_VERSION) return flatBlob(raw, rec.flat);
  // 最初の版で撮った MP4 も、その場で普通の MP4 に組み直す
  if (/mp4/.test(rec.mime)) {
    const flat = await flattenMp4(raw).catch(() => null);
    if (flat) return flatBlob(raw, flat);
  }
  return raw;
}

// 動画の形式を、人が読める言葉にする
export function formatInfo(rec) {
  const c = rec.codecs || [];
  if (rec.hevc)
    return {
      label: 'MP4（HEVC）',
      mp4: true,
      caution: 'この動画は HEVC（H.265）形式です。iPhone や Mac では再生できますが、見る人のパソコン（Windows の Chrome など）では再生できないことがあります。iPhone の「設定 → カメラ → フォーマット」で「互換性優先」にすると、どこでも再生できる形式で録れます',
    };
  const mp4 = /mp4/.test(rec.mime);
  const audio = c.includes('mp4a') ? 'AAC' : c.includes('Opus') ? 'Opus' : '';
  const video = c.includes('avc1') || c.includes('avc3') ? 'H.264' : '';
  return {
    label: mp4 ? `MP4${video || audio ? `（${[video, audio].filter(Boolean).join('・')}）` : ''}` : 'WebM',
    mp4,
    // Opus 音声の MP4 は、QuickTime や一部の編集ソフトで音が出ないことがある
    caution: !mp4
      ? 'このブラウザは MP4 で録画できないため WebM で保存されています。Chrome か Edge を最新版にすると MP4 で録画できます'
      : audio === 'Opus'
        ? 'このパソコンの Chrome は音声を AAC で録れないため、音声が Opus になっています。ブラウザや VLC では再生できますが、QuickTime や一部の編集ソフトでは音が出ないことがあります'
        : '',
  };
}

// 録画データを「普通の MP4」に組み直す情報を作って記録に入れる
// 古いやり方で組み直した録画を、今のやり方で組み直して記録を更新する。
// すでにクラウドに送ってあれば needsReupload を立てる（iPhone で再生できるように送り直すため）
// 組み直しに失敗していた録画（長い録画で止まっていた不具合、2026-12-18 に修正）も、ここで組み直す。
export async function refreshFlat(rec) {
  if (rec.blob || !/mp4/.test(rec.mime || '')) return rec;
  if (rec.flat && (rec.flat.version || 1) >= FLAT_VERSION) return rec;
  const parts = await store.chunks(rec.id);
  if (!parts.length) return rec;
  const flat = await flattenMp4(new Blob(parts)).catch(() => null);
  if (!flat) return rec;
  return (
    (await store.patch(rec.id, (cur) => ({
      flat,
      codecs: flat.codecs,
      mime: 'video/mp4',
      ...(flat.duration > 0 ? { duration: flat.duration } : {}),
      size: flat.header.length + flat.ranges.reduce((n, [a, b]) => n + (b - a), 0),
      needsReupload: !!cur.cloud?.done,
    }))) || rec
  );
}

export async function finalize(rec) {
  if (!/mp4/.test(rec.mime) || rec.flat) return rec;
  const parts = await store.chunks(rec.id);
  if (!parts.length) return rec;
  try {
    const flat = await flattenMp4(new Blob(parts));
    if (flat) {
      rec.flat = flat;
      rec.codecs = flat.codecs;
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
