import { APP, k } from './config.js';
// YouTube に「非公開」で保管する
// Google のログイン画面で許可をもらい（Google Identity Services）、YouTube Data API で直接アップロードする。
// サーバーは使わない。許可は1時間有効で、ブラウザのメモリにだけ置く。
import { toSRT } from './telop.js';

const KEY = k('youtube');
const SCOPE = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl';
const CHUNK = 8 * 1024 * 1024; // 256KB の倍数にする決まり

export function getClientId() {
  try {
    return localStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
}
export function setClientId(id) {
  id = String(id || '').trim();
  if (id && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error('クライアント ID は「〜.apps.googleusercontent.com」で終わる文字です');
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {}
}

let gis;
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google); // 読み込み済み
  gis ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve(window.google);
    s.onerror = () => reject(new Error('Google のログイン画面を読み込めませんでした'));
    document.head.append(s);
  });
  return gis;
}

let token = null; // { value, until }
// ボタンを押した直後に呼ぶこと（ポップアップを開くため）
export async function signIn() {
  if (token && token.until > Date.now() + 60_000) return token.value;
  const clientId = getClientId();
  if (!clientId) throw new Error('先に「クラウドの設定」で YouTube のクライアント ID を入れてください');
  const google = await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      // 個人用とビジネス用で YouTube のアカウントが違うので、毎回アカウントを選んでもらう
      prompt: 'select_account',
      callback: (res) => {
        if (res.error) return reject(new Error(res.error === 'access_denied' ? 'YouTube への保管が許可されませんでした' : `Google の許可でエラーが出ました（${res.error}）`));
        if (!google.accounts.oauth2.hasGrantedAllScopes(res, ...SCOPE.split(' '))) return reject(new Error('必要な許可（YouTube へのアップロード）にチェックが入っていませんでした'));
        token = { value: res.access_token, until: Date.now() + (Number(res.expires_in) || 3600) * 1000 };
        resolve(token.value);
      },
      error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? 'Google の画面が閉じられました' : 'Google の画面を開けませんでした（ポップアップを許可してください）')),
    });
    client.requestAccessToken();
  });
}

function xhr(method, url, { headers = {}, body, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    if (onProgress) x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded);
    x.onload = () => resolve(x);
    x.onerror = () => reject(Object.assign(new Error('通信が切れました'), { network: true }));
    x.send(body ?? null);
  });
}

function apiError(x) {
  let msg = '';
  try {
    const e = JSON.parse(x.responseText).error;
    msg = e?.errors?.[0]?.reason || e?.message || '';
  } catch {}
  if (/quotaExceeded|uploadLimitExceeded/.test(msg)) return new Error('今日の YouTube へのアップロード回数の上限に達しました。明日もう一度お試しください');
  if (x.status === 401) return new Error('Google の許可の期限が切れました。もう一度ボタンを押してください');
  if (/youtubeSignupRequired/.test(msg)) return new Error('この Google アカウントには YouTube チャンネルがありません。YouTube でチャンネルを作ってからお試しください');
  return new Error(`YouTube へのアップロードに失敗しました（${x.status} ${msg}）`);
}

/**
 * 動画を非公開でアップロードし、テロップがあれば字幕として付ける。
 * 戻り値: { id, url }
 */
export async function uploadPrivate(rec, blob, { onProgress, onStage } = {}) {
  const access = await signIn();
  const auth = { Authorization: `Bearer ${access}` };
  const total = blob.size;
  const type = blob.type && blob.type.startsWith('video/') ? blob.type.split(';')[0] : 'video/mp4';

  onStage?.('YouTube に送っています');
  const init = await xhr('POST', 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(total), 'X-Upload-Content-Type': type },
    body: JSON.stringify({
      snippet: {
        title: (rec.title || '録画').slice(0, 100),
        description: `${APP.name} で録画（${new Date(rec.createdAt).toLocaleString('ja-JP')}）`,
        categoryId: '22',
      },
      status: { privacyStatus: 'private', selfDeclaredMadeForKids: false },
    }),
  });
  if (init.status !== 200) throw apiError(init);
  const session = init.getResponseHeader('Location');
  if (!session) throw new Error('YouTube へのアップロードを始められませんでした');

  // 分割して送る（途中で切れたら、届いたところから送り直す）
  let offset = 0;
  let video = null;
  let failures = 0;
  while (!video) {
    const end = Math.min(total, offset + CHUNK);
    let x;
    try {
      x = await xhr('PUT', session, {
        headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${total}` },
        body: blob.slice(offset, end),
        onProgress: (n) => onProgress?.((offset + n) / total),
      });
    } catch (e) {
      if (++failures > 5) throw e;
      await new Promise((r) => setTimeout(r, 2000 * failures));
      // どこまで届いたか聞き直す
      const q = await xhr('PUT', session, { headers: { 'Content-Range': `bytes */${total}` } }).catch(() => null);
      const range = q?.getResponseHeader('Range');
      offset = range ? Number(range.split('-')[1]) + 1 : offset;
      continue;
    }
    if (x.status === 200 || x.status === 201) {
      video = JSON.parse(x.responseText);
    } else if (x.status === 308) {
      const range = x.getResponseHeader('Range');
      offset = range ? Number(range.split('-')[1]) + 1 : end;
      failures = 0;
    } else if (x.status >= 500 && ++failures <= 5) {
      await new Promise((r) => setTimeout(r, 2000 * failures));
    } else {
      throw apiError(x);
    }
  }
  onProgress?.(1);

  // テロップを字幕として付ける（失敗しても動画の保管は成功扱い）
  let captions = false;
  const cues = (rec.cues || []).filter((c) => c.text.trim());
  if (cues.length) {
    onStage?.('字幕を付けています');
    const boundary = 'onetake' + Math.random().toString(36).slice(2);
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ snippet: { videoId: video.id, language: 'ja', name: '日本語' } }) +
      `\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n` +
      toSRT(cues) +
      `\r\n--${boundary}--`;
    const c = await xhr('POST', 'https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart', {
      headers: { ...auth, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }).catch(() => null);
    captions = !!c && c.status >= 200 && c.status < 300;
  }
  return { id: video.id, url: `https://youtu.be/${video.id}`, studio: `https://studio.youtube.com/video/${video.id}/edit`, captions };
}
