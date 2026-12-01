import { APP, k } from './config.js';
// 視聴ページ: ?w=<Worker のホスト>&v=<動画ID> から動画・テロップ・コメントを読み込む
import { $, fmtTime, fmtDate, fixDuration, toast, copyText } from './util.js';
import { mountPlayer } from './telop.js';
import { getConfig } from './cloud.js';

const view = $('#view');
const q = new URLSearchParams(location.search);
const id = q.get('v') || '';
const host = q.get('w') || '';
const origin = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host}` : '';
const base = `${origin}/v/${id}`;

// 録画した本人がこのブラウザで開いたときは、どのコメントも消せる・「投稿者」として書ける
const cfg = getConfig();
const ownerToken = cfg && new URL(cfg.url).host === host ? cfg.token : null;

const NAME_KEY = k('viewerName');
const KEY_KEY = k('viewerKey');
const MINE_KEY = k('myComments');
const ls = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
function viewerKey() {
  let k = ls.get(KEY_KEY, '');
  if (!k) {
    const a = new Uint8Array(24);
    crypto.getRandomValues(a);
    k = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
    ls.set(KEY_KEY, k);
  }
  return k;
}
const mine = () => new Set(JSON.parse(ls.get(MINE_KEY, '[]')));
function addMine(cid) {
  const s = mine();
  s.add(cid);
  ls.set(MINE_KEY, JSON.stringify([...s].slice(-500)));
}

document.getElementById('copy-link').addEventListener('click', () => copyText(location.href));

function fail(msg) {
  view.innerHTML = '';
  const p = document.createElement('div');
  p.className = 'empty';
  p.textContent = msg;
  view.append(p);
}

function avatarColor(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h} 24% 56%)`; // くすみカラー
}
function avatar(name) {
  const a = document.createElement('span');
  a.className = 'avatar';
  a.textContent = [...(name || '?')][0];
  a.style.setProperty('--av', avatarColor(name || '?'));
  a.setAttribute('aria-hidden', 'true');
  return a;
}
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'たった今';
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  if (s < 86400) return `${Math.floor(s / 3600)}時間前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}日前`;
  return fmtDate(ts).slice(0, 10);
}

