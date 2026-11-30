// ワンテイク用 Cloudflare Worker
// - 見る人: GET /v/<動画ID>/<ファイル>  … 誰でも見られる（動画のシークに必要な Range にも対応）
// - 録る人: /api/...                     … 合言葉（UPLOAD_TOKEN）を知っている人だけがアップロード・削除できる
//
// 必要な設定（Cloudflare のダッシュボードで）:
//   Bindings  → R2 bucket        変数名 BUCKET
//   Bindings  → D1 database      変数名 DB（回数を数える帳簿。Workers の Free プランなら上限で止まるだけで料金はかからない）
//   Variables → Secret           名前 UPLOAD_TOKEN（自分で決めた長い合言葉）
//
// 課金を防ぐしくみ（R2 で料金がかかりうるのは「保存量」「書き込み系の回数」「読み込み系の回数」の3つだけ）:
//   1. 保存量: 9GB（無料枠 10GB の手前）を超えるアップロードは断る。送りかけの分も数える
//   2. 書き込み系（Class A）: 月 90万回（無料枠 100万回の手前）で止める
//   3. 読み込み系（Class B）: 月 900万回（無料枠 1000万回の手前）で止める
//   R2 への呼び出しはすべて下の「帳簿つきの入口」を通り、呼ぶ前に回数を帳簿へ記入する。
//   帳簿に書けない（D1 がない・止まっている）ときは、安全のため R2 を呼ばない。
//   上限を下げたいときは Variables に LIMIT_GB / A_LIMIT / B_LIMIT を入れる（無料枠より上にはできない）。
//   ※ 削除（DeleteObject）は R2 では無料なので、上限に達していても動画は消せる。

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

/* ---------- 回数の帳簿（D1） ---------- */
class BudgetError extends Error {}
const capped = (v, max, def) => {
  const n = Number(v);
  return Math.min(Number.isFinite(n) && n > 0 ? n : def, max);
};
const limitA = (env) => capped(env.A_LIMIT, 900_000, 900_000);
const limitB = (env) => capped(env.B_LIMIT, 9_000_000, 9_000_000);
const month = () => new Date().toISOString().slice(0, 7); // R2 の請求はUTCの暦月ごと
let schemaReady = false;

async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS usage (month TEXT PRIMARY KEY, a INTEGER NOT NULL DEFAULT 0, b INTEGER NOT NULL DEFAULT 0)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS reserve (upload_id TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS pair (code TEXT PRIMARY KEY, offer TEXT NOT NULL, answer TEXT, at INTEGER NOT NULL)'),
  ]);
  schemaReady = true;
}

// R2 を呼ぶ前に、回数を帳簿へ記入する。上限を超えるなら記入せずに止める
async function spend(env, a, b) {
  if (!env.DB) throw new BudgetError('no_db');
  try {
    await ensureSchema(env);
    const m = month();
    const res = await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO usage (month, a, b) VALUES (?1, 0, 0)').bind(m),
      env.DB.prepare('UPDATE usage SET a = a + ?2, b = b + ?3 WHERE month = ?1 AND a + ?2 <= ?4 AND b + ?3 <= ?5 RETURNING a, b').bind(m, a, b, limitA(env), limitB(env)),
    ]);
    if (!res[1].results.length) throw new BudgetError('over_ops');
  } catch (e) {
    if (e instanceof BudgetError) throw e;
    throw new BudgetError('db_error'); // 帳簿が使えないときも止める
  }
}

async function usageNow(env) {
  try {
    await ensureSchema(env);
    const row = await env.DB.prepare('SELECT a, b FROM usage WHERE month = ?1').bind(month()).first();
    return { a: row?.a || 0, b: row?.b || 0, aLimit: limitA(env), bLimit: limitB(env) };
  } catch {
    return null;
  }
}

