import { $, fmtTime, fmtDate, fmtSize, newId, toast, copyText, downloadBlob, safeFilename, extFor, fixDuration } from './util.js';
import { store, askPersist } from './store.js';
import { Recorder, QUALITY, canScreen, canCaption, pickMime } from './recorder.js';
import { mountPlayer, toSRT, burnIn } from './telop.js';
import * as share from './share.js';

const view = $('#view');
const PREFS = 'onetake.prefs';
let rec = null; // 録画中の Recorder
let pip = null; // 小窓（Document Picture-in-Picture）

function loadPrefs() {
  try {
    return { mode: 'both', corner: 'left', captions: true, quality: 'standard', ...JSON.parse(localStorage.getItem(PREFS) || '{}') };
  } catch {
    return { mode: 'both', corner: 'left', captions: true, quality: 'standard' };
  }
}
function savePrefs(p) {
  try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch {}
}

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function confirmDialog(title, body, yes) {
  const d = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  $('#confirm-yes').textContent = yes;
  d.returnValue = '';
  d.showModal();
  return new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'yes'), { once: true }));
}

/* ================= ホーム（録画カード + ライブラリ） ================= */

async function renderHome() {
  const p = loadPrefs();
  if (!canScreen()) p.mode = 'cam';
  view.innerHTML = '';
  const studio = el(`
    <section class="studio" aria-label="録画">
      <div class="stage" id="stage">
        <canvas id="canvas" hidden></canvas>
        <div class="stage-empty" id="stage-empty">
          <strong>画面・カメラ・声をまとめて録画</strong>
          録画開始を押すと、共有する画面を選べます
        </div>
        <div class="countdown" id="countdown" hidden></div>
      </div>
      <div class="panel" id="panel"></div>
    </section>`);
  view.append(studio);
  renderSetup(p);

  view.append(el(`<div class="section-head"><h2>録画した動画</h2><span class="note" id="lib-note"></span></div>`));
  const grid = el(`<div class="grid" id="library"></div>`);
  view.append(grid);
  const rows = await store.all();
  $('#lib-note').textContent = rows.length ? `${rows.length}本・このブラウザに保存` : '';
  if (!rows.length) grid.append(el(`<div class="empty">まだ録画がありません。上の「録画開始」から撮ってみてください。</div>`));
  for (const r of rows) {
    const card = el(`
      <a class="card" href="#v=${r.id}">
        <div class="thumb"><img alt=""><span class="dur"></span></div>
        <div class="card-body"><div class="card-title"></div><div class="card-meta"><span class="date"></span></div></div>
      </a>`);
    if (r.thumb) card.querySelector('img').src = r.thumb;
    card.querySelector('.dur').textContent = fmtTime(r.duration);
    card.querySelector('.card-title').textContent = r.title;
    card.querySelector('.date').textContent = fmtDate(r.createdAt);
    if (r.sharedUrl) card.querySelector('.card-meta').append(el(`<span class="pill">共有中</span>`));
    grid.append(card);
  }
}

