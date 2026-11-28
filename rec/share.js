// 共有: Supabase Storage（無料枠）の公開バケットに置き、視聴ページのリンクを作る
import { extFor } from './util.js';

const KEY = 'onetake.supabase';
export const BUCKET = 'recordings';
export const FREE_LIMIT = 50 * 1024 * 1024; // Supabase 無料プランの1ファイル上限

export function getConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    return c?.url && c?.key ? c : null;
  } catch {
    return null;
  }
}
export function setConfig(url, key) {
  url = url.trim().replace(/\/+$/, '');
  if (!/^https:\/\//.test(url)) throw new Error('Project URL は https:// から始まるURLを入れてください');
  if (!key.trim()) throw new Error('キーを入れてください');
  localStorage.setItem(KEY, JSON.stringify({ url, key: key.trim() }));
}
export function clearConfig() {
  localStorage.removeItem(KEY);
}

function headers(cfg, extra = {}) {
  return { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, ...extra };
}

async function upload(cfg, path, body, contentType, { upsert = false, onProgress } = {}) {
  const url = `${cfg.url}/storage/v1/object/${BUCKET}/${path}`;
  // fetch では送信の進み具合が取れないので XHR を使う
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [k, v] of Object.entries(headers(cfg, { 'Content-Type': contentType, 'x-upsert': String(upsert), 'cache-control': 'max-age=60' })))
      xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      reject(new Error(explain(xhr.status, xhr.responseText)));
    };
    xhr.onerror = () => reject(new Error('通信できませんでした。Project URL とネット接続を確かめてください'));
    xhr.send(body);
  });
}

function explain(status, text) {
  let msg = '';
  try { msg = JSON.parse(text).message || ''; } catch {}
  if (status === 413 || /maximum allowed size|too large/i.test(msg))
    return 'ファイルが大きすぎます（無料プランは1ファイル50MBまで）。画質を「節約」にするか、短く撮ってください';
  if (/bucket not found/i.test(msg)) return `「${BUCKET}」という名前のバケットが見つかりません。設定手順の2を確かめてください`;
  if (/row-level security|policy|Unauthorized|403/i.test(msg) || status === 401 || status === 403)
    return 'アップロードが許可されていません。設定手順の3（SQL）を実行したか確かめてください';
  return `アップロードに失敗しました（${status} ${msg}）`;
}

export function publicBase(cfg) {
  return `${cfg.url}/storage/v1/object/public/${BUCKET}`;
}

// 視聴ページのURL。supabase.co のプロジェクトなら短い p=、それ以外は u= でURLをそのまま渡す
export function watchUrl(cfg, id) {
  const page = new URL('watch.html', location.href);
  const m = cfg.url.match(/^https:\/\/([a-z0-9]+)\.supabase\.co$/);
  if (m) page.searchParams.set('p', m[1]);
  else page.searchParams.set('u', cfg.url);
  page.searchParams.set('v', id);
  return page.toString();
}

export function metaFor(rec) {
  return {
    v: 1,
    title: rec.title,
    createdAt: rec.createdAt,
    duration: rec.duration,
    width: rec.width,
    height: rec.height,
    file: `video.${extFor(rec.mime)}`,
    mime: rec.mime,
    cues: rec.cues,
  };
}

export async function shareRecording(rec, onProgress) {
  const cfg = getConfig();
  if (!cfg) throw new Error('まだ共有の設定がされていません');
  const ext = extFor(rec.mime);
  await upload(cfg, `${rec.id}/video.${ext}`, rec.blob, rec.mime.split(';')[0], { upsert: true, onProgress });
  if (rec.thumb) {
    const thumb = await (await fetch(rec.thumb)).blob();
    await upload(cfg, `${rec.id}/thumb.jpg`, thumb, 'image/jpeg', { upsert: true });
  }
  await updateMeta(rec);
  return watchUrl(cfg, rec.id);
}

export async function updateMeta(rec) {
  const cfg = getConfig();
  if (!cfg) throw new Error('まだ共有の設定がされていません');
  const body = new Blob([JSON.stringify(metaFor(rec))], { type: 'application/json' });
  await upload(cfg, `${rec.id}/meta.json`, body, 'application/json', { upsert: true });
}

export async function unshare(rec) {
  const cfg = getConfig();
  if (!cfg) throw new Error('まだ共有の設定がされていません');
  const ext = extFor(rec.mime);
  const res = await fetch(`${cfg.url}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: headers(cfg, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: [`${rec.id}/video.${ext}`, `${rec.id}/meta.json`, `${rec.id}/thumb.jpg`] }),
  });
  if (!res.ok) throw new Error(`共有の取り消しに失敗しました（${res.status}）`);
}

export const SETUP_SQL = `-- 共有用バケット「${BUCKET}」へのアップロード・更新・削除を許可する
create policy "onetake upload" on storage.objects
  for insert to anon with check (bucket_id = '${BUCKET}');
create policy "onetake read" on storage.objects
  for select to anon using (bucket_id = '${BUCKET}');
create policy "onetake update" on storage.objects
  for update to anon using (bucket_id = '${BUCKET}');
create policy "onetake delete" on storage.objects
  for delete to anon using (bucket_id = '${BUCKET}');`;
