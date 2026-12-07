import { k } from './config.js';
// クラウド保存（Cloudflare R2 + Worker）。共有リンクもここから作る
import { extFor, fmtSize } from './util.js';

const KEY = k('cloud');
export const FREE_BYTES = 10 * 1000 ** 3; // R2 の無料枠 10GB

// 上限で断られたときの説明
function overLimit(body = {}) {
  const left = Math.max(0, (body.limit || 0) - (body.used || 0));
  const e = new Error(
    `クラウドの空きが足りないので送りませんでした（使用中 ${fmtSize(body.used || 0)} / 上限 ${fmtSize(body.limit || 0)}、残り ${fmtSize(left)}${body.size ? `、この動画 ${fmtSize(body.size)}` : ''}）。課金されないよう上限で止めています。いらない動画を「クラウドからも消す」で消すと送れます`,
  );
  e.status = 507;
  e.overLimit = true;
  return e;
}
const PART = 32 * 1024 * 1024; // 分割アップロードの1かけら（最後以外は同じ大きさにする決まり）

export function getConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    return c?.url && c?.token ? { auto: true, ...c } : null;
  } catch {
    return null;
  }
}
export function setConfig(patch) {
  const cur = getConfig() || {};
  const next = { ...cur, ...patch };
  next.url = String(next.url || '').trim().replace(/\/+$/, '');
  next.token = String(next.token || '').trim();
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(next.url)) throw new Error('Worker の URL は https://〜.workers.dev のような形で入れてください');
  if (next.token.length < 16) throw new Error('合言葉は16文字以上にしてください（「作る」ボタンで作れます）');
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
export function clearConfig() {
  localStorage.removeItem(KEY);
}

export function makeToken() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function api(cfg, path, opts = {}) {
  let res;
  try {
    res = await fetch(`${cfg.url}/api/${path}`, { ...opts, headers: { Authorization: `Bearer ${cfg.token}`, ...(opts.headers || {}) } });
  } catch {
    throw new Error('Worker につながりませんでした。URL とネット接続を確かめてください');
  }
  if (!res.ok) throw await apiError(res);
  return res.json();
}
async function apiError(res) {
  let body = {};
  try { body = await res.json(); } catch {}
  if (res.status === 401) return new Error('合言葉が違います。Worker の UPLOAD_TOKEN と同じものを入れてください');
  if (res.status === 507) return overLimit(body);
  if (res.status === 503 && body.error === 'budget') return Object.assign(new Error(body.message), { status: 503, budget: true });
  if (body.error === 'no_bucket') return new Error('Worker に R2 バケットが結び付けられていません（設定手順の4）');
  if (body.error === 'no_token') return new Error('Worker に UPLOAD_TOKEN が設定されていません（設定手順の5）');
  const e = new Error(`クラウドとのやりとりに失敗しました（${res.status}${body.message ? ' ' + body.message : ''}）`);
  e.status = res.status;
  return e;
}

export async function ping(cfg) {
  return api(cfg, 'ping');
}

export const publicUrl = (cfg, id, file) => `${cfg.url}/v/${id}/${file}`;

export function watchUrl(cfg, id) {
  const page = new URL('watch.html', location.href);
  page.search = '';
  page.hash = '';
  page.searchParams.set('w', new URL(cfg.url).host);
  page.searchParams.set('v', id);
  return page.toString();
}

export function metaFor(rec) {
  return {
    v: 2,
    title: rec.title,
    createdAt: rec.createdAt,
    duration: rec.duration,
    width: rec.width,
    height: rec.height,
    file: `video.${extFor(rec.mime)}`,
    mime: rec.mime,
    size: rec.size,
    codecs: rec.codecs,
    cues: rec.cues,
    comments: rec.comments !== false, // 見る人がコメントできるか
    youtube: rec.youtube ? { id: rec.youtube.id, url: rec.youtube.url, studio: rec.youtube.studio } : undefined, // YouTube に移したもの
    // YouTube への保管の予約。パソコンが閉じていても、GitHub Actions の見回りがクラウドから YouTube に送る
    ytQueue: rec.ytQueue && !rec.youtube ? { at: rec.ytQueue.at } : undefined,
    author: (getConfig()?.author || '').slice(0, 30), // 共有ページに出す名前
  };
}