function renderSetup(p) {
  const panel = $('#panel');
  const screenOK = canScreen();
  panel.innerHTML = `
    <h2>新しく録画</h2>
    <div class="field">
      <span class="field-label">録画するもの</span>
      <div class="seg" role="radiogroup">
        <input type="radio" name="mode" id="m-both" value="both" ${screenOK ? '' : 'disabled'}><label for="m-both">画面＋カメラ</label>
        <input type="radio" name="mode" id="m-screen" value="screen" ${screenOK ? '' : 'disabled'}><label for="m-screen">画面だけ</label>
        <input type="radio" name="mode" id="m-cam" value="cam"><label for="m-cam">カメラだけ</label>
      </div>
      ${screenOK ? '' : '<span class="note">この端末のブラウザは画面録画に対応していません（パソコンの Chrome / Edge で使えます）</span>'}
    </div>
    <div class="field" id="corner-field">
      <span class="field-label">顔の丸ワイプの位置</span>
      <div class="seg two">
        <input type="radio" name="corner" id="c-left" value="left"><label for="c-left">左下</label>
        <input type="radio" name="corner" id="c-right" value="right"><label for="c-right">右下</label>
      </div>
    </div>
    <div class="field">
      <span class="field-label">画質</span>
      <div class="seg two">
        <input type="radio" name="quality" id="q-standard" value="standard"><label for="q-standard">標準（約11MB/分）</label>
        <input type="radio" name="quality" id="q-saver" value="saver"><label for="q-saver">節約（約6MB/分）</label>
      </div>
    </div>
    <label class="switch">
      <span>自動テロップ<small>${canCaption() ? '話した言葉を文字にして、あとから直せます' : 'このブラウザは非対応です（Chrome / Edge で使えます）'}</small></span>
      <input type="checkbox" id="captions" ${canCaption() ? '' : 'disabled'}>
    </label>
    <p class="warn" id="setup-warn" hidden></p>
    <button class="btn btn-rec" id="start" type="button"><span class="dot"></span>録画開始</button>
    <p class="note">録画中は一時停止して、好きなタイミングで続きから撮れます。動画はこのブラウザの中に保存されます。</p>`;
  panel.querySelector(`input[name=mode][value=${p.mode}]`).checked = true;
  panel.querySelector(`input[name=corner][value=${p.corner}]`).checked = true;
  panel.querySelector(`input[name=quality][value=${p.quality}]`).checked = true;
  $('#captions').checked = p.captions && canCaption();
  const syncCorner = () => ($('#corner-field').hidden = panel.querySelector('input[name=mode]:checked').value !== 'both');
  syncCorner();
  panel.addEventListener('change', () => {
    syncCorner();
    savePrefs(readSetup());
  });
  $('#start').addEventListener('click', startRecording);
}

function readSetup() {
  const v = (n) => document.querySelector(`input[name=${n}]:checked`)?.value;
  return { mode: v('mode'), corner: v('corner'), quality: v('quality'), captions: $('#captions').checked };
}

/* ================= 録画の流れ ================= */

async function startRecording() {
  if (!pickMime()) return showWarn('このブラウザは録画に対応していません。Chrome か Edge で開いてください');
  const p = readSetup();
  savePrefs(p);
  askPersist();
  const canvas = $('#canvas');
  rec = new Recorder({
    mode: p.mode,
    camCorner: p.corner,
    captions: p.captions,
    quality: p.quality,
    onTick: (ms) => updateTimer(ms),
    onLive: (t) => setLive(t),
    onWarn: (m) => toast(m, 4000),
    onEnded: () => rec && rec.state !== 'idle' && finishRecording(),
  });
  $('#start').disabled = true;
  try {
    await rec.prepare(canvas);
  } catch (err) {
    rec.dispose();
    rec = null;
    $('#start').disabled = false;
    if (err?.name === 'NotFoundError' || err?.name === 'NotSupportedError') return showWarn('カメラかマイクが見つかりません。つながっているか確かめてください');
    if (err?.name === 'NotAllowedError') return showWarn('画面やカメラの使用が許可されませんでした。もう一度押して「許可」を選んでください');
    return showWarn(err?.message || '録画を始められませんでした');
  }
  canvas.hidden = false;
  $('#stage-empty').hidden = true;
  renderRecBar();

  // 3・2・1 のカウントダウン
  const cd = $('#countdown');
  cd.hidden = false;
  for (const n of [3, 2, 1]) {
    cd.textContent = n;
    pipCountdown(n);
    await new Promise((r) => setTimeout(r, 800));
    if (!rec) return;
  }
  cd.hidden = true;
  pipCountdown(null);
  rec.start();
  syncRecBar();
}

function showWarn(msg) {
  const w = $('#setup-warn');
  if (!w) return toast(msg, 4000);
  w.textContent = msg;
  w.hidden = false;
}