async function main() {
  if (!origin || !/^[a-z0-9]+$/.test(id)) return fail('リンクが正しくありません。送ってもらったリンクをもう一度確かめてください。');
  let meta;
  try {
    const res = await fetch(`${base}/meta.json?t=${Date.now()}`, { cache: 'no-store' });
    if (res.status === 503) {
      // 録画した人のクラウドが今月の無料枠の上限に近いとき
      return fail('この動画は、いまは一時的に見られません。来月になると見られるようになります。');
    }
    if (!res.ok) throw new Error(res.status);
    meta = await res.json();
  } catch {
    return fail('この動画は見つかりませんでした。共有が終わったか、削除された可能性があります。');
  }
  if (meta.youtube) return fail('この動画は公開を終了しました。');
  const file = /^video\.(mp4|webm)$/.test(meta.file) ? meta.file : 'video.mp4';
  const title = String(meta.title || '録画');
  const author = String(meta.author || '').slice(0, 30);
  document.title = title;
  const cues = Array.isArray(meta.cues)
    ? meta.cues.filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end)).map((c) => ({ start: c.start, end: c.end, text: String(c.text || '') }))
    : [];

  view.innerHTML = `
    <div class="watch">
      <section class="watch-main">
        <div class="watch-head">
          <h1 id="w-title"></h1>
          <div class="byline" id="byline"></div>
        </div>
        <div id="player"></div>
        <div class="markers" id="markers" aria-label="コメントのある場面"></div>
        <div class="watch-tools">
          <div class="speed" role="group" aria-label="再生速度">
            <button class="btn btn-sm" data-r="1" aria-pressed="true" type="button">1x</button>
            <button class="btn btn-sm" data-r="1.25" aria-pressed="false" type="button">1.25x</button>
            <button class="btn btn-sm" data-r="1.5" aria-pressed="false" type="button">1.5x</button>
            <button class="btn btn-sm" data-r="2" aria-pressed="false" type="button">2x</button>
          </div>
        </div>
      </section>
      <aside class="side-card">
        <div class="tabs" role="tablist">
          <button role="tab" id="tab-c" aria-selected="true" aria-controls="panel-c" type="button">コメント</button>
          <button role="tab" id="tab-t" aria-selected="false" aria-controls="panel-t" type="button">文字起こし</button>
        </div>
        <div class="tab-panel" id="panel-c" role="tabpanel" aria-labelledby="tab-c">
          <form class="composer" id="composer">
            <textarea id="c-text" maxlength="1000" placeholder="コメントを書く…" aria-label="コメント"></textarea>
            <div class="composer-row">
              <input type="text" id="c-name" maxlength="30" placeholder="お名前（任意）" aria-label="名前">
              <label class="at-chip"><input type="checkbox" id="c-at" checked><span id="c-at-label">0:00 の場面に</span></label>
              <button class="btn btn-sm btn-primary" id="c-send" type="submit">送る</button>
            </div>
          </form>
          <div class="comment-list" id="comments"><p class="quiet">読み込んでいます…</p></div>
        </div>
        <div class="tab-panel" id="panel-t" role="tabpanel" aria-labelledby="tab-t" hidden>
          <div class="cues transcript" id="cues"></div>
        </div>
      </aside>
    </div>
    <footer class="watch-foot"><span class="dot"></span>${APP.name}</footer>`;

  $('#w-title').textContent = title;
  const byline = $('#byline');
  if (author) {
    const a = document.createElement('span');
    a.className = 'author';
    a.append(avatar(author), document.createTextNode(author));
    byline.append(a);
  }
  for (const t of [meta.createdAt ? fmtDate(meta.createdAt) : '', meta.duration ? fmtTime(meta.duration) : '']) {
    if (!t) continue;
    const s = document.createElement('span');
    s.className = 'meta';
    s.textContent = t;
    byline.append(s);
  }
  const countEl = document.createElement('span');
  countEl.className = 'meta';
  byline.append(countEl);

  // タブ
  const tabs = [
    [$('#tab-c'), $('#panel-c')],
    [$('#tab-t'), $('#panel-t')],
  ];
  for (const [btn] of tabs)
    btn.addEventListener('click', () => {
      for (const [b, p] of tabs) {
        b.setAttribute('aria-selected', String(b === btn));
        p.hidden = b !== btn;
      }
    });

  // 文字起こし
  const list = $('#cues');
  if (!cues.length) list.innerHTML = '<p class="quiet">文字起こしはありません</p>';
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
    row.addEventListener('click', () => jump(c.start));
    list.append(row);
    return row;
  });

  let active = null;
  const player = mountPlayer($('#player'), {
    src: `${base}/${file}`,
    cues,
    poster: `${base}/thumb.jpg`,
    // 見るだけなので「よそのサイトから安全に読み込むモード」は使わない（iPhone の Safari で再生できなくなることがあるため）
    onTime: (ms, c) => {
      $('#c-at-label').textContent = `${fmtTime(ms)} の場面に`;
      const row = c ? rows[cues.indexOf(c)] : null;
      if (row === active) return;
      active?.classList.remove('active');
      row?.classList.add('active');
      active = row;
    },
  });
  fixDuration(player.video);
  // 再生できないときは、ダウンロードして見られるようにする
  player.video.addEventListener('error', () => {
    if (document.querySelector('.play-fallback')) return;
    const box = document.createElement('div');
    box.className = 'play-fallback';
    const p = document.createElement('p');
    p.textContent = 'このブラウザでは動画を再生できませんでした。ダウンロードすると、スマホの写真アプリなどで見られます。';
    const a = document.createElement('a');
    a.className = 'btn btn-primary';
    a.href = `${base}/${file}?dl=${encodeURIComponent(title.slice(0, 60) + '.' + file.split('.').pop())}`;
    a.textContent = '動画をダウンロードして見る';
    box.append(p, a);
    $('#player').after(box);
  });
  player.video.addEventListener('durationchange', () => drawMarkers());
  function jump(ms) {
    player.seek(ms + 1);
    player.video.play().catch(() => {});
  }
  for (const b of document.querySelectorAll('.speed button')) {
    b.addEventListener('click', () => {
      player.video.playbackRate = Number(b.dataset.r);
      for (const o of document.querySelectorAll('.speed button')) o.setAttribute('aria-pressed', String(o === b));
    });
  }

  /* ---------- コメント ---------- */
  let comments = [];
  let open = true;
  const listEl = $('#comments');
  const nameInput = $('#c-name');
  nameInput.value = ls.get(NAME_KEY, ownerToken ? cfg.author || '' : '');

  function setCount() {
    countEl.textContent = comments.length ? `コメント ${comments.length}件` : '';
    $('#tab-c').textContent = comments.length ? `コメント（${comments.length}）` : 'コメント';
  }
  function drawMarkers() {
    const box = $('#markers');
    box.innerHTML = '';
    const dur = isFinite(player.video.duration) && player.video.duration > 0 ? player.video.duration * 1000 : meta.duration;
    if (!dur) return;
    for (const c of comments) {
      if (c.t == null) continue;
      const m = document.createElement('button');
      m.type = 'button';
      m.className = 'marker';
      m.style.left = `${Math.min(100, (c.t / dur) * 100)}%`;
      m.title = `${fmtTime(c.t)} ${c.name}: ${c.text.slice(0, 40)}`;
      m.setAttribute('aria-label', `${fmtTime(c.t)} のコメントへ`);
      m.addEventListener('click', () => {
        jump(c.t);
        const el = listEl.querySelector(`[data-cid="${c.id}"]`);
        el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        el?.classList.remove('flash');
        void el?.offsetWidth;
        el?.classList.add('flash');
      });
      box.append(m);
    }
  }
  function drawComments() {
    listEl.innerHTML = '';
    if (!comments.length) {
      const p = document.createElement('p');
      p.className = 'quiet';
      p.textContent = open ? 'まだコメントはありません。最初のコメントを書いてみましょう' : 'コメントはありません';
      listEl.append(p);
    }
    const my = mine();
    // 新しいものが上
    for (const c of [...comments].reverse()) {
      const item = document.createElement('div');
      item.className = 'comment';
      item.dataset.cid = c.id;
      const body = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'comment-head';
      const b = document.createElement('b');
      b.textContent = c.name;
      head.append(b);
      if (c.owner) {
        const o = document.createElement('span');
        o.className = 'owner-tag';
        o.textContent = '投稿者';
        head.append(o);
      }
      if (c.t != null) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'time-chip';
        chip.textContent = fmtTime(c.t);
        chip.addEventListener('click', () => jump(c.t));
        head.append(chip);
      }
      const when = document.createElement('span');
      when.textContent = ago(c.at);
      when.title = fmtDate(c.at);
      head.append(when);
      if (ownerToken || my.has(c.id)) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del';
        del.textContent = '消す';
        del.addEventListener('click', () => removeComment(c.id, del));
        head.append(del);
      }
      const p = document.createElement('p');
      p.textContent = c.text;
      body.append(head, p);
      item.append(avatar(c.name), body);
      listEl.append(item);
    }
    $('#composer').hidden = !open && !ownerToken;
    if (!open && !ownerToken) {
      const n = document.createElement('p');
      n.className = 'quiet';
      n.textContent = 'この動画は、コメントの受け付けを終了しています';
      listEl.prepend(n);
    }
    setCount();
    drawMarkers();
  }
  async function load() {
    try {
      const res = await fetch(`${base}/comments`, { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const data = await res.json();
      open = data.open !== false;
      comments = data.comments || [];
      drawComments();
    } catch {
      listEl.innerHTML = '<p class="quiet">コメントを読み込めませんでした</p>';
    }
  }
  async function send(e) {
    e.preventDefault();
    const text = $('#c-text').value.trim();
    if (!text) return $('#c-text').focus();
    const name = nameInput.value.trim();
    ls.set(NAME_KEY, name);
    const btn = $('#c-send');
    btn.disabled = true;
    try {
      const res = await fetch(`${base}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(ownerToken ? { Authorization: `Bearer ${ownerToken}` } : {}) },
        body: JSON.stringify({ text, name, key: viewerKey(), t: $('#c-at').checked ? Math.round(player.video.currentTime * 1000) : null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'コメントを送れませんでした');
      const before = new Set(comments.map((c) => c.id));
      comments = data.comments;
      for (const c of comments) if (!before.has(c.id)) addMine(c.id);
      $('#c-text').value = '';
      drawComments();
      toast('コメントを送りました');
    } catch (err) {
      toast(err.message, 4000);
    } finally {
      btn.disabled = false;
    }
  }
  async function removeComment(cid, btn) {
    btn.disabled = true;
    try {
      const res = await fetch(`${base}/comments/${cid}`, {
        method: 'DELETE',
        headers: ownerToken ? { Authorization: `Bearer ${ownerToken}` } : { 'X-Comment-Key': viewerKey() },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || '消せませんでした');
      comments = data.comments;
      drawComments();
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 4000);
    }
  }
  $('#composer').addEventListener('submit', send);
  $('#c-text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e);
  });
  // 再生中に書き始めたら、その場面の時刻を固定する
  $('#c-text').addEventListener('focus', () => player.video.pause());
  load();
  // ほかの人のコメントも、開いている間は30秒ごとに読み直す
  setInterval(() => document.visibilityState === 'visible' && !$('#c-text').value && load(), 30000);
}
main();
