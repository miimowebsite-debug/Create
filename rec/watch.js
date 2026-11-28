// 視聴ページ: ?p=<supabaseプロジェクト>&v=<動画ID> から動画とテロップを読み込んで再生する
import { $, fmtTime, fmtDate, fixDuration } from './util.js';
import { mountPlayer } from './telop.js';
import { BUCKET } from './share.js';

const view = $('#view');
const q = new URLSearchParams(location.search);
const id = q.get('v') || '';
let origin = '';
if (/^[a-z0-9]+$/.test(q.get('p') || '')) origin = `https://${q.get('p')}.supabase.co`;
else if (/^https:\/\/[^/]+$/.test(q.get('u') || '')) origin = q.get('u');

function fail(msg) {
  view.innerHTML = '';
  const p = document.createElement('div');
  p.className = 'empty';
  p.textContent = msg;
  view.append(p);
}

async function main() {
  if (!origin || !/^[a-z0-9]+$/.test(id)) return fail('リンクが正しくありません。送ってもらったリンクをもう一度確かめてください。');
  const base = `${origin}/storage/v1/object/public/${BUCKET}/${id}`;
  let meta;
  try {
    const res = await fetch(`${base}/meta.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    meta = await res.json();
  } catch {
    return fail('この動画は見つかりませんでした。共有が終わったか、削除された可能性があります。');
  }
  const file = /^video\.(mp4|webm)$/.test(meta.file) ? meta.file : 'video.webm';
  const title = String(meta.title || '録画');
  document.title = title;
  const cues = Array.isArray(meta.cues)
    ? meta.cues.filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end)).map((c) => ({ start: c.start, end: c.end, text: String(c.text || '') }))
    : [];

  view.innerHTML = `
    <div class="detail">
      <div class="detail-main">
        <div class="watch-head"><h1 id="w-title"></h1><span class="note" id="w-meta"></span></div>
        <div id="player"></div>
        <div class="toolbar">
          <div class="speed" role="group" aria-label="再生速度">
            <button class="btn btn-sm" data-r="1" aria-pressed="true" type="button">1x</button>
            <button class="btn btn-sm" data-r="1.25" aria-pressed="false" type="button">1.25x</button>
            <button class="btn btn-sm" data-r="1.5" aria-pressed="false" type="button">1.5x</button>
            <button class="btn btn-sm" data-r="2" aria-pressed="false" type="button">2x</button>
          </div>
          <label class="switch" style="gap:8px"><input type="checkbox" id="telop-on" checked>テロップ</label>
        </div>
      </div>
      <aside class="side" ${cues.length ? '' : 'hidden'}>
        <div class="box transcript">
          <h3>文字起こし</h3>
          <div class="cues" id="cues"></div>
        </div>
      </aside>
    </div>
    <footer class="watch-foot">ワンテイクで録画されました</footer>`;
  $('#w-title').textContent = title;
  $('#w-meta').textContent = [meta.createdAt ? fmtDate(meta.createdAt) : '', meta.duration ? fmtTime(meta.duration) : ''].filter(Boolean).join('・');

  const list = $('#cues');
  const rows = cues.map((c) => {
    const row = document.createElement('div');
    row.className = 'cue';
    const t = document.createElement('button');
    t.className = 'cue-time';
    t.type = 'button';
    t.textContent = fmtTime(c.start);
    const p = document.createElement('p');
    p.textContent = c.text;
    row.append(t, p);
    row.addEventListener('click', () => {
      player.seek(c.start + 1);
      player.video.play().catch(() => {});
    });
    list.append(row);
    return row;
  });
  let active = null;
  const player = mountPlayer($('#player'), {
    src: `${base}/${file}`,
    cues,
    poster: `${base}/thumb.jpg`,
    onTime: (ms, c) => {
      const row = c ? rows[cues.indexOf(c)] : null;
      if (row === active) return;
      active?.classList.remove('active');
      row?.classList.add('active');
      active = row;
    },
  });
  fixDuration(player.video);
  player.video.addEventListener('error', () => fail('動画を再生できませんでした。別のブラウザ（Chrome など）で開いてみてください。'));
  $('#telop-on').addEventListener('change', (e) => player.setTelop(e.target.checked));
  for (const b of document.querySelectorAll('.speed button')) {
    b.addEventListener('click', () => {
      player.video.playbackRate = Number(b.dataset.r);
      for (const o of document.querySelectorAll('.speed button')) o.setAttribute('aria-pressed', String(o === b));
    });
  }
}
main();