function renderRecBar() {
  $('#panel').innerHTML = `
    <div class="recbar">
      <div class="rec-status" id="rec-status"><span class="dot"></span><span id="rec-label">まもなく開始</span></div>
      <div class="timer" id="timer">0:00</div>
      <div class="rec-actions">
        <button class="btn" id="pause" type="button" disabled>一時停止</button>
        <button class="btn btn-primary" id="finish" type="button" disabled>完了して保存</button>
        <button class="btn btn-sm wide" id="float" type="button" ${'documentPictureInPicture' in window ? '' : 'hidden'}>小窓で操作する（ほかの画面の上に出ます）</button>
        <button class="btn btn-sm btn-ghost btn-danger wide" id="discard" type="button">やめて破棄</button>
      </div>
      <div class="field" ${rec.captions && canCaption() ? '' : 'hidden'}>
        <span class="field-label">テロップ（認識中）</span>
        <div class="live-caption" id="live"></div>
      </div>
      <p class="note">一時停止中は録画されません。席を外しても、あとで「再開」を押せば続きから撮れます。</p>
    </div>`;
  $('#pause').addEventListener('click', togglePause);
  $('#finish').addEventListener('click', finishRecording);
  $('#discard').addEventListener('click', discardRecording);
  $('#float').addEventListener('click', openPip);
}

function togglePause() {
  if (!rec) return;
  if (rec.state === 'recording') rec.pause();
  else if (rec.state === 'paused') rec.resume();
  syncRecBar();
}

function syncRecBar() {
  if (!rec) return;
  const paused = rec.state === 'paused';
  for (const root of [document, pip?.document].filter(Boolean)) {
    const s = root.querySelector('#rec-status');
    s?.classList.toggle('paused', paused);
    const l = root.querySelector('#rec-label');
    if (l) l.textContent = paused ? '一時停止中' : '録画中';
    const b = root.querySelector('#pause');
    if (b) {
      b.disabled = false;
      b.textContent = paused ? '再開' : '一時停止';
    }
    const f = root.querySelector('#finish');
    if (f) f.disabled = false;
  }
  updateTimer(rec.clock());
}

function updateTimer(ms) {
  const t = fmtTime(ms);
  const a = $('#timer');
  if (a && a.textContent !== t) a.textContent = t;
  const b = pip?.document.querySelector('#timer');
  if (b && b.textContent !== t) b.textContent = t;
}

function setLive(text) {
  const a = $('#live');
  if (a) a.textContent = text;
}

async function finishRecording() {
  if (!rec || rec.state === 'stopping' || rec.state === 'idle') return;
  const r = rec;
  if (r.state !== 'recording' && r.state !== 'paused') {
    r.dispose();
    rec = null;
    closePip();
    return renderHome();
  }
  $('#panel').innerHTML = `<div class="recbar"><div class="rec-status paused"><span class="dot"></span>保存しています…</div></div>`;
  closePip();
  const out = await r.finish();
  rec = null;
  const id = newId();
  await store.put({
    id,
    title: `録画 ${fmtDate(Date.now())}`,
    createdAt: Date.now(),
    ...out,
  });
  location.hash = `v=${id}`;
}

async function discardRecording() {
  if (!rec) return;
  const ok = await confirmDialog('この録画を破棄しますか？', 'ここまで撮った内容は保存されません。', '破棄する');
  if (!ok || !rec) return;
  rec.dispose();
  rec = null;
  closePip();
  renderHome();
}

/* ---- 小窓（ほかのアプリの上に出る操作パネル） ---- */

async function openPip() {
  if (pip || !('documentPictureInPicture' in window)) return;
  try {
    pip = await documentPictureInPicture.requestWindow({ width: 260, height: 150 });
  } catch {
    return toast('小窓を開けませんでした');
  }
  const d = pip.document;
  const style = d.createElement('style');
  style.textContent = `
    body{margin:0;font-family:system-ui,'Hiragino Sans','Noto Sans JP',sans-serif;background:#14161d;color:#fff;display:flex;flex-direction:column;gap:8px;padding:12px;box-sizing:border-box;height:100vh}
    .row{display:flex;align-items:center;gap:8px;font-weight:700;font-size:13px}
    .dot{width:10px;height:10px;border-radius:50%;background:#ff6369}
    .paused .dot{background:#8a90a4}
    #timer{font:700 28px ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums}
    .btns{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:auto}
    button{font:inherit;font-weight:700;font-size:13px;border:0;border-radius:8px;padding:8px;cursor:pointer;background:#2a2e3b;color:#fff}
    #finish{background:#7c8cff;color:#0f1117}
    #cd{font:900 56px ui-monospace,monospace;text-align:center}`;
  d.head.append(style);
  d.body.innerHTML = `
    <div class="row" id="rec-status"><span class="dot"></span><span id="rec-label">録画中</span></div>
    <div id="timer">0:00</div><div id="cd" hidden></div>
    <div class="btns"><button id="pause">一時停止</button><button id="finish">完了</button></div>`;
  d.querySelector('#pause').addEventListener('click', togglePause);
  d.querySelector('#finish').addEventListener('click', finishRecording);
  pip.addEventListener('pagehide', () => (pip = null));
  syncRecBar();
}
function pipCountdown(n) {
  const c = pip?.document.querySelector('#cd');
  if (!c) return;
  c.hidden = n == null;
  c.textContent = n ?? '';
}
function closePip() {
  try { pip?.close(); } catch {}
  pip = null;
}