// 送りかけの分割アップロードの大きさ（一覧に出ないので帳簿で覚えておく）
async function reservedBytes(env) {
  await ensureSchema(env);
  const since = Date.now() - 8 * 864e5; // R2 は7日で送りかけを捨てる
  const row = await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS s FROM reserve WHERE at > ?1').bind(since).first();
  return row?.s || 0;
}
const reserve = (env, uploadId, size) =>
  env.DB.prepare('INSERT OR REPLACE INTO reserve (upload_id, size, at) VALUES (?1, ?2, ?3)').bind(uploadId, size, Date.now()).run();
const release = (env, uploadId) => env.DB.prepare('DELETE FROM reserve WHERE upload_id = ?1').bind(uploadId).run().catch(() => {});

// R2 への入口。どの呼び出しも、先に帳簿へ記入してから R2 を呼ぶ
function meteredBucket(env) {
  const b = env.BUCKET;
  return {
    get: async (key, opts) => (await spend(env, 0, 1), b.get(key, opts)),
    head: async (key) => (await spend(env, 0, 1), b.head(key)),
    put: async (key, value, opts) => (await spend(env, 1, 0), b.put(key, value, opts)),
    list: async (opts) => (await spend(env, 1, 0), b.list(opts)),
    delete: (keys) => b.delete(keys), // 削除は無料
    createMultipartUpload: async (key, opts) => (await spend(env, 1, 0), b.createMultipartUpload(key, opts)),
    resumeMultipartUpload(key, uploadId) {
      const up = b.resumeMultipartUpload(key, uploadId);
      return {
        uploadPart: async (n, body) => (await spend(env, 1, 0), up.uploadPart(n, body)),
        complete: async (parts) => (await spend(env, 1, 0), up.complete(parts)),
        abort: async () => (await spend(env, 1, 0), up.abort()),
      };
    },
  };
}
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
  const used = (await usedBytes(env)) + (await reservedBytes(env));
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

  // スマホをカメラにする: パソコン側が接続の申し込み（offer）を置き、合言葉の短いコードを受け取る
  if (action === 'pair') return pairOwner(req, env, id);

  if (action === 'ping' && req.method === 'GET')
    return json({ ok: true, used: await usedBytes(env), limit: limitBytes(env), ops: await usageNow(env) });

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
    return json({ items: list, total: list.reduce((n, i) => n + i.size, 0), limit: limitBytes(env), ops: await usageNow(env) });
  }

  if (!ID.test(id || '')) return json({ error: 'bad_id' }, 400);

  // 録画をまるごと消す
  if (action === 'rec' && req.method === 'DELETE') {
    // 一覧を読む（回数に数えられる）と上限のときに消せなくなるので、決まったファイル名で直接消す（削除は無料）
    const keys = ['video.mp4', 'video.webm', 'meta.json', 'thumb.jpg', 'comments.json'].map((f) => `${id}/${f}`);
    await env.BUCKET.delete(keys);
    return json({ deleted: true });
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
      const size = Number(url.searchParams.get('size'));
      const refused = await guard(env, size);
      if (refused) return refused;
      const up = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: type } });
      await reserve(env, up.uploadId, size); // 送り終わるまで、この大きさを使用中として数える
      return json({ uploadId: up.uploadId });
    }
    if (!uploadId) return json({ error: 'no_upload_id' }, 400);
    const up = env.BUCKET.resumeMultipartUpload(key, uploadId);
    if (req.method === 'PUT') {
      const n = Number(url.searchParams.get('part'));
      if (!Number.isInteger(n) || n < 1 || n > 10000) return json({ error: 'bad_part' }, 400);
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
        await release(env, uploadId);
        return json({ ok: true });
      } catch (e) {
        return json({ error: 'complete_failed', message: String(e.message || e) }, 400);
      }
    }
    if (req.method === 'DELETE') {
      try { await up.abort(); } catch {}
      await release(env, uploadId);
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

/* ---------- スマホをカメラにする（WebRTC の接続の受け渡し） ----------
 * 映像そのものはスマホとパソコンの間で直接やりとりし、Worker は接続の手続き（数KBの文字）を
 * D1 に一時的に置くだけ。R2 は使わないので料金はかからない。15分で期限切れ。
 */
const PAIR_TTL = 15 * 60 * 1000;
const PAIR_CODE = /^[a-z2-9]{8}$/;
const MAX_SDP = 30000;

function newCode() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const a = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(a, (b) => abc[b % abc.length]).join('');
}

