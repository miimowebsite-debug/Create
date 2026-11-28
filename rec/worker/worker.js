// ワンテイク用 Cloudflare Worker
// - 見る人: GET /v/<動画ID>/<ファイル>  … 誰でも見られる（動画のシークに必要な Range にも対応）
// - 録る人: /api/...                     … 合言葉（UPLOAD_TOKEN）を知っている人だけがアップロード・削除できる
//
// 必要な設定（Cloudflare のダッシュボードで）:
//   Bindings  → R2 bucket   変数名 BUCKET
//   Variables → Secret      名前 UPLOAD_TOKEN（自分で決めた長い合言葉）

const FILE = /^(video\.(?:mp4|webm)|meta\.json|thumb\.jpg)$/;
const ID = /^[a-z0-9]{6,32}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, PUT, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, ETag',
  'Access-Control-Max-Age': '86400',
};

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
  if (download) h.set('Content-Disposition', `attachment; filename="${id}-${file}"`);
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

  if (action === 'ping' && req.method === 'GET') return json({ ok: true });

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
    return json({ items: list, total: list.reduce((n, i) => n + i.size, 0) });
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
    await env.BUCKET.put(key, req.body, { httpMetadata: { contentType: type } });
    return json({ ok: true });
  }

  // 大きい動画は分割アップロード
  if (action === 'mpu') {
    const uploadId = url.searchParams.get('uploadId');
    if (req.method === 'POST' && url.searchParams.get('step') === 'create') {
      const up = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: type } });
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

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    if (!env.BUCKET) return json({ error: 'no_bucket', message: 'R2 バケットが BUCKET という名前で結び付けられていません' }, 500);

    const m = url.pathname.match(/^\/v\/([a-z0-9]+)\/([a-z0-9.]+)$/);
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!ID.test(m[1]) || !FILE.test(m[2])) return json({ error: 'not_found' }, 404);
      return serve(req, env, m[1], m[2], url.searchParams.has('dl'));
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