window.addEventListener('beforeunload', (e) => {
  if (rec && rec.state !== 'idle') e.preventDefault();
});

/* ================= 詳細（再生・テロップ修正・共有） ================= */

async function renderDetail(id) {
  const r = await store.get(id);
  if (!r) {
    view.innerHTML = `<div class="empty">この録画は見つかりませんでした。<a href="./">一覧へ戻る</a></div>`;
    return;
  }
  const src = URL.createObjectURL(r.blob);
  view.innerHTML = `
    <div class="detail">
      <div class="detail-main">
        <a href="./" class="btn btn-ghost btn-sm" style="align-self:flex-start">← 一覧へ</a>
        <input class="title-input" id="title" aria-label="タイトル">
        <div id="player"></div>
        <div class="toolbar">
          <label class="switch" style="gap:8px"><input type="checkbox" id="telop-on" checked>テロップを表示</label>
          <span class="note" id="info"></span>
        </div>
        <div class="toolbar">
          <button class="btn" id="dl-video" type="button">動画をダウンロード</button>
          <button class="btn" id="dl-burn" type="button">テロップ入りで書き出す</button>
          <button class="btn" id="dl-srt" type="button">字幕ファイル（.srt）</button>
          <button class="btn btn-ghost btn-danger" id="delete" type="button">削除</button>
        </div>
        <div class="box" id="burn-box" hidden>
          <h3>テロップ入りの動画を作っています</h3>
          <p class="note">動画と同じ長さの時間がかかります。このタブは開いたままにしてください。</p>
          <div class="progress"><i id="burn-bar"></i></div>
          <button class="btn btn-sm" id="burn-cancel" type="button" style="align-self:flex-start">中止</button>
        </div>
      </div>
      <aside class="side">
        <div class="box" id="share-box"></div>
        <div class="box">
          <h3>テロップを直す</h3>
          <p class="note">文字を直すと自動で保存されます。時刻を押すとその場面へ飛びます。</p>
          <div class="cues" id="cues"></div>
          <button class="btn btn-sm" id="add-cue" type="button" style="align-self:flex-start">＋ 今の位置にテロップを追加</button>
        </div>
      </aside>
    </div>`;

  const title = $('#title');
  title.value = r.title;
  title.addEventListener('change', async () => {
    r.title = title.value.trim() || r.title;
    await save(r);
  });
  $('#info').textContent = `${fmtTime(r.duration)}・${fmtSize(r.blob.size)}・${r.width}×${r.height}`;

  const player = mountPlayer($('#player'), {
    src,
    cues: r.cues,
    poster: r.thumb,
    onTime: (ms, c) => highlight(c),
  });
  fixDuration(player.video);
  $('#telop-on').addEventListener('change', (e) => player.setTelop(e.target.checked));

  // テロップ編集
  const list = $('#cues');
  const drawCues = () => {
    list.innerHTML = '';
    if (!r.cues.length) list.append(el(`<p class="note">テロップはまだありません。</p>`));
    r.cues.forEach((c, i) => {
      const row = el(`<div class="cue"><button class="cue-time" type="button"></button><textarea rows="1" aria-label="テロップの文字"></textarea><button class="x" type="button" aria-label="このテロップを消す">×</button></div>`);
      row.dataset.i = i;
      row.querySelector('.cue-time').textContent = fmtTime(c.start);
      row.querySelector('.cue-time').addEventListener('click', () => player.seek(c.start + 1));
      const ta = row.querySelector('textarea');
      ta.value = c.text;
      ta.addEventListener('input', () => {
        c.text = ta.value;
        player.setCues(r.cues);
      });
      ta.addEventListener('change', () => save(r, true));
      row.querySelector('.x').addEventListener('click', () => {
        r.cues.splice(i, 1);
        player.setCues(r.cues);
        drawCues();
        save(r, true);
      });
      list.append(row);
    });
  };
  let activeRow = null;
  function highlight(c) {
    const i = c ? r.cues.indexOf(c) : -1;
    const row = i >= 0 ? list.querySelector(`.cue[data-i="${i}"]`) : null;
    if (row === activeRow) return;
    activeRow?.classList.remove('active');
    row?.classList.add('active');
    activeRow = row;
  }
  drawCues();
  $('#add-cue').addEventListener('click', () => {
    const now = Math.round(player.video.currentTime * 1000);
    const c = { start: now, end: now + 2500, text: '' };
    r.cues.push(c);
    r.cues.sort((a, b) => a.start - b.start);
    drawCues();
    const i = r.cues.indexOf(c);
    list.querySelector(`.cue[data-i="${i}"] textarea`)?.focus();
  });

  async function save(rec, cuesChanged = false) {
    await store.put(rec);
    if (rec.sharedUrl && share.getConfig()) {
      clearTimeout(save.t);
      save.t = setTimeout(async () => {
        try {
          await share.updateMeta(rec);
          toast(cuesChanged ? '共有中の動画のテロップも更新しました' : '共有中の動画も更新しました');
        } catch (e) {
          toast(e.message, 4000);
        }
      }, 1200);
    }
  }

  // ダウンロード
  const base = safeFilename(r.title);
  $('#dl-video').addEventListener('click', () => downloadBlob(r.blob, `${base}.${extFor(r.mime)}`));
  $('#dl-srt').addEventListener('click', () => {
    if (!r.cues.length) return toast('テロップがありません');
    downloadBlob(new Blob([toSRT(r.cues)], { type: 'text/plain' }), `${base}.srt`);
  });
  let burnCtl = null;
  $('#dl-burn').addEventListener('click', async () => {
    if (!r.cues.some((c) => c.text.trim())) return toast('テロップがありません');
    if (burnCtl) return;
    burnCtl = new AbortController();
    $('#burn-box').hidden = false;
    $('#dl-burn').disabled = true;
    try {
      const out = await burnIn(r.blob, r.cues, {
        mimeType: r.mime,
        bitrate: r.width > 1300 ? QUALITY.standard.bitrate : QUALITY.saver.bitrate,
        signal: burnCtl.signal,
        onProgress: (f) => ($('#burn-bar').style.width = `${Math.round(f * 100)}%`),
      });
      downloadBlob(out, `${base}_テロップ入り.${extFor(r.mime)}`);
      toast('テロップ入りの動画を書き出しました');
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message || '書き出しに失敗しました', 4000);
    } finally {
      burnCtl = null;
      $('#burn-box').hidden = true;
      $('#dl-burn').disabled = false;
    }
  });
  $('#burn-cancel').addEventListener('click', () => burnCtl?.abort());

  $('#delete').addEventListener('click', async () => {
    const ok = await confirmDialog('この録画を削除しますか？', r.sharedUrl ? '共有リンクも見られなくなります。元に戻せません。' : '元に戻せません。', '削除する');
    if (!ok) return;
    if (r.sharedUrl && share.getConfig()) {
      try { await share.unshare(r); } catch (e) { toast(e.message, 4000); }
    }
    await store.del(r.id);
    URL.revokeObjectURL(src);
    toast('削除しました');
    location.hash = '';
  });

  renderShareBox(r);
}

