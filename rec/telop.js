import { k } from './config.js';
// テロップ（字幕）: プレーヤーへの重ね表示、SRT 書き出し、テロップ焼き込み書き出し
import { workerTicker } from './util.js';

// 表示時間が重なっているときは、あとから始まるテロップを優先する
export function cueAt(cues, ms) {
  let hit = null;
  for (const c of cues) if (ms >= c.start && ms <= c.end && (!hit || c.start >= hit.start)) hit = c;
  return hit;
}

// 長いフレーズは読みやすい長さに区切り、時間を文字数で按分する
export function splitCue(start, end, text, max = 28) {
  text = text.trim();
  if (!text) return [];
  if (text.length <= max) return [{ start, end, text }];
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    // 読点・句点・空白で切れるならそこで切る
    let cut = -1;
    for (let i = max; i >= Math.floor(max * 0.5); i--) {
      if ('、。，．,. ！？!?　'.includes(rest[i - 1])) { cut = i; break; }
    }
    if (cut < 0) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  const total = parts.reduce((n, p) => n + p.length, 0);
  let t = start;
  return parts.map((p) => {
    const d = ((end - start) * p.length) / total;
    const cue = { start: Math.round(t), end: Math.round(t + d), text: p };
    t += d;
    return cue;
  });
}

// テロップの表示・非表示（見る人ごとにこのブラウザで覚える）
const TELOP_KEY = k('telop');
function telopPref() {
  try { return localStorage.getItem(TELOP_KEY) !== 'off'; } catch { return true; }
}
function saveTelopPref(on) {
  try { localStorage.setItem(TELOP_KEY, on ? 'on' : 'off'); } catch {}
}

// <div class="player"><video/><div class="telop"/><button class="cc"/></div> を作って字幕を同期させる
export function mountPlayer(container, { src, cues, poster, crossOrigin, onTime }) {
  container.innerHTML = '';
  container.classList.add('player');
  const video = document.createElement('video');
  if (crossOrigin) video.crossOrigin = 'anonymous';
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  if (poster) video.poster = poster;
  video.src = src;
  const telop = document.createElement('div');
  telop.className = 'telop';
  telop.setAttribute('aria-live', 'off');
  const cc = document.createElement('button');
  cc.type = 'button';
  cc.className = 'cc';
  container.append(video, telop, cc);

  const setTelop = (on, remember) => {
    container.classList.toggle('no-telop', !on);
    cc.setAttribute('aria-pressed', String(on));
    cc.textContent = '字幕';
    cc.title = on ? 'テロップを消す（C キー）' : 'テロップを出す（C キー）';
    if (remember) saveTelopPref(on);
  };
  const toggle = () => setTelop(container.classList.contains('no-telop'), true);
  cc.addEventListener('click', toggle);
  setTelop(telopPref(), false);
  cc.hidden = !cues.length;
  container.addEventListener('keydown', (e) => {
    if ((e.key === 'c' || e.key === 'C') && !e.metaKey && !e.ctrlKey && e.target.tagName !== 'TEXTAREA') toggle();
  });

  let list = cues;
  let raf = 0;
  const update = () => {
    const ms = video.currentTime * 1000;
    const c = cueAt(list, ms);
    const text = c ? c.text : '';
    if (telop.textContent !== text) telop.textContent = text;
    onTime?.(ms, c);
  };
  const loop = () => {
    update();
    raf = video.paused ? 0 : requestAnimationFrame(loop);
  };
  container.classList.add('is-paused');
  video.addEventListener('play', () => {
    container.classList.remove('is-paused');
    if (!raf) loop();
  });
  video.addEventListener('pause', () => container.classList.add('is-paused'));
  video.addEventListener('seeked', update);
  video.addEventListener('timeupdate', update);
  return {
    video,
    setCues(c) { list = c; cc.hidden = !c.length; update(); },
    seek(ms) { video.currentTime = ms / 1000; update(); },
  };
}

function srtTime(ms) {
  const p = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');
  return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}
export function toSRT(cues) {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

// キャンバス上にプレーヤーと同じ縁取りテロップを描く
export function drawTelop(ctx, w, h, text) {
  if (!text) return;
  const size = Math.round(Math.min(w * 0.038, h * 0.07));
  ctx.save();
  ctx.font = `900 ${size}px 'Noto Sans JP', 'Hiragino Sans', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  const lines = wrap(ctx, text, w * 0.88);
  const lh = size * 1.35;
  let y = h * 0.87 - (lines.length - 1) * lh;
  for (const line of lines) {
    ctx.lineWidth = size * 0.22;
    ctx.strokeStyle = '#111';
    ctx.strokeText(line, w / 2, y);
    ctx.fillStyle = '#fff';
    ctx.fillText(line, w / 2, y);
    y += lh;
  }
  ctx.restore();
}
function wrap(ctx, text, maxW) {
  const lines = [];
  let cur = '';
  for (const ch of text) {
    if (ctx.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; } else cur += ch;
  }
  if (cur) lines.push(cur);
  return lines;
}

// 動画を等速で再生しながらテロップを描き込み、もう一度録画する（動画の長さぶん時間がかかる）
// source は Blob（この端末の動画）か URL（クラウドの動画）
export async function burnIn(source, cues, { mimeType, bitrate, onProgress, signal }) {
  const video = document.createElement('video');
  const isBlob = source instanceof Blob;
  if (!isBlob) video.crossOrigin = 'anonymous';
  video.src = isBlob ? URL.createObjectURL(source) : source;
  video.playsInline = true;
  await new Promise((r, j) => { video.onloadedmetadata = r; video.onerror = () => j(new Error('動画を読み込めません')); });
  const w = video.videoWidth, h = video.videoHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');

  const ac = new AudioContext();
  const srcNode = ac.createMediaElementSource(video);
  const dest = ac.createMediaStreamDestination();
  srcNode.connect(dest); // スピーカーには流さない

  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => (rec.onstop = r));

  const draw = () => {
    ctx.drawImage(video, 0, 0, w, h);
    const c = cueAt(cues, video.currentTime * 1000);
    drawTelop(ctx, w, h, c?.text);
  };
  draw();
  rec.start(1000);
  const stopTick = workerTicker(30, () => {
    draw();
    if (video.duration && isFinite(video.duration)) onProgress?.(video.currentTime / video.duration);
  });
  const abort = () => video.pause() || finish();
  signal?.addEventListener('abort', abort);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    stopTick();
    if (rec.state !== 'inactive') rec.stop();
  };
  video.onended = finish;
  await ac.resume();
  await video.play();
  await done;
  ac.close();
  if (isBlob) URL.revokeObjectURL(video.src);
  if (signal?.aborted) throw new DOMException('中止しました', 'AbortError');
  return new Blob(chunks, { type: mimeType });
}
