// ワンテイク用 Cloudflare Worker
// - 見る人: GET /v/<動画ID>/<ファイル>  … 誰でも見られる（動画のシークに必要な Range にも対応）
// - 録る人: /api/...                     … 合言葉（UPLOAD_TOKEN）を知っている人だけがアップロード・削除できる
//
// 必要な設定（Cloudflare のダッシュボードで）:
//   Bindings  → R2 bucket   変数名 BUCKET
//   Variables → Secret      名前 UPLOAD_TOKEN（自分で決めた長い合言葉）
//
// 課金を防ぐしくみ:
//   保存量が上限（初期値 9GB。R2 の無料枠 10GB より少し手前）を超えるアップロードは断る。
//   上限を変えたいときは、Variables に LIMIT_GB（例: 9）を入れる。

const FILE = /^(video\.(?:mp4|webm)|meta\.json|thumb\.jpg)$/;
const ID = /^[a-z0-9]{6,32}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, PUT, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Comment-Key',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag',
  'Access-Control-Max-Age': '86400',
};

const GB = 1000 ** 3;
const limitBytes = (env) => {
  const n = Number(env.LIMIT_GB);
  return (Number.isFinite(n) && n > 0 ? Math.min(n, 9.5) : 9) * GB; // 無料枠を超えないよう 9.5GB より上にはできない
};