function renderShareBox(r) {
  const box = $('#share-box');
  const cfg = share.getConfig();
  if (r.sharedUrl) {
    box.innerHTML = `
      <h3>共有リンク</h3>
      <div class="share-url"><input readonly id="share-url" aria-label="共有リンク"><button class="btn btn-sm btn-primary" id="copy" type="button">コピー</button></div>
      <p class="note">リンクを知っている人は誰でも見られます。テロップを直すと共有先にも反映されます。</p>
      <div class="toolbar"><a class="btn btn-sm" id="open-share" target="_blank" rel="noopener">開いてみる</a><button class="btn btn-sm btn-ghost btn-danger" id="unshare" type="button">共有をやめる</button></div>`;
    $('#share-url').value = r.sharedUrl;
    $('#open-share').href = r.sharedUrl;
    $('#copy').addEventListener('click', () => copyText(r.sharedUrl, $('#share-url')));
    $('#unshare').addEventListener('click', async () => {
      const ok = await confirmDialog('共有をやめますか？', 'リンクを開いても動画が見られなくなります。手元の録画は残ります。', '共有をやめる');
      if (!ok) return;
      try {
        await share.unshare(r);
        delete r.sharedUrl;
        await store.put(r);
        toast('共有をやめました');
        renderShareBox(r);
      } catch (e) {
        toast(e.message, 4000);
      }
    });
    return;
  }
  const big = r.blob.size > share.FREE_LIMIT;
  box.innerHTML = `
    <h3>リンクで共有</h3>
    <p class="note">${cfg ? 'ボタンを押すとアップロードして、見る人用のリンクを作ります。' : '最初に一度だけ、無料の保存場所（Supabase）を設定します。'}</p>
    ${big ? `<p class="warn">この動画は${fmtSize(r.blob.size)}あり、無料プランの上限（50MB）を超えています。</p>` : ''}
    <div class="progress" id="up-progress" hidden><i id="up-bar"></i></div>
    <p class="warn" id="share-error" hidden></p>
    <button class="btn btn-primary" id="do-share" type="button">${cfg ? '共有リンクを作る' : '共有の設定をする'}</button>`;
  $('#do-share').addEventListener('click', async () => {
    if (!share.getConfig()) return openSettings(() => renderShareBox(r));
    const btn = $('#do-share');
    btn.disabled = true;
    btn.textContent = 'アップロード中…';
    $('#up-progress').hidden = false;
    $('#share-error').hidden = true;
    try {
      r.sharedUrl = await share.shareRecording(r, (f) => ($('#up-bar').style.width = `${Math.round(f * 100)}%`));
      await store.put(r);
      renderShareBox(r);
      copyText(r.sharedUrl, $('#share-url'));
    } catch (e) {
      $('#share-error').textContent = e.message;
      $('#share-error').hidden = false;
      btn.disabled = false;
      btn.textContent = 'もう一度試す';
    }
  });
}