async function pairOwner(req, env, code) {
  await ensureSchema(env);
  if (req.method === 'POST' && !code) {
    const body = await req.json().catch(() => ({}));
    const offer = String(body.offer || '');
    if (!offer || offer.length > MAX_SDP) return json({ error: 'bad_offer' }, 400);
    await env.DB.prepare('DELETE FROM pair WHERE at < ?1').bind(Date.now() - PAIR_TTL).run();
    const c = newCode();
    await env.DB.prepare('INSERT INTO pair (code, offer, at) VALUES (?1, ?2, ?3)').bind(c, offer, Date.now()).run();
    return json({ code: c, expiresIn: PAIR_TTL });
  }
  if (!PAIR_CODE.test(code || '')) return json({ error: 'bad_code' }, 400);
  if (req.method === 'GET') {
    const row = await env.DB.prepare('SELECT answer, at FROM pair WHERE code = ?1').bind(code).first();
    if (!row || row.at < Date.now() - PAIR_TTL) return json({ error: 'expired' }, 404);
    return json({ answer: row.answer || null });
  }
  if (req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM pair WHERE code = ?1').bind(code).run();
    return json({ ok: true });
  }
  return json({ error: 'not_found' }, 404);
}

// スマホ側（合言葉は持たない。コードを知っていることが鍵）
async function pairPhone(req, env, code) {
  if (!PAIR_CODE.test(code)) return json({ error: 'bad_code' }, 400);
  await ensureSchema(env);
  const row = await env.DB.prepare('SELECT offer, answer, at FROM pair WHERE code = ?1').bind(code).first();
  if (!row || row.at < Date.now() - PAIR_TTL) return json({ error: 'expired', message: 'このコードは期限切れです。パソコンで新しいQRコードを出してください' }, 404);
  if (req.method === 'GET') return json({ offer: row.offer, used: !!row.answer });
  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    const answer = String(body.answer || '');
    if (!answer || answer.length > MAX_SDP) return json({ error: 'bad_answer' }, 400);
    const res = await env.DB.prepare('UPDATE pair SET answer = ?2 WHERE code = ?1 AND answer IS NULL').bind(code, answer).run();
    if (!res.meta?.changes) return json({ error: 'used', message: 'このコードはもう使われています。パソコンで新しいQRコードを出してください' }, 409);
    return json({ ok: true });
  }
  return json({ error: 'not_found' }, 404);
}

const BUDGET_MESSAGE = {
  over_ops: '今月の無料枠に近づいたため、来月1日（日本時間 午前9時）まで止めています。料金はかかりません',
  no_db: 'Worker に D1 データベースが DB という名前で結び付けられていません（設定手順の5）。安全のため止めています',
  db_error: '回数の帳簿（D1）が使えないため、安全のため止めています。しばらくしてからもう一度お試しください',
};

export default {
  async fetch(req, rawEnv) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!rawEnv.BUCKET) return json({ error: 'no_bucket', message: 'R2 バケットが BUCKET という名前で結び付けられていません' }, 500);
    // ここから先の R2 の呼び出しは、すべて帳簿つきの入口を通る
    const env = { ...rawEnv, BUCKET: meteredBucket(rawEnv) };
    try {
      return await route(req, env);
    } catch (e) {
      if (e instanceof BudgetError) return json({ error: 'budget', reason: e.message, message: BUDGET_MESSAGE[e.message] }, 503);
      return json({ error: 'server', message: String(e?.message || e) }, 500);
    }
  },
};

async function route(req, env) {
    const url = new URL(req.url);

    const pm = url.pathname.match(/^\/p\/([a-z0-9]+)$/);
    if (pm) {
      if (!env.DB) throw new BudgetError('no_db');
      return pairPhone(req, env, pm[1]);
    }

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
}