// 今の保存量（バイト）
async function usedBytes(env) {
  let used = 0;
  let cursor;
  do {
    const page = await env.BUCKET.list({ cursor, limit: 1000 });
    for (const o of page.objects) used += o.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return used;
}

// 追加で size バイト置けるか。置けないなら断りの Response を返す
async function guard(env, size) {
  const limit = limitBytes(env);
  const used = await usedBytes(env);
  if (!Number.isFinite(size) || size < 0) return json({ error: 'need_size' }, 411);
  if (used + size > limit) return json({ error: 'over_limit', used, limit, size }, 507);
  return null;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function sameToken(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function serve(req, env, id, file, download) {
  const key = `${id}/${file}`;
  if (req.method === 'HEAD') {
    const head = await env.BUCKET.head(key);
    if (!head) return new Response(null, { status: 404, headers: CORS });
    const h = new Headers(CORS);
    head.writeHttpMetadata(h);
    h.set('ETag', head.httpEtag);
    h.set('Accept-Ranges', 'bytes');
    h.set('Content-Length', String(head.size));
    return new Response(null, { headers: h });
  }
  const obj = await env.BUCKET.get(key, { range: req.headers, onlyIf: req.headers });
  if (!obj) return json({ error: 'not_found' }, 404);
  const h = new Headers(CORS);
  obj.writeHttpMetadata(h);
  h.set('ETag', obj.httpEtag);
  h.set('Accept-Ranges', 'bytes');
  h.set('Cache-Control', file === 'meta.json' ? 'no-cache' : 'public, max-age=86400');
  if (download) {
    // ?dl=<ファイル名> ならその名前で保存させる（日本語のタイトルも使えるように filename* も付ける）
    const ext = file.split('.').pop();
    let name = download === '1' ? `${id}.${ext}` : download.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 100);
    if (!name.toLowerCase().endsWith(`.${ext}`)) name += `.${ext}`;
    h.set('Content-Disposition', `attachment; filename="${id}.${ext}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
  let status = 200;
  if (req.headers.get('range') && obj.range) {
    const r = obj.range;
    const offset = 'suffix' in r ? obj.size - r.suffix : r.offset ?? 0;
    const length = 'suffix' in r ? r.suffix : r.length ?? obj.size - offset;
    h.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    h.set('Content-Length', String(length));
    status = 206;
  } else {
    h.set('Content-Length', String(obj.size));
  }
  return new Response(obj.body, { status, headers: h });
}

async function api(req, env, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const [, action, id, file] = parts;

  if (action === 'ping' && req.method === 'GET') return json({ ok: true, used: await usedBytes(env), limit: limitBytes(env) });

  // 一覧（録画ごとに合計サイズをまとめる）
  if (action === 'list' && req.method === 'GET') {
    const items = new Map();
    let cursor;
    do {
      const page = await env.BUCKET.list({ cursor, limit: 1000 });
      for (const o of page.objects) {
        const [rid, name] = o.key.split('/');
        const it = items.get(rid) || { id: rid, size: 0, files: [], uploaded: 0 };
        it.size += o.size;
        it.files.push(name);
        it.uploaded = Math.max(it.uploaded, new Date(o.uploaded).getTime());
        items.set(rid, it);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    const list = [...items.values()];
    return json({ items: list, total: list.reduce((n, i) => n + i.size, 0), limit: limitBytes(env) });
  }

  if (!ID.test(id || '')) return json({ error: 'bad_id' }, 400);

  // 録画をまるごと消す
  if (action === 'rec' && req.method === 'DELETE') {
    const page = await env.BUCKET.list({ prefix: `${id}/` });
    const keys = page.objects.map((o) => o.key);
    if (keys.length) await env.BUCKET.delete(keys);
    return json({ deleted: keys.length });
  }

  if (!FILE.test(file || '')) return json({ error: 'bad_file' }, 400);
  const key = `${id}/${file}`;
  const type = req.headers.get('content-type') || 'application/octet-stream';

  // 小さいファイルはそのまま置く
  if (action === 'obj' && req.method === 'PUT') {
    const len = Number(req.headers.get('content-length'));
    const old = await env.BUCKET.head(key); // 上書きなら、元の大きさ分は差し引く
    const refused = await guard(env, len - (old?.size || 0));
    if (refused) return refused;
    await env.BUCKET.put(key, req.body, { httpMetadata: { contentType: type } });
    return json({ ok: true });
  }

  // 大きい動画は分割アップロード
  if (action === 'mpu') {
    const uploadId = url.searchParams.get('uploadId');
    if (req.method === 'POST' && url.searchParams.get('step') === 'create') {
      // これから送る動画の大きさを先に聞き、上限を超えるなら始めさせない
      const refused = await guard(env, Number(url.searchParams.get('size')));
      if (refused) return refused;
      const up = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: type } });
      return json({ uploadId: up.uploadId });
    }
    if (!uploadId) return json({ error: 'no_upload_id' }, 400);
    const up = env.BUCKET.resumeMultipartUpload(key, uploadId);
    if (req.method === 'PUT') {
      const n = Number(url.searchParams.get('part'));
      if (!Number.isInteger(n) || n < 1 || n > 10000) return json({ error: 'bad_part' }, 400);
      // 送りかけの分割は一覧に出ないので、念のためかけらごとにも確かめる
      const refused = await guard(env, Number(req.headers.get('content-length')));
      if (refused) return refused;
      try {
        const part = await up.uploadPart(n, req.body);
        return json(part);
      } catch (e) {
        return json({ error: 'upload_failed', message: String(e.message || e) }, /NoSuchUpload|does not exist/i.test(String(e)) ? 404 : 500);
      }
    }
    if (req.method === 'POST' && url.searchParams.get('step') === 'complete') {
      const { parts } = await req.json();
      try {
        await up.complete(parts);
        return json({ ok: true });
      } catch (e) {
        return json({ error: 'complete_failed', message: String(e.message || e) }, 400);
      }
    }
    if (req.method === 'DELETE') {
      try { await up.abort(); } catch {}
      return json({ ok: true });
    }
  }
  return json({ error: 'not_found' }, 404);
}

/* ---------- コメント ----------
 * 見る人が書けるコメントを <動画ID>/comments.json に入れる。
 * 課金を防ぐため、1本あたりの書き込み回数に上限を設ける（消したコメントも回数に数える）。
 * Workers の Free プランは1日10万回で止まるので、読み込みも無料枠（月1000万回）を超えない。
 */
const MAX_COMMENTS = 500;
const MAX_TEXT = 1000;
const MAX_NAME = 30;

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const publicComments = (list) =>
  list.filter((c) => !c.deleted).map(({ id, name, text, t, at, owner }) => ({ id, name, text, t, at, owner: !!owner }));

async function readComments(env, id) {
  const obj = await env.BUCKET.get(`${id}/comments.json`);
  if (!obj) return { list: [], etag: null };
  return { list: await obj.json(), etag: obj.etag };
}

// 同時に書かれても消し合わないよう、読んだときから変わっていなければ書く（変わっていたら読み直す）
async function updateComments(env, id, change) {
  for (let i = 0; i < 4; i++) {
    const { list, etag } = await readComments(env, id);
    const next = await change(list);
    if (next instanceof Response) return next;
    const ok = await env.BUCKET.put(`${id}/comments.json`, JSON.stringify(next), {
      httpMetadata: { contentType: 'application/json' },
      ...(etag ? { onlyIf: { etagMatches: etag } } : {}),
    });
    if (ok) return json({ comments: publicComments(next) });
  }
  return json({ error: 'busy', message: '混み合っています。もう一度送ってください' }, 409);
}

async function comments(req, env, id, cid, isOwner) {
  const meta = await env.BUCKET.get(`${id}/meta.json`);
  if (!meta) return json({ error: 'not_found' }, 404);
  const m = await meta.json();
  const open = m.comments !== false;

  if (req.method === 'GET') {
    const { list } = await readComments(env, id);
    return new Response(JSON.stringify({ open, comments: publicComments(list) }), {
      headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  if (req.method === 'POST' && !cid) {
    if (!open && !isOwner) return json({ error: 'closed', message: 'この動画はコメントを受け付けていません' }, 403);
    let body;
    try { body = await req.json(); } catch { return json({ error: 'bad_body' }, 400); }
    const text = String(body.text || '').trim().slice(0, MAX_TEXT);
    const name = String(body.name || '').trim().slice(0, MAX_NAME) || '名無し';
    const t = Number.isFinite(body.t) && body.t >= 0 && body.t < 864e5 ? Math.round(body.t) : null;
    const key = String(body.key || '');
    if (!text) return json({ error: 'empty', message: 'コメントを書いてください' }, 400);
    if (key.length < 16 || key.length > 128) return json({ error: 'bad_key' }, 400);
    const keyHash = await sha256(key);
    return updateComments(env, id, (list) => {
      if (list.length >= MAX_COMMENTS) return json({ error: 'full', message: 'この動画のコメントは上限に達しました' }, 429);
      const cidNew = crypto.randomUUID().slice(0, 12);
      return [...list, { id: cidNew, name, text, t, at: Date.now(), keyHash, owner: isOwner || undefined }];
    });
  }

  if (req.method === 'DELETE' && cid) {
    const keyHash = isOwner ? null : await sha256(req.headers.get('x-comment-key') || '');
    return updateComments(env, id, (list) => {
      const c = list.find((x) => x.id === cid && !x.deleted);
      if (!c) return json({ error: 'not_found' }, 404);
      if (!isOwner && c.keyHash !== keyHash) return json({ error: 'forbidden', message: '自分のコメントだけ消せます' }, 403);
      // 中身は消すが、回数の上限に数えるため印だけ残す
      return list.map((x) => (x.id === cid ? { id: x.id, deleted: true } : x));
    });
  }
  return json({ error: 'not_found' }, 404);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    if (!env.BUCKET) return json({ error: 'no_bucket', message: 'R2 バケットが BUCKET という名前で結び付けられていません' }, 500);

    const cm = url.pathname.match(/^\/v\/([a-z0-9]+)\/comments(?:\/([a-z0-9-]+))?$/);
    if (cm && ID.test(cm[1])) {
      const auth = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
      const isOwner = !!env.UPLOAD_TOKEN && sameToken(auth, env.UPLOAD_TOKEN);
      return comments(req, env, cm[1], cm[2], isOwner);
    }

    const m = url.pathname.match(/^\/v\/([a-z0-9]+)\/([a-z0-9.]+)$/);
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!ID.test(m[1]) || !FILE.test(m[2])) return json({ error: 'not_found' }, 404);
      return serve(req, env, m[1], m[2], url.searchParams.has('dl') ? url.searchParams.get('dl') || '1' : null);
    }

    if (url.pathname.startsWith('/api/')) {
      if (!env.UPLOAD_TOKEN) return json({ error: 'no_token', message: 'UPLOAD_TOKEN が設定されていません' }, 500);
      const auth = req.headers.get('authorization') || '';
      if (!sameToken(auth.replace(/^Bearer /, ''), env.UPLOAD_TOKEN)) return json({ error: 'unauthorized' }, 401);
      return api(req, env, url);
    }

    return new Response('ワンテイク', { headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
  },
};