/* ================= 共有の設定 ================= */

$('#setup-sql').textContent = share.SETUP_SQL;
$('#copy-sql').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(share.SETUP_SQL);
    toast('SQLをコピーしました');
  } catch {
    toast('SQLを選んでコピーしてください');
  }
});
let afterSettings = null;
function openSettings(after) {
  afterSettings = after || null;
  const cfg = share.getConfig();
  $('#cfg-url').value = cfg?.url || '';
  $('#cfg-key').value = cfg?.key || '';
  $('#cfg-error').hidden = true;
  $('#settings').showModal();
}
$('#open-settings').addEventListener('click', () => openSettings());
$('#cfg-save').addEventListener('click', async () => {
  const err = $('#cfg-error');
  try {
    share.setConfig($('#cfg-url').value, $('#cfg-key').value);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    return;
  }
  // つながるか・バケットがあるかを確かめる（公開URLは権限設定に関係なく答えてくれる）
  const cfg = share.getConfig();
  try {
    const res = await fetch(`${share.publicBase(cfg)}/__check`);
    const body = await res.text();
    if (/bucket not found/i.test(body)) {
      err.textContent = `「${share.BUCKET}」バケットが見つかりません（手順2）。作ってからもう一度保存してください`;
      err.hidden = false;
      return;
    }
  } catch {
    err.textContent = 'Supabase につながりませんでした。Project URL を確かめてください';
    err.hidden = false;
    return;
  }
  $('#settings').close();
  toast('共有の設定を保存しました');
  afterSettings?.();
});
$('#cfg-clear').addEventListener('click', () => {
  share.clearConfig();
  $('#cfg-url').value = '';
  $('#cfg-key').value = '';
  toast('設定を消しました');
});

/* ================= ルーティング ================= */

function route() {
  if (rec && rec.state !== 'idle') return; // 録画中は画面を切り替えない
  const m = location.hash.match(/^#v=([a-z0-9]+)/);
  if (m) renderDetail(m[1]);
  else renderHome();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();