// XHR で送る（送信の進み具合が取れる）
function send(cfg, method, path, body, type, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${cfg.url}/api/${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${cfg.token}`);
    if (type) xhr.setRequestHeader('Content-Type', type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); } catch { resolve({}); }
      } else if (xhr.status === 503) {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch {}
        reject(Object.assign(new Error(body.message || '今月の無料枠の上限に近いため止まっています（料金はかかりません）'), { status: 503, budget: true, overLimit: true }));
      } else if (xhr.status === 507) {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch {}
        reject(overLimit(body));
      } else {
        const err = new Error(xhr.status === 401 ? '合言葉が違います' : `アップロードに失敗しました（${xhr.status}）`);
        err.status = xhr.status;
        reject(err);
      }
    };
    xhr.onerror = () => reject(Object.assign(new Error('通信が切れました'), { network: true }));
    xhr.send(body);
  });
}

async function retry(fn, times = 4) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= times - 1 || e.status === 401 || e.status === 404 || e.status === 507 || e.status === 503) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    }
  }
}

/**
 * 動画をアップロードする。途中で止まっても、rec.upload に進み具合を残して続きから送れる。
 * save(rec) は進み具合を保存する関数。
 */
export async function uploadVideo(rec, blob, { onProgress, save }) {
  const cfg = getConfig();
  if (!cfg) throw new Error('クラウドの設定がまだです');
  const file = `video.${extFor(rec.mime)}`;
  const type = rec.mime.split(';')[0];
  const total = blob.size;

  if (total <= PART) {
    await retry(() => send(cfg, 'PUT', `obj/${rec.id}/${file}`, blob, type, (n) => onProgress?.(n / total)));
    return;
  }

  // 分割アップロード（続きからできるように記録しておく）
  let up = rec.upload;
  if (!up || up.size !== total || up.file !== file) {
    if (up?.uploadId) await abortUpload(cfg, rec.id, up); // 古い送りかけは捨てる（容量を使い続けないように）
    const { uploadId } = await api(cfg, `mpu/${rec.id}/${file}?step=create&size=${total}`, { method: 'POST', headers: { 'Content-Type': type } });
    up = rec.upload = { uploadId, size: total, file, parts: [] };
    await save(rec);
  }
  const count = Math.ceil(total / PART);
  const done = new Map(up.parts.map((p) => [p.partNumber, p]));
  const sent = new Map([...done.keys()].map((n) => [n, Math.min(PART, total - (n - 1) * PART)]));
  const report = () => onProgress?.([...sent.values()].reduce((a, b) => a + b, 0) / total);
  report();
  const todo = [];
  for (let n = 1; n <= count; n++) if (!done.has(n)) todo.push(n);

  const worker = async () => {
    while (todo.length) {
      const n = todo.shift();
      const part = blob.slice((n - 1) * PART, Math.min(total, n * PART));
      const res = await retry(() =>
        send(cfg, 'PUT', `mpu/${rec.id}/${file}?uploadId=${encodeURIComponent(up.uploadId)}&part=${n}`, part, null, (b) => {
          sent.set(n, b);
          report();
        }),
      );
      sent.set(n, part.size);
      up.parts.push({ partNumber: n, etag: res.etag });
      await save(rec);
      report();
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
  } catch (e) {
    if (e.overLimit) {
      // 上限で止まったら送りかけを捨てて、容量を使わないようにする
      await abortUpload(cfg, rec.id, up);
      delete rec.upload;
      await save(rec);
      throw e;
    }
    if (e.status === 404) {
      // 古い途中経過が期限切れ。最初からやり直してもらう
      delete rec.upload;
      await save(rec);
      throw new Error('前回のアップロードの続きが使えなくなっていました。もう一度押すと最初から送ります');
    }
    throw e;
  }
  const parts = [...up.parts].sort((a, b) => a.partNumber - b.partNumber);
  await api(cfg, `mpu/${rec.id}/${file}?step=complete&uploadId=${encodeURIComponent(up.uploadId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parts }),
  });
  delete rec.upload;
  await save(rec);
}

async function abortUpload(cfg, id, up) {
  try {
    await api(cfg, `mpu/${id}/${up.file}?uploadId=${encodeURIComponent(up.uploadId)}`, { method: 'DELETE' });
  } catch {}
}

export async function putThumb(rec) {
  const cfg = getConfig();
  if (!cfg || !rec.thumb) return;
  const blob = await (await fetch(rec.thumb)).blob();
  await retry(() => send(cfg, 'PUT', `obj/${rec.id}/thumb.jpg`, blob, 'image/jpeg'));
}

export async function putMeta(rec) {
  const cfg = getConfig();
  if (!cfg) throw new Error('クラウドの設定がまだです');
  const body = new Blob([JSON.stringify(metaFor(rec))], { type: 'application/json' });
  await retry(() => send(cfg, 'PUT', `obj/${rec.id}/meta.json`, body, 'application/json'));
}

export async function removeCloud(id) {
  const cfg = getConfig();
  if (!cfg) throw new Error('クラウドの設定がまだです');
  await api(cfg, `rec/${id}`, { method: 'DELETE' });
}

export async function listCloud() {
  const cfg = getConfig();
  if (!cfg) return null;
  return api(cfg, 'list');
}

// 共有中の動画についたコメント（録画した本人として読む）
export async function getComments(id) {
  const cfg = getConfig();
  const res = await fetch(`${cfg.url}/v/${id}/comments`, { cache: 'no-store' });
  if (!res.ok) throw new Error('コメントを読み込めませんでした');
  return res.json();
}
export async function deleteComment(id, cid) {
  const cfg = getConfig();
  const res = await fetch(`${cfg.url}/v/${id}/comments/${cid}`, { method: 'DELETE', headers: { Authorization: `Bearer ${cfg.token}` } });
  if (!res.ok) throw new Error('コメントを消せませんでした');
  return res.json();
}

export async function fetchMeta(id) {
  const cfg = getConfig();
  const res = await fetch(`${publicUrl(cfg, id, 'meta.json')}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('meta');
  return res.json();
}
