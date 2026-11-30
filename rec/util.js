import { APP } from './config.js';
// 小物: 時間の表記、トースト、ID
export const $ = (sel, root = document) => root.querySelector(sel);

export function fmtTime(ms, withMs = false) {
  const t = Math.max(0, ms) / 1000;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const base = `${m}:${String(s).padStart(2, '0')}`;
  return withMs ? `${base}.${String(Math.floor((t % 1) * 10))}` : base;
}

export function fmtDate(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 容量の表示（クラウドの料金表と同じく 1GB = 1000MB で数える）
export function fmtSize(bytes) {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))}KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)}MB`;
  return `${(bytes / 1e9).toFixed(2)}GB`;
}

export function newId() {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  // ビジネス用は「l」で始める（個人用の文字には l がないので混ざらない）
  return APP.idPrefix + Array.from(a, (b) => 'abcdefghijkmnopqrstuvwxyz23456789'[b % 33]).join('');
}

let toastTimer;
export function toast(msg, ms = 2600) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

export async function copyText(text, input) {
  try {
    await navigator.clipboard.writeText(text);
    toast('リンクをコピーしました');
  } catch {
    if (input) {
      input.focus();
      input.select();
    }
    toast('選択されたリンクをコピーしてください');
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function safeFilename(s) {
  return (s || 'recording').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
}

export function extFor(mime) {
  return /mp4/.test(mime) ? 'mp4' : 'webm';
}

// バックグラウンドのタブでも止まらないタイマー（メインスレッドのタイマーは裏に回ると間引かれるため）
export function workerTicker(fps, onTick) {
  const src = `let id;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}`;
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const w = new Worker(url);
  w.onmessage = onTick;
  w.postMessage(1000 / fps);
  return () => {
    w.postMessage(0);
    w.terminate();
    URL.revokeObjectURL(url);
  };
}

// MediaRecorder の webm / mp4 は長さ情報が入らないことがあるので、末尾へ飛ばして長さを確定させる
export function fixDuration(video) {
  video.addEventListener(
    'loadedmetadata',
    () => {
      if (video.duration !== Infinity && !Number.isNaN(video.duration)) return;
      const back = () => {
        video.removeEventListener('durationchange', back);
        video.currentTime = 0;
      };
      video.addEventListener('durationchange', back);
      video.currentTime = 1e7;
    },
    { once: true },
  );
}
