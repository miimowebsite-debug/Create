import { APP, k } from './config.js';
import { $, fmtTime, fmtDate, fmtSize, newId, toast, copyText, downloadBlob, safeFilename, extFor, fixDuration } from './util.js';
import { store, askPersist, videoBlob, finalize, usage, formatInfo, refreshFlat } from './store.js';
import { Recorder, QUALITY, canScreen, canCaption, pickMime, drawCam, CAPTION_ERRORS } from './recorder.js';
import { mountPlayer, toSRT, burnIn } from './telop.js';
import * as cloud from './cloud.js';
import { flattenMp4, flatBlob } from './remux.js';
import { phoneCam, qrSvg } from './phonecam.js';
import * as yt from './youtube.js';
import { canAsr, transcribe } from './asr.js';

const view = $('#view');
const PREFS = k('prefs');
let rec = null; // 録画中の Recorder
let recId = null; // 録画中の記録 ID
let pip = null; // 小窓（Document Picture-in-Picture）

function loadPrefs() {
  const d = { mode: 'both', corner: 'left', captions: true, quality: 'standard' };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(PREFS) || '{}') };
  } catch {
    return d;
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

// 記録の一部だけを書き換える（ほかの処理が同時に書き換えても消し合わないように、毎回読み直す）
function patch(id, fields) {
  return store.patch(id, fields);
}

// 選択肢つきの確認ダイアログ。押されたボタンの value を返す（閉じたら ''）
function ask(title, body, buttons) {
  const d = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  const box = $('#confirm-actions');
  box.innerHTML = '';
  for (const b of [{ value: '', label: 'やめる' }, ...buttons]) {
    const btn = document.createElement('button');
    btn.className = `btn ${b.kind || ''}`;
    btn.value = b.value;
    btn.textContent = b.label;
    box.append(btn);
  }
  d.returnValue = '';
  d.showModal();
  return new Promise((r) => d.addEventListener('close', () => r(d.returnValue), { once: true }));
}

/* ================= アップロードの管理（画面を移動しても続く） ================= */

const uploads = new Map(); // id → { progress, error, running }
const listeners = new Set();
const emit = (id) => listeners.forEach((fn) => fn(id, uploads.get(id)));

function startUpload(id) {
  const cur = uploads.get(id);
  if (cur?.running) return;
  const state = { progress: 0, error: null, running: true };
  uploads.set(id, state);
  emit(id);
  (async () => {
    try {
      let r = await patch(id, { pendingUpload: true });
      const blob = await videoBlob(r);
      if (!blob) throw new Error('この端末に動画が残っていません');
      r = await patch(id, { size: blob.size });
      await cloud.uploadVideo(r, blob, {
        onProgress: (f) => {
          state.progress = f;
          emit(id);
        },
        save: (x) => patch(id, { upload: x.upload }),
      });
      await cloud.putThumb(r);
      r = await patch(id, (c) => ({ cloud: { done: true, at: Date.now() }, sharedUrl: cloud.watchUrl(cloud.getConfig(), id), pendingUpload: false, needsReupload: false, upload: c.upload }));
      await cloud.putMeta(r);
      state.progress = 1;
      state.running = false;
      emit(id);
      uploads.delete(id);
      emit(id);
      toast('クラウドに保存しました。共有リンクが使えます');
      if (cloudTotal != null) cloudTotal += r.size || 0;
    } catch (e) {
      state.error = e.message || 'アップロードに失敗しました';
      state.running = false;
      if (e.overLimit) {
        // 上限で止まったものは自動では送り直さない
        const cur = await patch(id, { pendingUpload: false });
        // YouTube の予約はクラウド経由なので、送れなかったことを予約の欄にも出す
        if (cur?.ytQueue && !cur.youtube) await patch(id, { ytQueue: { ...cur.ytQueue, error: 'クラウドの上限に達して、クラウドに送れませんでした。予約をやめて「今すぐこのパソコンから送る」を使ってください' } });
        toast('クラウドの上限に達したので、この動画は送っていません（課金はされません）', 5000);
      }
      emit(id);
    }
  })();
}

// 共有中の動画のタイトル・テロップをクラウドにも反映（少し待ってまとめて送る）
const metaTimers = new Map();
function syncMeta(id) {
  clearTimeout(metaTimers.get(id));
  metaTimers.set(
    id,
    setTimeout(async () => {
      const r = await store.get(id);
      if (!r?.cloud?.done || !cloud.getConfig()) return;
      try {
        await cloud.putMeta(r);
        toast('共有中の動画にも反映しました');
      } catch (e) {
        toast(e.message, 4000);
      }
    }, 1200),
  );
}

/* ================= 起動時: 中断された録画の復元・送りかけの再開 ================= */

async function recoverInterrupted() {
  const rows = await store.all();
  for (const r of rows) {
    if (!r.status) {
      // 最初の版で保存した録画
      await store.put({ ...r, status: 'done', local: true, size: r.blob?.size || 0 });
      continue;
    }
    if (r.status !== 'recording' || r.id === recId) continue;
    // 別のタブで録画中なら触らない
    const free = navigator.locks
      ? await navigator.locks.request(`onetake-rec-${r.id}`, { ifAvailable: true }, (lock) => !!lock)
      : true;
    if (!free) continue;
    const parts = await store.chunks(r.id);
    if (!parts.length) {
      await store.del(r.id);
      continue;
    }
    const fixed = await finalize(r);
    fixed.status = 'done';
    fixed.title = `${r.title}（中断から復元）`;
    fixed.size = (await videoBlob(fixed))?.size || 0;
    await store.put(fixed);
    toast('途中で止まった録画を復元しました', 4000);
  }
  const cfg = cloud.getConfig();
  if (cfg) for (const r of rows) if (r.pendingUpload && r.status === 'done' && r.local !== false) startUpload(r.id);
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
          <span class="stage-dot" aria-hidden="true"></span>
          <span class="stage-title">録画の準備ができています</span>
          <span class="stage-sub">録画開始を押すと、共有する画面を選べます</span>
        </div>
        <div class="countdown" id="countdown" hidden></div>
      </div>
      <div class="panel" id="panel"></div>
    </section>`);
  view.append(studio);
  // メモは録画カードの外に、1画面ぶんの大きさで置く。録画が始まるとここへ移るので、
  // 画面を録っていてもメモだけが映り、プレビューが合わせ鏡のように映り込まない
  view.append(el(`
    <section class="memo" id="memo" aria-label="メモ">
      <label class="memo-col"><span class="field-label">メモ 1</span>
        <textarea id="memo-1" placeholder="元の文章など" spellcheck="false"></textarea></label>
      <label class="memo-col"><span class="field-label">メモ 2</span>
        <textarea id="memo-2" placeholder="直した文章・話すことなど" spellcheck="false"></textarea></label>
    </section>`));
  mountMemo();
  renderSetup(p);

  view.append(el(`<div class="section-head"><h2>録画</h2><span class="note" id="lib-note"></span></div>`));
  view.append(el(`<div class="grid" id="library"></div>`));
  await renderLibrary();
  syncFromCloud();
}

// プレビューの下の2列メモ。打った内容はこの端末に自動で残り、録画や画面の切り替えでは消えない
function mountMemo() {
  for (const n of [1, 2]) {
    const ta = $(`#memo-${n}`);
    const key = k(`memo${n}`);
    try { ta.value = localStorage.getItem(key) || ''; } catch {}
    ta.addEventListener('input', () => {
      try { localStorage.setItem(key, ta.value); } catch {}
    });
  }
}

let libraryRun = 0;
async function renderLibrary() {
  const grid = $('#library');
  if (!grid) return;
  // 同時に2回呼ばれても、最後の1回分だけを表示する（重なって2重に並ばないように）
  const run = ++libraryRun;
  const rows = (await store.all()).filter((r) => r.status === 'done');
  if (run !== libraryRun) return;
  grid.innerHTML = '';
  if (!rows.length) grid.append(el(`<div class="empty">まだ録画がありません。上の「録画開始」から撮ってみてください。</div>`));
  for (const r of rows) {
    const card = el(`
      <a class="card" href="#v=${r.id}">
        <div class="thumb"><img alt=""><span class="dur"></span></div>
        <div class="card-body"><div class="card-title"></div><div class="card-meta"><span class="date"></span><span class="badge"></span></div></div>
      </a>`);
    card.dataset.id = r.id;
    const img = card.querySelector('img');
    if (r.thumb) img.src = r.thumb;
    else img.remove();
    card.querySelector('.dur').textContent = fmtTime(r.duration);
    card.querySelector('.card-title').textContent = r.title;
    card.querySelector('.date').textContent = fmtDate(r.createdAt);
    paintBadge(card.querySelector('.badge'), r);
    grid.append(card);
  }
  await paintUsage(rows);
}

// 状態は、気にしてほしいときだけ目立たせる
function paintBadge(badge, r) {
  const up = uploads.get(r.id);
  badge.className = 'badge';
  if (up?.running) {
    badge.textContent = `送信中 ${Math.floor(up.progress * 100)}%`;
  } else if (up?.error || (r.pendingUpload && !r.cloud?.done)) {
    badge.textContent = '送信が止まっています';
    badge.classList.add('badge-warn');
  } else if (r.youtube) {
    badge.textContent = 'YouTube に保管済み';
  } else if (r.ytQueue?.error) {
    badge.textContent = 'YouTube 予約が止まっています';
    badge.classList.add('badge-warn');
  } else if (r.ytQueue) {
    badge.textContent = 'YouTube 予約中';
  } else if (r.cloud?.done) {
    badge.textContent = '共有中';
  } else {
    badge.textContent = '';
  }
}

let cloudTotal = null;
let cloudLimit = null;
let cloudOps = null;
async function paintUsage(rows) {
  const note = $('#lib-note');
  if (!note) return;
  const parts = [`${rows.length}本`];
  const u = await usage();
  if (u) parts.push(`この端末 ${fmtSize(u.used)}`);
  note.textContent = parts.join('・');
  paintCloudMeter();
}

// クラウドの残り（録画パネルの下に1行で出す）
function paintCloudMeter() {
  const box = $('#cloud-meter');
  if (!box) return;
  if (!cloud.getConfig()) {
    box.innerHTML = '';
    const b = el(`<button class="link" type="button">共有リンクを使うには、クラウドの設定をしてください</button>`);
    b.addEventListener('click', () => openSettings());
    box.append(b);
    box.className = 'meter-line';
    return;
  }
  if (cloudTotal == null || !cloudLimit) {
    box.textContent = '';
    return;
  }
  const left = Math.max(0, cloudLimit - cloudTotal);
  const q = readSetup().quality === 'saver' ? 380e6 : 700e6;
  const hours = left / q;
  const opsRatio = cloudOps ? Math.max(cloudOps.a / cloudOps.aLimit, cloudOps.b / cloudOps.bLimit) : 0;
  const full = left < 50e6 || opsRatio >= 1;
  box.className = `meter-line${full || cloudTotal / cloudLimit >= 0.85 || opsRatio >= 0.85 ? ' low' : ''}`;
  box.textContent = full
    ? '今月の無料枠の上限です。録画はこの端末に保存されます（料金はかかりません）'
    : `クラウドの空き ${fmtSize(left)}・あと約${hours >= 1 ? `${Math.floor(hours)}時間` : `${Math.floor(hours * 60)}分`}${opsRatio >= 0.5 ? `・今月の回数 ${Math.round(opsRatio * 100)}%` : ''}`;
}

listeners.add((id) => {
  const card = document.querySelector(`.card[data-id="${id}"] .badge`);
  if (card) store.get(id).then((r) => r && paintBadge(card, r));
});

// クラウドにあって、この端末にない録画を一覧に戻す（ブラウザのデータを消したとき用）
let syncing = false;
async function syncFromCloud() {
  if (!cloud.getConfig() || syncing) return;
  syncing = true;
  try {
    const list = await cloud.listCloud();
    cloudTotal = list.total;
    cloudLimit = list.limit || null;
    cloudOps = list.ops || null;
    // 個人用とビジネス用で保存場所を共有しているので、自分の側の録画だけを扱う（容量は合計で見る）
    list.items = list.items.filter((i) => APP.isMine(i.id));
    const cloudIds = new Set(list.items.filter((i) => i.files.includes('meta.json')).map((i) => i.id));
    const local = await store.all();
    const localIds = new Set(local.map((r) => r.id));
    let changed = false;
    for (const it of list.items) {
      if (localIds.has(it.id) || !it.files.includes('meta.json')) continue;
      try {
        const m = await cloud.fetchMeta(it.id);
        if (!it.files.some((f) => f.startsWith('video.')) && !m.youtube) continue;
        await store.put({
          id: it.id,
          title: String(m.title || '録画'),
          createdAt: m.createdAt || it.uploaded,
          duration: m.duration || 0,
          width: m.width,
          height: m.height,
          mime: m.mime || 'video/mp4',
          cues: Array.isArray(m.cues) ? m.cues : [],
          codecs: Array.isArray(m.codecs) ? m.codecs.map(String) : undefined,
          size: m.size || it.size,
          thumb: it.files.includes('thumb.jpg') ? cloud.publicUrl(cloud.getConfig(), it.id, 'thumb.jpg') : null,
          status: 'done',
          local: false,
          cloud: { done: true, at: it.uploaded },
          sharedUrl: cloud.watchUrl(cloud.getConfig(), it.id),
          ...(m.youtube?.url ? { youtube: { id: String(m.youtube.id || ''), url: String(m.youtube.url), studio: m.youtube.studio ? String(m.youtube.studio) : null } } : {}),
          // YouTube に予約中のもの（ブラウザのデータを消しても、予約中と分かるように）
          ...(m.ytQueue && !m.youtube?.url ? { ytQueue: { at: Number(m.ytQueue.at) || Date.now(), error: m.ytQueue.error ? String(m.ytQueue.error).slice(0, 300) : null } } : {}),
        });
        changed = true;
      } catch {}
    }
    // YouTube に予約した録画: 見回りが送り終えていたら、この端末の動画も消して「保管済み」にする
    const cloudItems = new Map(list.items.map((i) => [i.id, i]));
    for (const r of local) {
      const it = cloudItems.get(r.id);
      if (!r.ytQueue || r.youtube || !it?.files.includes('meta.json')) continue;
      try {
        const m = await cloud.fetchMeta(r.id);
        if (m.youtube?.url) {
          await finishYouTube(r.id, m.youtube);
          changed = true;
        } else if ((m.ytQueue?.error || null) !== (r.ytQueue.error || null)) {
          await patch(r.id, { ytQueue: { ...r.ytQueue, error: m.ytQueue?.error ? String(m.ytQueue.error).slice(0, 300) : null } });
          changed = true;
        }
      } catch {}
    }
    // クラウドで消えたものは「この端末だけ」に戻す（この端末にもなければ一覧から外す）
    for (const r of local) {
      if (!r.cloud?.done || cloudIds.has(r.id) || uploads.get(r.id)?.running) continue;
      if (r.local === false) await store.del(r.id);
      else await patch(r.id, { cloud: null, sharedUrl: null, ...(r.ytQueue && !r.youtube ? { ytQueue: null } : {}) });
      changed = true;
    }
    if (changed) await renderLibrary();
    else await paintUsage(local.filter((r) => r.status === 'done'));
  } catch (e) {
    const note = $('#lib-note');
    if (note) note.textContent += '・クラウドにつながりません';
  } finally {
    syncing = false;
  }
}

function renderSetup(p) {
  const panel = $('#panel');
  const screenOK = canScreen();
  const cfg = cloud.getConfig();
  panel.innerHTML = `
    <h2>新しく録画</h2>
    <div class="seg" role="radiogroup" aria-label="録画するもの" ${screenOK ? '' : 'hidden'}>
      <input type="radio" name="mode" id="m-both" value="both" ${screenOK ? '' : 'disabled'}><label for="m-both">画面＋カメラ</label>
      <input type="radio" name="mode" id="m-screen" value="screen" ${screenOK ? '' : 'disabled'}><label for="m-screen">画面</label>
      <input type="radio" name="mode" id="m-cam" value="cam"><label for="m-cam">カメラ</label>
    </div>
    ${screenOK ? '' : phoneTip()}
    <label class="switch">
      <span>自動テロップ${canCaption() ? '' : '<small>このブラウザは非対応です（Chrome / Edge で使えます）</small>'}</span>
      <input type="checkbox" id="captions" ${canCaption() ? '' : 'disabled'}>
    </label>
    <div class="field" id="cam-field">
      <span class="field-label">カメラ</span>
      <div class="cam-row">
        <select id="cam-select" class="select" aria-label="使うカメラ"></select>
        <button class="btn btn-sm" type="button" id="pick-camera">カメラを選ぶ</button>
        <button class="btn btn-sm" type="button" id="rotate-cam" title="映像の向きが合わないときに押す">回転</button>
      </div>
      <label class="check"><input type="checkbox" id="mirror">左右反転</label>
      <details class="hint">
        <summary>iPhone などのスマホをカメラにするには</summary>
        <ul>
          <li><b>Mac ＋ iPhone</b>：連係カメラ。iPhone の「設定 → 一般 → AirPlay と連係 → 連係カメラ」をオン。Mac と同じ Apple ID、Wi-Fi と Bluetooth をオンにして、iPhone をロックした状態で Mac の近くに立てて置く（USB ケーブルでつなぐとより確実）</li>
          <li><b>Windows 11 ＋ Android</b>：設定 → Bluetooth とデバイス → モバイル デバイス →「接続済みカメラ」</li>
          <li><b>そのほか</b>：Camo、DroidCam、Iriun などのアプリ</li>
        </ul>
        <p class="note">つないだら「カメラを選ぶ」を押すと一覧に出ます。</p>
      </details>
    </div>
    <details class="more" id="more">
      <summary><span>詳細設定</span><span class="more-sum" id="more-sum"></span></summary>
      <div class="more-body">
        <div class="field" id="corner-field">
          <span class="field-label">顔の位置</span>
          <div class="seg two">
            <input type="radio" name="corner" id="c-left" value="left"><label for="c-left">左下</label>
            <input type="radio" name="corner" id="c-right" value="right"><label for="c-right">右下</label>
          </div>
        </div>
        <div class="field">
          <span class="field-label">マイク</span>
          <select id="mic-select" class="select" aria-label="使うマイク"></select>
          <button class="link" type="button" id="list-devices">一覧を更新</button>
        </div>
        <div class="field">
          <span class="field-label">画質</span>
          <div class="seg two">
            <input type="radio" name="quality" id="q-standard" value="standard"><label for="q-standard">標準</label>
            <input type="radio" name="quality" id="q-saver" value="saver"><label for="q-saver">節約</label>
          </div>
          <span class="note">1時間あたり 標準 約700MB・節約 約380MB</span>
        </div>
      </div>
    </details>
    <p class="warn" id="setup-warn" hidden></p>
    <button class="btn btn-rec" id="start" type="button"><span class="dot"></span>${screenOK ? '録画開始' : 'カメラで録画開始'}</button>
    <button class="btn ${screenOK ? 'btn-ghost' : ''}" id="import" type="button">動画を取り込む</button>
    <input type="file" id="import-file" accept="video/*,.mov,.mp4,.webm" hidden>
    <div class="meter-line" id="cloud-meter"></div>`;
  panel.querySelector(`input[name=mode][value=${p.mode}]`).checked = true;
  panel.querySelector(`input[name=corner][value=${p.corner}]`).checked = true;
  panel.querySelector(`input[name=quality][value=${p.quality}]`).checked = true;
  $('#captions').checked = p.captions && canCaption();
  $('#mirror').checked = p.mirror !== false;
  const syncCorner = () => {
    const mode = panel.querySelector('input[name=mode]:checked').value;
    $('#corner-field').hidden = mode !== 'both';
    $('#cam-field').hidden = mode === 'screen';
    $('#mirror').closest('label').hidden = mode !== 'both';
    paintMore();
  };
  syncCorner();
  panel.addEventListener('change', (e) => {
    syncCorner();
    savePrefs(readSetup());
    paintCloudMeter();
    if (e.target.id === 'cam-select' && e.target.value === 'phone' && !phoneCam.live) return openPhoneDialog();
    if (['cam-select', 'mirror'].includes(e.target.id) || e.target.name === 'mode') startPreview();
  });
  $('#list-devices').addEventListener('click', () => fillDevices(true));
  const paintRotate = () => {
    const deg = loadPrefs().rotate || 0;
    $('#rotate-cam').textContent = deg ? `回転 ${deg}°` : '回転';
  };
  paintRotate();
  $('#rotate-cam').addEventListener('click', () => {
    const prefs = loadPrefs();
    savePrefs({ ...readSetup(), rotate: ((prefs.rotate || 0) + 90) % 360 });
    paintRotate();
    startPreview();
  });
  $('#pick-camera').addEventListener('click', async () => {
    await fillDevices(true);
    const sel = $('#cam-select');
    const n = sel.options.length - 1;
    toast(n > 1 ? `カメラが ${n} 台見つかりました。一覧から選んでください` : 'カメラは1台だけ見つかりました。スマホをつないだら、もう一度押してください', 4500);
    sel.focus();
  });
  fillDevices(false);
  paintCloudMeter();
  $('#start').addEventListener('click', startRecording);
  $('#import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) importVideo(f);
  });
}

/* ---- スマホの画面録画（OS の「画面収録」で録って取り込む） ---- */

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const isAndroid = () => /Android/.test(navigator.userAgent);

function phoneTip() {
  const steps = isIOS()
    ? `<li>画面の右上から下へスワイプして、コントロールセンターを開く</li>
       <li>「画面収録」ボタン（●）を<b>長押し</b>して、マイクを<b>オン</b>にしてから「収録を開始」</li>
       <li>終わったら画面上の赤い表示をタップして停止（写真アプリに保存されます）</li>
       <li>下の「動画を取り込む」から、その動画を選ぶ</li>`
    : isAndroid()
      ? `<li>画面の上から2回下へスワイプして、クイック設定を開く</li>
         <li>「スクリーンレコード」を押し、音声を「マイク」にして開始</li>
         <li>終わったら通知の「停止」を押す（ギャラリーに保存されます）</li>
         <li>下の「動画を取り込む」から、その動画を選ぶ</li>`
      : `<li>この端末のブラウザは、ここから直接の画面録画に対応していません</li>
         <li>端末の画面収録機能で録ってから、下の「動画を取り込む」で選んでください</li>
         <li>パソコンの Chrome / Edge なら、ここから直接画面を録画できます</li>`;
  return `<div class="phone-tip"><h3>スマホの画面を録るには</h3><ol>${steps}</ol><p class="note">取り込んだ動画も、共有リンク・コメント・ダウンロードが使えます。テロップは自動では付かないので、動画の画面で追加してください。</p></div>`;
}

// 動画ファイルを取り込んで、録画と同じように扱えるようにする
async function importVideo(file) {
  if (rec) return;
  if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) return toast('動画ファイルを選んでください', 4000);
  askPersist();
  const btn = $('#import');
  btn.disabled = true;
  btn.textContent = '取り込んでいます…';
  try {
    // .mov（iPhone）は中身が MP4 と同じ仕組みなので、MP4 として扱う
    const mime = /webm/.test(file.type) || /\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4';
    const info = await probeVideo(file);
    const id = newId();
    await store.addChunk(id, 0, file);
    let r = {
      id,
      title: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || '取り込んだ動画',
      createdAt: file.lastModified || Date.now(),
      status: 'done',
      local: true,
      imported: true,
      mime,
      width: info.width,
      height: info.height,
      duration: info.duration,
      cues: [],
      thumb: info.thumb,
      size: file.size,
      hevc: await looksHevc(file),
    };
    r = await finalize(r); // 細切れ MP4 なら普通の MP4 に組み直す（普通の MP4 はそのまま）
    await store.put(r);
    location.hash = `v=${id}`;
    if (cloud.getConfig()?.auto) startUpload(id);
  } catch (e) {
    toast(e.message || '動画を取り込めませんでした', 5000);
  } finally {
    if (document.body.contains(btn)) {
      btn.disabled = false;
      btn.textContent = '動画を取り込む';
    }
  }
}

// 動画の長さ・大きさ・サムネイルを調べる
function probeVideo(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const url = URL.createObjectURL(file);
    const done = (out, err) => {
      URL.revokeObjectURL(url);
      err ? reject(err) : resolve(out);
    };
    let duration = 0;
    let finished = false;
    const finish = (out, err) => {
      if (finished) return;
      finished = true;
      done(out, err);
    };
    v.onerror = () => finish(null, new Error('この動画は、このブラウザでは読み込めませんでした'));
    v.onloadedmetadata = () => {
      duration = isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.min(1, duration / 3 || 0.1);
      // スマホのブラウザでは場面の移動が終わらないことがあるので、待ちすぎずに進む
      setTimeout(() => finish({ width: v.videoWidth || 0, height: v.videoHeight || 0, duration: Math.round(duration * 1000), thumb: null }), 5000);
    };
    v.onseeked = () => {
      const w = v.videoWidth, h = v.videoHeight;
      let thumb = null;
      try {
        if (w && h) {
          const c = document.createElement('canvas');
          c.width = 480;
          c.height = Math.round((480 * h) / w);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          thumb = c.toDataURL('image/jpeg', 0.78);
        }
      } catch {}
      finish({ width: w || 0, height: h || 0, duration: Math.round(duration * 1000), thumb });
    };
    v.src = url;
  });
}

// iPhone のカメラ動画などに多い HEVC（H.265）かどうか。見る人の環境によっては再生できない
async function looksHevc(file) {
  const scan = async (start, end) => {
    const buf = new Uint8Array(await file.slice(start, end).arrayBuffer());
    for (let i = 0; i + 4 <= buf.length; i++) {
      if (buf[i] === 0x68 && buf[i + 1] === 0x76 && buf[i + 2] === 0x63 && buf[i + 3] === 0x31) return true; // hvc1
      if (buf[i] === 0x68 && buf[i + 1] === 0x65 && buf[i + 2] === 0x76 && buf[i + 3] === 0x31) return true; // hev1
    }
    return false;
  };
  try {
    const n = 4 * 1024 * 1024;
    return (await scan(0, Math.min(file.size, n))) || (file.size > n && (await scan(Math.max(0, file.size - n), file.size)));
  } catch {
    return false;
  }
}

// たたんだ詳細設定の横に、今の設定を短く出す
function paintMore() {
  const sum = $('#more-sum');
  if (!sum) return;
  const s = readSetup();
  const cam = $('#cam-select')?.selectedOptions[0];
  sum.textContent = s.quality === 'saver' ? '節約' : '標準';
}

function readSetup() {
  const v = (n) => document.querySelector(`input[name=${n}]:checked`)?.value;
  return {
    mode: v('mode'),
    corner: v('corner'),
    quality: v('quality'),
    captions: $('#captions').checked,
    camId: $('#cam-select')?.value || '',
    micId: $('#mic-select')?.value || '',
    mirror: $('#mirror')?.checked ?? true,
    rotate: loadPrefs().rotate || 0,
  };
}

/* ---- カメラ・マイクの選択とプレビュー ---- */

// ask=true のときは、名前を出すために一度だけ使用許可を求める
async function fillDevices(ask) {
  const camSel = $('#cam-select');
  const micSel = $('#mic-select');
  if (!camSel || !navigator.mediaDevices?.enumerateDevices) return;
  if (ask) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch {
      toast('カメラとマイクの使用が許可されませんでした', 4000);
    }
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  const p = loadPrefs();
  const named = devices.some((d) => d.label);
  const fill = (sel, kind, saved, unnamed) => {
    const list = devices.filter((d) => d.kind === kind && d.deviceId);
    sel.innerHTML = '';
    const def = new Option(named ? 'パソコンの既定のもの' : unnamed, '');
    sel.append(def);
    list.forEach((d, i) => sel.append(new Option(d.label || `${kind === 'videoinput' ? 'カメラ' : 'マイク'} ${i + 1}`, d.deviceId)));
    sel.value = list.some((d) => d.deviceId === saved) ? saved : '';
  };
  fill(camSel, 'videoinput', p.camId, '既定のカメラ（ほかのカメラは「カメラを選ぶ」で表示）');
  camSel.append(new Option(phoneCam.live ? 'スマホのカメラ（接続中）' : 'スマホをカメラにする（QRコード）', 'phone'));
  if (p.camId === 'phone') camSel.value = 'phone';
  fill(micSel, 'audioinput', p.micId, '既定のマイク');
  $('#list-devices').textContent = named ? '一覧を更新' : 'マイクの名前を表示する';
  const pick = $('#pick-camera');
  if (pick) pick.textContent = named ? '一覧を更新' : 'カメラを選ぶ';
  paintMore();
  if (named) startPreview();
}
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  if (!rec && $('#cam-select')) fillDevices(false);
});

// 録画前に、選んだカメラの映り方を確かめられるようにする
let preview = null;
async function startPreview() {
  stopPreview();
  const stage = $('#stage');
  const s = readSetup();
  if (!stage || rec || s.mode === 'screen') return;
  const token = {};
  preview = { token, stream: null };
  if (s.camId === 'phone' && !phoneCam.live) return;
  try {
    // スマホのカメラは借りている映像なので、プレビューを閉じても止めない
    const fromPhone = s.camId === 'phone';
    const stream = fromPhone
      ? phoneCam.stream
      : await navigator.mediaDevices.getUserMedia({
          video: s.camId ? { deviceId: { exact: s.camId } } : { facingMode: 'user' },
        });
    if (preview?.token !== token) return fromPhone || stream.getTracks().forEach((t) => t.stop());
    preview.stream = fromPhone ? null : stream;
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.srcObject = stream;
    v.play().catch(() => {});
    // 録画と同じ向き・反転で見せるため、キャンバスに描く
    const c = document.createElement('canvas');
    c.className = 'preview';
    c.width = 1280;
    c.height = 720;
    const ctx = c.getContext('2d');
    const draw = () => {
      if (preview?.token !== token) return;
      ctx.fillStyle = '#111';
      ctx.fillRect(0, 0, c.width, c.height);
      drawCam(ctx, v, 0, 0, c.width, c.height, {
        cover: s.mode === 'cam',
        mirror: s.mode === 'both' && s.mirror,
        rotate: s.rotate || 0,
      });
      preview.raf = requestAnimationFrame(draw);
    };
    draw();
    stage.append(c);
    const label = el(`<span class="preview-label">カメラの確認中（まだ録画していません）</span>`);
    stage.append(label);
    $('#stage-empty').hidden = true;
  } catch {
    if (preview?.token === token) preview = null;
  }
}
function stopPreview() {
  if (preview?.raf) cancelAnimationFrame(preview.raf);
  preview?.stream?.getTracks().forEach((t) => t.stop());
  preview = null;
  document.querySelectorAll('#stage video.preview, #stage canvas.preview, #stage .preview-label').forEach((n) => n.remove());
  const empty = $('#stage-empty');
  if (empty && !rec) empty.hidden = false;
}

/* ---- スマホをカメラにする（QR コード） ---- */

async function openPhoneDialog() {
  const d = $('#phone-dialog');
  const status = $('#phone-status');
  const qr = $('#phone-qr');
  const link = $('#phone-link');
  qr.innerHTML = '';
  link.value = '';
  status.textContent = '準備しています…';
  status.className = 'note';
  if (!d.open) d.showModal();
  try {
    const url = await phoneCam.begin();
    link.value = url;
    qr.innerHTML = await qrSvg(url);
    status.textContent = 'スマホでこの QR コードを読み取ってください（15分まで有効）';
  } catch (e) {
    status.textContent = e.message;
    status.className = 'warn';
  }
}

phoneCam.on((state, extra) => {
  const d = $('#phone-dialog');
  const status = $('#phone-status');
  if (state === 'connected') {
    if (d?.open) d.close('connected');
    toast('スマホのカメラとつながりました', 4000);
    const sel = $('#cam-select');
    if (sel) {
      const opt = [...sel.options].find((o) => o.value === 'phone');
      if (opt) opt.textContent = 'スマホのカメラ（接続中）';
      sel.value = 'phone';
      savePrefs(readSetup());
      startPreview();
    }
  }
  if (state === 'unstable' && rec) toast('スマホとの接続が不安定です。同じ Wi-Fi か確かめてください', 4000);
  if (state === 'closed') {
    if (d?.open && status) {
      status.textContent = extra.expired ? 'QR コードの期限が切れました。「作り直す」を押してください' : 'つながりませんでした。スマホとパソコンが同じ Wi-Fi か確かめて、「作り直す」を押してください';
      status.className = 'warn';
    } else {
      toast('スマホのカメラとの接続が切れました', 5000);
    }
    const opt = [...($('#cam-select')?.options || [])].find((o) => o.value === 'phone');
    if (opt) opt.textContent = 'スマホをカメラにする（QRコード）';
  }
});

$('#phone-retry').addEventListener('click', openPhoneDialog);
$('#phone-copy').addEventListener('click', () => copyText($('#phone-link').value, $('#phone-link')));
$('#phone-dialog').addEventListener('close', () => {
  // つながらないまま閉じたら、元のカメラに戻す
  if (!phoneCam.live) {
    phoneCam.close();
    const sel = $('#cam-select');
    if (sel && sel.value === 'phone') {
      sel.value = '';
      savePrefs(readSetup());
      startPreview();
    }
  }
});

/* ================= 録画の流れ ================= */

let releaseLock = null;
let progressTimer = null;

async function startRecording() {
  if (!pickMime()) return showWarn('このブラウザは録画に対応していません。Chrome か Edge で開いてください');
  const p = readSetup();
  savePrefs(p);
  askPersist();
  const canvas = $('#canvas');
  const id = newId();
  const usePhone = p.camId === 'phone' && p.mode !== 'screen';
  if (usePhone && !phoneCam.live) return openPhoneDialog();
  stopPreview();
  rec = new Recorder({
    mode: p.mode,
    camCorner: p.corner,
    captions: p.captions,
    quality: p.quality,
    camId: p.camId === 'phone' ? '' : p.camId,
    camStream: usePhone ? phoneCam.stream : null,
    micId: p.micId,
    mirror: p.mirror,
    camRotate: p.rotate || 0,
    onTick: (ms) => updateTimer(ms),
    onLive: (t) => setLive(t),
    onWarn: (m) => toast(m, 4000),
    onEnded: () => rec && rec.state !== 'idle' && finishRecording(),
    onChunk: (seq, blob) => store.addChunk(id, seq, blob),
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

  // 録画中はロックを持っておく（別のタブが「中断された録画」と勘違いしないように）
  recId = id;
  if (navigator.locks) {
    const held = new Promise((r) => (releaseLock = r));
    navigator.locks.request(`onetake-rec-${id}`, () => held);
  }
  // 録画が始まる瞬間にメモへ移る（操作は上に戻るか「小窓で操作する」で）
  $('#memo')?.scrollIntoView({ behavior: 'instant', block: 'start' });
  rec.start();
  await store.put({
    id,
    title: `録画 ${fmtDate(Date.now())}`,
    createdAt: Date.now(),
    status: 'recording',
    local: true,
    mime: rec.mime,
    width: canvas.width,
    height: canvas.height,
    duration: 0,
    cues: [],
    thumb: null,
  });
  // 落ちたときのために、テロップと長さを10秒ごとに保存
  progressTimer = setInterval(() => {
    if (!rec || rec.state === 'idle' || rec.state === 'stopping') return;
    const pr = rec.progress();
    patch(id, { duration: pr.duration, cues: pr.cues, thumb: pr.thumb || null });
  }, 10000);
  syncRecBar();
}

function endRecordingSession() {
  clearInterval(progressTimer);
  releaseLock?.();
  releaseLock = null;
  recId = null;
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
        <button class="btn btn-sm wide" id="float" type="button" ${'documentPictureInPicture' in window ? '' : 'hidden'}>小窓で操作する</button>
        <button class="btn btn-sm btn-ghost wide" id="rec-rotate" type="button" ${rec.mode === 'screen' ? 'hidden' : ''}>カメラの向きを回転</button>
        <button class="btn btn-sm btn-ghost btn-danger wide" id="discard" type="button">やめて破棄</button>
      </div>
      <p class="note">一時停止中は録画されません。「再開」で続きから撮れます。${rec.captions && canCaption() ? '話した言葉は裏で文字にしていて、録り終わったあとに全文を見られます。' : ''}</p>
    </div>`;
  $('#pause').addEventListener('click', togglePause);
  $('#finish').addEventListener('click', finishRecording);
  $('#discard').addEventListener('click', discardRecording);
  $('#float').addEventListener('click', openPip);
  $('#rec-rotate').addEventListener('click', () => {
    if (!rec) return;
    rec.camRotate = ((rec.camRotate || 0) + 90) % 360;
    savePrefs({ ...loadPrefs(), rotate: rec.camRotate });
  });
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
    root.querySelector('#rec-status')?.classList.toggle('paused', paused);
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
  const id = recId;
  if (r.state !== 'recording' && r.state !== 'paused') {
    r.dispose();
    rec = null;
    endRecordingSession();
    closePip();
    return renderHome();
  }
  $('#panel').innerHTML = `<div class="recbar"><div class="rec-status paused"><span class="dot"></span>保存しています…</div><p class="note">長い録画は少し時間がかかります。</p></div>`;
  closePip();
  const out = await r.finish();
  rec = null;
  // 話しながらの文字起こしで1文字も取れなかったときは、詳細画面で録画の音声から自動で文字にする
  let saved = await patch(id, { duration: out.duration, cues: out.cues, capInfo: out.capInfo, autoAsr: !!out.capInfo?.on && !out.cues.length, thumb: out.thumb, mime: out.mime });
  saved = await finalize(saved);
  saved.status = 'done';
  saved.size = (await videoBlob(saved))?.size || 0;
  await store.put(saved);
  endRecordingSession();
  location.hash = `v=${id}`;
  if (cloud.getConfig()?.auto) startUpload(id);
}

async function discardRecording() {
  if (!rec) return;
  const ok = await ask('この録画を破棄しますか？', 'ここまで撮った内容は保存されません。', [{ value: 'yes', label: '破棄する', kind: 'btn-primary' }]);
  if (ok !== 'yes' || !rec) return;
  const id = recId;
  rec.dispose();
  rec = null;
  endRecordingSession();
  closePip();
  await store.del(id);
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
  if ((rec && rec.state !== 'idle') || [...uploads.values()].some((u) => u.running)) e.preventDefault();
});

/* ================= 詳細（再生・テロップ修正・共有） ================= */

let detailCleanup = null;

async function renderDetail(id) {
  const r = await store.get(id);
  if (!r || r.status !== 'done') {
    view.innerHTML = `<div class="empty">この録画は見つかりませんでした。<a href="./">一覧へ戻る</a></div>`;
    return;
  }
  if (r.youtube) return renderYouTubeDetail(r);
  // 古いやり方で組み直した録画は、今のやり方で組み直す（iPhone で再生できるように）
  const fixed = await refreshFlat(r);
  if (fixed !== r) Object.assign(r, fixed);
  const cfg = cloud.getConfig();
  const blob = r.local !== false ? await videoBlob(r) : null;
  const remote = !blob && r.cloud?.done && cfg ? cloud.publicUrl(cfg, id, `video.${extFor(r.mime)}`) : null;
  const src = blob ? URL.createObjectURL(blob) : remote;
  if (!src) {
    view.innerHTML = `<div class="empty">この動画のデータが見つかりません。クラウドの設定を確かめてください。<a href="./">一覧へ戻る</a></div>`;
    return;
  }

  view.innerHTML = `
    <div class="detail">
      <div class="detail-main">
        <a href="./" class="back">← 一覧</a>
        <input class="title-input" id="title" aria-label="タイトル">
        <div id="player"></div>
        <div class="toolbar"><span class="note" id="info"></span></div>
        <div class="toolbar">
          <button class="btn btn-primary" id="dl-video" type="button">ダウンロード</button>
          <button class="btn" id="dl-burn" type="button">テロップ入りで書き出す</button>
          <button class="btn" id="dl-srt" type="button">字幕ファイル（.srt）</button>
          <button class="btn btn-ghost btn-danger" id="delete" type="button">削除</button>
        </div>
        <p class="note" id="format-note" hidden></p>
        <div class="box" id="burn-box" hidden>
          <h3>テロップ入りの動画を作っています</h3>
          <p class="note">動画と同じ長さの時間がかかります（1時間の動画なら約1時間）。このタブは開いたままにしてください。</p>
          <div class="progress"><i id="burn-bar"></i></div>
          <button class="btn btn-sm" id="burn-cancel" type="button" style="align-self:flex-start">中止</button>
        </div>
      </div>
      <aside class="side">
        <div class="box" id="share-box"></div>
        <div class="box" id="comment-box" hidden></div>
        <div class="box" id="yt-box"></div>
        <div class="box">
          <div class="box-head"><h3>文字起こし</h3><button class="btn btn-sm btn-primary" id="copy-text" type="button">全文をコピー</button></div>
          <textarea class="transcript-text" id="transcript" readonly aria-label="文字起こしの全文"></textarea>
          <div class="toolbar">
            <label class="check"><input type="checkbox" id="with-time">時刻をつける</label>
            <button class="link" id="save-text" type="button">テキストで保存（.txt）</button>
          </div>
          <div class="asr" id="asr" hidden>
            <button class="btn btn-sm" id="asr-go" type="button">録画の音声から文字起こしする</button>
            <div class="progress" id="asr-progress" hidden><i id="asr-bar"></i></div>
            <p class="note" id="asr-stage"></p>
            <button class="btn btn-sm btn-ghost" id="asr-cancel" type="button" hidden>中止</button>
          </div>
        </div>
        <div class="box">
          <h3>テロップを直す</h3>
          <p class="note">直すと自動で保存されます。</p>
          <div class="cues" id="cues"></div>
          <button class="btn btn-sm" id="add-cue" type="button" style="align-self:flex-start">＋ 今の位置にテロップを追加</button>
        </div>
      </aside>
    </div>`;

  const title = $('#title');
  title.value = r.title;
  title.addEventListener('change', async () => {
    const t = title.value.trim();
    if (!t) return (title.value = r.title);
    r.title = t;
    const cur = await patch(id, { title: t });
    if (cur?.cloud?.done) syncMeta(id);
  });
  const where = blob ? (r.cloud?.done ? 'この端末とクラウドに保存' : 'この端末に保存') : 'クラウドに保存（この端末にはありません）';
  const fmt = formatInfo(r);
  $('#info').textContent = `${fmtTime(r.duration)}・${fmtSize(r.size || blob?.size || 0)}・${r.width ? `${r.width}×${r.height}・` : ""}${fmt.label}・${where}`;
  $('#dl-video').textContent = fmt.mp4 ? 'MP4でダウンロード' : 'WebMでダウンロード';
  if (fmt.caution) {
    $('#format-note').textContent = fmt.caution;
    $('#format-note').hidden = false;
  }

  const player = mountPlayer($('#player'), {
    src,
    cues: r.cues,
    poster: r.thumb,
    crossOrigin: !!remote,
    onTime: (ms, c) => highlight(c),
  });
  fixDuration(player.video);

  // テロップ編集
  const list = $('#cues');
  // 文字起こしの全文（テロップをつなげたもの）
  const transcriptText = () => {
    const withTime = $('#with-time').checked;
    const lines = r.cues.filter((c) => c.text.trim()).map((c) => (withTime ? `[${fmtTime(c.start)}] ${c.text.trim()}` : c.text.trim()));
    if (withTime) return lines.join('\n');
    // 録画の音声から作ったテロップは句読点が付いているので、そのままつなげて文の終わりで改行する
    if (r.cuesFrom === 'asr') return lines.join('').replace(/([。！？!?])(?=.)/g, '$1\n');
    return joinSentences(lines);
  };
  const paintTranscript = () => {
    const t = transcriptText();
    $('#transcript').value =
      t ||
      (canAsr()
        ? '文字起こしはまだありません。下の「録画の音声から文字起こしする」で、録れた音声から文字にできます。'
        : r.imported
          ? '文字起こしはまだありません。取り込んだ動画には、テロップは自動で付きません。下の「＋ 今の位置にテロップを追加」で付けられます。'
          : noTranscriptReason(r.capInfo));
    $('#copy-text').disabled = !t;
    $('#save-text').hidden = !t;
  };
  $('#with-time').addEventListener('change', paintTranscript);
  $('#copy-text').addEventListener('click', async () => {
    const t = transcriptText();
    try {
      await navigator.clipboard.writeText(t);
      toast('文字起こしをコピーしました');
    } catch {
      $('#transcript').select();
      toast('選択された文字をコピーしてください');
    }
  });
  $('#save-text').addEventListener('click', () => {
    downloadBlob(new Blob([transcriptText() + '\n'], { type: 'text/plain;charset=utf-8' }), `${safeFilename(r.title)}_文字起こし.txt`);
  });
  paintTranscript();
  const saveCues = async () => {
    paintTranscript();
    const cur = await patch(id, { cues: r.cues });
    if (cur?.cloud?.done) syncMeta(id);
  };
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
      ta.addEventListener('change', saveCues);
      row.querySelector('.x').addEventListener('click', () => {
        r.cues.splice(i, 1);
        player.setCues(r.cues);
        drawCues();
        saveCues();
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
    player.setCues(r.cues);
    drawCues();
    list.querySelector(`.cue[data-i="${r.cues.indexOf(c)}"] textarea`)?.focus();
  });

  // ダウンロード
  const base = safeFilename(r.title);
  $('#dl-video').addEventListener('click', () => {
    if (blob) return downloadBlob(blob, `${base}.${extFor(r.mime)}`);
    // クラウドにしかない動画は、Worker からタイトル名のファイルとして受け取る
    const a = document.createElement('a');
    a.href = `${remote}?dl=${encodeURIComponent(`${base}.${extFor(r.mime)}`)}`;
    a.click();
  });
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
      const out = await burnIn(blob || remote, r.cues, {
        mimeType: pickMime() || r.mime,
        bitrate: r.width > 1300 ? QUALITY.standard.bitrate : QUALITY.saver.bitrate,
        signal: burnCtl.signal,
        onProgress: (f) => ($('#burn-bar').style.width = `${Math.round(f * 100)}%`),
      });
      const flat = /mp4/.test(out.type) ? await flattenMp4(out).catch(() => null) : null;
      downloadBlob(flat ? flatBlob(out, flat) : out, `${base}_テロップ入り.${extFor(out.type)}`);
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
    const cur = await store.get(id);
    const inCloud = cur.cloud?.done;
    const hasLocal = cur.local !== false;
    const buttons = [];
    if (inCloud && hasLocal) buttons.push({ value: 'local', label: 'この端末からだけ消す' });
    buttons.push({ value: 'all', label: inCloud ? 'クラウドからも消す' : '削除する', kind: 'btn-primary' });
    const body = inCloud
      ? '「この端末からだけ消す」なら、クラウドの動画と共有リンクは残ります（空き容量を増やしたいとき用）。「クラウドからも消す」と共有リンクも見られなくなり、元に戻せません。'
      : '元に戻せません。';
    const choice = await ask('この録画を削除しますか？', body, buttons);
    if (!choice) return;
    try {
      if (choice === 'local') {
        await store.delChunks(id);
        await patch(id, { local: false, blob: undefined, flat: undefined });
        toast('この端末から消しました。クラウドには残っています');
        return renderDetail(id);
      }
      if (inCloud) await cloud.removeCloud(id);
      await store.del(id);
      toast('削除しました');
      location.hash = '';
    } catch (e) {
      toast(e.message, 4000);
    }
  });

  // 録画の音声から文字起こし（このパソコンの中で Whisper を動かす）
  let asrCtl = null;
  const hasText = () => r.cues.some((c) => c.text.trim());
  // 別の画面に移ったあとに書き換えないよう、この画面の部品をつかんでおく
  const asrBox = $('#asr'), asrGo = $('#asr-go'), asrBar = $('#asr-bar'), asrStage = $('#asr-stage');
  const paintAsr = (msg) => {
    if (!document.body.contains(asrBox)) return;
    asrBox.hidden = !canAsr();
    asrGo.hidden = !!asrCtl;
    asrGo.textContent = hasText() ? '録画の音声から作り直す' : '録画の音声から文字起こしする';
    asrGo.className = `btn btn-sm ${hasText() ? 'btn-ghost' : 'btn-primary'}`;
    $('#asr-progress').hidden = !asrCtl;
    $('#asr-cancel').hidden = !asrCtl;
    asrStage.textContent =
      msg ?? (hasText() ? '' : 'このパソコンの中で文字にします（音声はどこにも送りません）。初回だけ、文字起こし用のデータ（約250MB）を読み込みます。');
  };
  const runAsr = async (auto = false) => {
    if (asrCtl || !canAsr()) return;
    if (!auto && hasText()) {
      const ok = await ask('テロップを作り直しますか？', '今のテロップ（直したところも含めて）は、録画の音声から作ったものに置き換わります。', [{ value: 'yes', label: '作り直す', kind: 'btn-primary' }]);
      if (ok !== 'yes') return;
    }
    asrCtl = new AbortController();
    const ctl = asrCtl;
    paintAsr('準備しています');
    asrBar.style.width = '0%';
    if (!hasText()) $('#transcript').value = '録画の音声から文字にしています。終わるまで、このページを開いたままにしてください。';
    try {
      const data = blob || (await (await fetch(remote)).blob());
      const cues = await transcribe(data, {
        signal: ctl.signal,
        onStage: (t) => (asrStage.textContent = t),
        onProgress: (f) => (asrBar.style.width = `${Math.round(f * 100)}%`),
      });
      r.cues = cues;
      r.cuesFrom = 'asr';
      const cur = await patch(id, { cues, cuesFrom: 'asr', autoAsr: false });
      if (cur?.cloud?.done) syncMeta(id);
      asrCtl = null;
      if (!document.body.contains(asrBox)) return;
      player.setCues(r.cues);
      drawCues();
      paintTranscript();
      paintAsr(cues.length ? '' : '話し声が見つかりませんでした。');
      toast(cues.length ? '文字起こしができました' : '話し声が見つかりませんでした', 4000);
    } catch (e) {
      asrCtl = null;
      if (document.body.contains(asrBox)) paintTranscript();
      if (e.name === 'AbortError') return paintAsr('中止しました。');
      await patch(id, { autoAsr: false }).catch(() => {});
      paintAsr(e.message || '文字にできませんでした');
    }
  };
  $('#asr-go').addEventListener('click', () => runAsr());
  $('#asr-cancel').addEventListener('click', () => asrCtl?.abort());
  paintAsr();
  if (r.autoAsr && !hasText()) runAsr(true);

  const paintShare = () => renderShareBox(id);
  listeners.add(paintShare);
  detailCleanup = () => {
    asrCtl?.abort();
    listeners.delete(paintShare);
    if (blob) URL.revokeObjectURL(src);
  };
  paintShare();
  renderYouTubeBox(r, blob, remote);
}

// テロップの区切りを、読みやすい文章につなげる（文末なら改行、途中なら句点を補う）
function joinSentences(lines) {
  let out = '';
  for (const l of lines) {
    if (!out) out = l;
    else if (/[。！？!?]$/.test(out)) out += '\n' + l;
    else out += '。' + l;
  }
  if (out && !/[。！？!?]$/.test(out)) out += '。';
  return out;
}

/* ---- YouTube に保管（非公開） ---- */

function renderYouTubeBox(r, blob, remote) {
  const box = $('#yt-box');
  if (!box) return;
  const cfg = cloud.getConfig();

  // 予約済み: パソコンを閉じても、クラウドから YouTube に送られる
  if (r.ytQueue) {
    box.innerHTML = `
      <h3>YouTube に保管（予約済み）</h3>
      <p class="note">${
        r.ytQueue.error
          ? `止まっています：${String(r.ytQueue.error).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}<br>直ると、次の見回りで自動で続きをします。`
          : r.cloud?.done
            ? 'クラウドから YouTube に非公開で送ります。3時間ごとの見回りで送るので、パソコンを閉じたりスリープにしても大丈夫です。送り終わると、クラウドとこの端末から動画が消えます。'
            : 'クラウドに送り終わったら、見回りが YouTube に送ります。クラウドへの送信が終わるまでは、このページを開いたままにしてください。'
      }</p>
      <button class="btn btn-sm" id="yt-cancel" type="button" style="align-self:flex-start">予約をやめる</button>`;
    $('#yt-cancel').addEventListener('click', async () => {
      const cur = await patch(r.id, { ytQueue: null });
      if (cur.cloud?.done && cloud.getConfig()) await cloud.putMeta(cur).catch((e) => toast(e.message, 4000));
      toast('YouTube への予約をやめました');
      renderYouTubeBox(cur, blob, remote);
      listeners.forEach((fn) => fn(r.id));
    });
    return;
  }

  const ready = !!yt.getClientId();
  box.innerHTML = `
    <h3>YouTube に保管</h3>
    <p class="note">${
      cfg
        ? '非公開で YouTube に送り、テロップも字幕として付けます。終わったら、クラウドとこの端末から動画を消して空きを作ります。「予約」なら、パソコンを閉じたりスリープにしても、クラウドから送られます（3時間ごとの見回り）。'
        : ready
          ? '非公開で YouTube にアップロードし、テロップも字幕として付けます。終わったら、この端末から動画を消して空きを作ります。'
          : '最初に一度だけ、Google の設定が必要です（5分ほど）。'
    }</p>
    <div class="progress" id="yt-progress" hidden><i id="yt-bar"></i></div>
    <p class="note" id="yt-stage" hidden></p>
    <div class="row" style="display:flex;gap:8px;flex-wrap:wrap">
      ${cfg ? '<button class="btn btn-primary" id="yt-queue" type="button">YouTube に保管を予約（パソコンを閉じてもOK）</button>' : ''}
      <button class="btn ${cfg ? 'btn-sm' : ready ? 'btn-primary' : ''}" id="yt-go" type="button">${ready ? (cfg ? '今すぐこのパソコンから送る' : 'YouTube に保管（非公開）') : 'YouTube の設定をする'}</button>
    </div>`;

  $('#yt-queue')?.addEventListener('click', async () => {
    const ok = await ask(
      'YouTube への保管を予約しますか？',
      `クラウドから非公開で YouTube に送ります。3時間ごとの見回りで送るので、パソコンを閉じても大丈夫です。送り終わると、クラウドとこの端末からこの動画を消します（YouTube からはいつでも見られます）。共有リンクは見られなくなります。${r.cloud?.done ? '' : '　まだクラウドに送っていないので、先にクラウドへ送ります。送り終わるまではこのページを開いたままにしてください。'}`,
      [{ value: 'yes', label: '予約する', kind: 'btn-primary' }],
    );
    if (ok !== 'yes') return;
    try {
      const cur = await patch(r.id, { ytQueue: { at: Date.now(), error: null } });
      if (cur.cloud?.done) await cloud.putMeta(cur);
      else startUpload(r.id); // 送り終わったときの meta.json に予約の目印が入る
      toast('YouTube への保管を予約しました', 4000);
      renderYouTubeBox(cur, blob, remote);
      listeners.forEach((fn) => fn(r.id));
    } catch (e) {
      await patch(r.id, { ytQueue: null }).catch(() => {});
      toast(e.message || '予約できませんでした', 6000);
    }
  });

  $('#yt-go').addEventListener('click', async () => {
    if (!yt.getClientId()) return openSettings(() => renderYouTubeBox(r, blob, remote), true);
    const btn = $('#yt-go');
    btn.disabled = true;
    try {
      // 先に Google の許可をもらう（ボタンを押した直後でないとポップアップが開かない）
      await yt.signIn();
      const ok = await ask(
        'YouTube に保管しますか？',
        '非公開でアップロードし、終わったらクラウドとこの端末からこの動画を消します（YouTube からはいつでも見られます）。共有リンクは見られなくなります。',
        [{ value: 'yes', label: '保管する', kind: 'btn-primary' }],
      );
      if (ok !== 'yes') return;
      $('#yt-progress').hidden = false;
      const stage = $('#yt-stage');
      stage.hidden = false;
      stage.textContent = '動画を準備しています';
      const data = blob || (await (await fetch(remote)).blob());
      const res = await yt.uploadPrivate(r, data, {
        onProgress: (f) => ($('#yt-bar').style.width = `${Math.round(f * 100)}%`),
        onStage: (s) => (stage.textContent = s),
      });
      stage.textContent = 'クラウドとこの端末から消しています';
      await moveToYouTube(r.id, res);
      toast(res.captions || !r.cues?.length ? 'YouTube に保管しました（非公開）' : 'YouTube に保管しました。字幕は付けられませんでした', 5000);
      renderDetail(r.id);
    } catch (e) {
      toast(e.message || 'YouTube に保管できませんでした', 6000);
      if (document.body.contains(btn)) btn.disabled = false;
    }
  });
}

// YouTube に移したあと: クラウドの動画・この端末の動画を消し、YouTube の場所だけ残す
async function moveToYouTube(id, res) {
  const cur = await patch(id, { youtube: { id: res.id, url: res.url, studio: res.studio, at: Date.now() } });
  if (cur.cloud?.done && cloud.getConfig()) {
    await cloud.removeCloud(id);
    // 一覧を別の端末でも戻せるように、小さな目印（meta.json）だけ残す
    await cloud.putMeta(cur).catch(() => {});
  }
  await store.delChunks(id);
  await patch(id, { local: false, blob: undefined, flat: undefined, upload: undefined, pendingUpload: false });
}

// 見回り（GitHub Actions）が YouTube に送り終えたもの: クラウド側は見回りが片付けているので、この端末の動画だけ消す
async function finishYouTube(id, y) {
  await patch(id, { youtube: { id: String(y.id || ''), url: String(y.url), studio: y.studio ? String(y.studio) : null, at: Date.now() }, ytQueue: null });
  await store.delChunks(id);
  await patch(id, { local: false, blob: undefined, flat: undefined, upload: undefined, pendingUpload: false });
}

function renderYouTubeDetail(r) {
  view.innerHTML = `
    <div class="detail">
      <div class="detail-main">
        <a href="./" class="back">← 一覧</a>
        <h1 class="title-static" id="yt-title"></h1>
        <div class="yt-card">
          <div class="thumb"><img alt="" id="yt-thumb"><span class="dur" id="yt-dur"></span></div>
          <div class="yt-body">
            <span class="badge-yt">YouTube に保管済み（非公開）</span>
            <p class="note">この動画は YouTube に移しました。見るときは、YouTube にログインした状態で開いてください。</p>
            <div class="toolbar">
              <a class="btn btn-primary" id="yt-open" target="_blank" rel="noopener">YouTube で見る</a>
              <a class="btn" id="yt-studio" target="_blank" rel="noopener">YouTube Studio で編集</a>
            </div>
          </div>
        </div>
        <div class="toolbar"><button class="btn btn-ghost btn-danger" id="yt-forget" type="button">一覧から外す</button></div>
      </div>
    </div>`;
  $('#yt-title').textContent = r.title;
  const img = $('#yt-thumb');
  if (r.thumb && r.thumb.startsWith('data:')) img.src = r.thumb;
  else img.remove();
  $('#yt-dur').textContent = fmtTime(r.duration);
  $('#yt-open').href = r.youtube.url;
  $('#yt-studio').href = r.youtube.studio || 'https://studio.youtube.com/';
  $('#yt-forget').addEventListener('click', async () => {
    const ok = await ask('一覧から外しますか？', `YouTube の動画はそのまま残ります。${APP.name} の一覧からだけ外します。`, [{ value: 'yes', label: '外す', kind: 'btn-primary' }]);
    if (ok !== 'yes') return;
    if (r.cloud?.done && cloud.getConfig()) await cloud.removeCloud(r.id).catch(() => {});
    await store.del(r.id);
    location.hash = '';
  });
}

async function renderShareBox(id) {
  const box = $('#share-box');
  if (!box) return;
  const r = await store.get(id);
  if (!r) return;
  const cfg = cloud.getConfig();
  const up = uploads.get(id);

  renderCommentBox(id, r);
  if (r.cloud?.done && !up?.running) {
    box.innerHTML = `
      <h3>共有リンク</h3>
      <div class="fix-iphone" id="fix-iphone" hidden>
        <p class="note">この動画は、iPhone では再生できない形でクラウドに送られています。直した形で送り直すと、同じリンクのまま iPhone でも見られるようになります。</p>
        <button class="btn btn-sm btn-primary" id="reupload" type="button">iPhone で再生できるように直す</button>
      </div>
      <div class="share-url"><input readonly id="share-url" aria-label="共有リンク"><button class="btn btn-sm btn-primary" id="copy" type="button">コピー</button></div>
      <p class="note">リンクを知っている人なら誰でも見られます。</p>
      <div class="toolbar"><a class="btn btn-sm" id="open-share" target="_blank" rel="noopener">開いてみる</a><button class="btn btn-sm btn-ghost btn-danger" id="unshare" type="button">共有をやめる</button></div>`;
    const url = r.sharedUrl || cloud.watchUrl(cfg, id);
    if (r.needsReupload && r.local !== false) {
      $('#fix-iphone').hidden = false;
      $('#reupload').addEventListener('click', () => startUpload(id));
    }
    $('#share-url').value = url;
    $('#open-share').href = url;
    $('#copy').addEventListener('click', () => copyText(url, $('#share-url')));
    $('#unshare').addEventListener('click', async () => {
      const onlyCloud = r.local === false;
      const choice = await ask(
        '共有をやめますか？',
        (onlyCloud ? 'この動画はクラウドにしかないので、共有をやめると動画そのものが消えます。元に戻せません。' : 'クラウドから動画を消すので、リンクを開いても見られなくなります。この端末の録画は残ります。') +
          (r.ytQueue && !r.youtube ? '　YouTube への保管の予約も取り消されます（予約はクラウドから送る仕組みのため）。' : ''),
        [{ value: 'yes', label: onlyCloud ? '消す' : '共有をやめる', kind: 'btn-primary' }],
      );
      if (choice !== 'yes') return;
      try {
        await cloud.removeCloud(id);
        if (onlyCloud) {
          await store.del(id);
          location.hash = '';
          return;
        }
        await patch(id, { cloud: null, sharedUrl: null, ...(r.ytQueue && !r.youtube ? { ytQueue: null } : {}) });
        toast('共有をやめました');
        // 共有・YouTube の欄をどちらも今の状態で出し直す
        route();
      } catch (e) {
        toast(e.message, 4000);
      }
    });
    return;
  }

  if (up?.running) {
    box.innerHTML = `
      <h3>クラウドに保存中</h3>
      <div class="progress"><i id="up-bar"></i></div>
      <p class="note" id="up-text"></p>
      <p class="note">このタブは開いたままにしてください。</p>`;
    $('#up-bar').style.width = `${Math.round(up.progress * 100)}%`;
    const total = r.size || 0;
    $('#up-text').textContent = total ? `${fmtSize(total * up.progress)} / ${fmtSize(total)}（${Math.floor(up.progress * 100)}%）` : `${Math.floor(up.progress * 100)}%`;
    return;
  }

  const size = r.size || 0;
  box.innerHTML = `
    <h3>リンクで共有</h3>
    <p class="note">${cfg ? `クラウドに保存して、リンクを作ります${size ? `（${fmtSize(size)}）` : ''}` : '最初に一度だけ、クラウドの設定が必要です'}</p>
    <p class="warn" id="share-error" ${up?.error ? '' : 'hidden'}></p>
    <button class="btn btn-primary" id="do-share" type="button">${!cfg ? 'クラウドの設定をする' : r.upload ? '続きから送る' : up?.error ? 'もう一度送る' : 'クラウドに保存して共有リンクを作る'}</button>`;
  if (up?.error) $('#share-error').textContent = up.error;
  $('#do-share').addEventListener('click', () => {
    if (!cloud.getConfig()) return openSettings(() => renderShareBox(id));
    startUpload(id);
  });
}

// 共有ページについたコメント（本人用）
async function renderCommentBox(id, r) {
  const box = $('#comment-box');
  if (!box) return;
  if (!r.cloud?.done || !cloud.getConfig()) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <h3>コメント</h3>
    <label class="switch"><span>コメントを受け付ける</span><input type="checkbox" id="allow-comments"></label>
    <div class="comment-list" id="owner-comments"><p class="note">読み込んでいます…</p></div>
    <a class="btn btn-sm" id="reply-link" target="_blank" rel="noopener" style="align-self:flex-start">共有ページで返信する</a>`;
  $('#allow-comments').checked = r.comments !== false;
  $('#reply-link').href = r.sharedUrl || cloud.watchUrl(cloud.getConfig(), id);
  $('#allow-comments').addEventListener('change', async (e) => {
    const cur = await patch(id, { comments: e.target.checked });
    try {
      await cloud.putMeta(cur);
      toast(e.target.checked ? 'コメントを受け付けます' : 'コメントを止めました');
    } catch (err) {
      toast(err.message, 4000);
    }
  });
  const listEl = $('#owner-comments');
  const draw = (list) => {
    listEl.innerHTML = '';
    if (!list.length) return listEl.append(el(`<p class="note">まだコメントはありません。</p>`));
    for (const c of [...list].reverse()) {
      const item = el(`<div class="comment-row"><div class="comment-head"><b></b><span class="when"></span><button class="del" type="button">消す</button></div><p></p></div>`);
      item.querySelector('b').textContent = c.name + (c.owner ? '（あなた）' : '');
      item.querySelector('.when').textContent = `${c.t != null ? fmtTime(c.t) + ' の場面・' : ''}${fmtDate(c.at)}`;
      item.querySelector('p').textContent = c.text;
      item.querySelector('.del').addEventListener('click', async () => {
        const ok = await ask('このコメントを消しますか？', c.text.slice(0, 80), [{ value: 'yes', label: '消す', kind: 'btn-primary' }]);
        if (ok !== 'yes') return;
        try {
          draw((await cloud.deleteComment(id, c.id)).comments);
        } catch (err) {
          toast(err.message, 4000);
        }
      });
      listEl.append(item);
    }
  };
  const load = async () => {
    try {
      draw((await cloud.getComments(id)).comments || []);
    } catch (err) {
      listEl.innerHTML = '';
      listEl.append(el(`<p class="note">コメントを読み込めませんでした。</p>`));
    }
  };
  await load();
  // 開いている間は、新しいコメントを30秒ごとに読み直す
  clearInterval(commentTimer);
  commentTimer = setInterval(() => {
    if (!document.body.contains(listEl)) return clearInterval(commentTimer);
    if (document.visibilityState === 'visible') load();
  }, 30000);
}
let commentTimer = null;
// 共有ページを別タブで見て戻ってきたときも読み直す
document.addEventListener('visibilitychange', () => {
  const m = location.hash.match(/^#v=([a-z0-9]+)/);
  if (document.visibilityState === 'visible' && m && $('#owner-comments')) store.get(m[1]).then((r) => r && renderCommentBox(m[1], r));
});

/* ================= クラウドの設定 ================= */

async function copy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    toast('コピーできませんでした。手で選んでコピーしてください');
  }
}
// Google の設定に入れるアドレス（このアプリを置いたサイト）を表示する
document.querySelectorAll('.js-origin').forEach((el) => (el.textContent = location.origin));

$('#copy-worker').addEventListener('click', async () => {
  try {
    const code = await (await fetch(new URL('./worker/worker.js', import.meta.url))).text();
    copy(code, 'Worker のコードをコピーしました');
  } catch {
    toast('コードを読み込めませんでした');
  }
});
$('#make-token').addEventListener('click', () => {
  $('#cfg-token').value = cloud.makeToken();
  copy($('#cfg-token').value, '合言葉を作ってコピーしました。Worker の UPLOAD_TOKEN に貼ってください');
});
let afterSettings = null;
function openSettings(after, youtube = false) {
  afterSettings = after || null;
  const ytSteps = document.querySelector('#settings .yt-steps');
  if (ytSteps) ytSteps.open = youtube && !yt.getClientId();
  if (youtube) setTimeout(() => $('#cfg-yt')?.scrollIntoView({ block: 'center' }), 50);
  const cfg = cloud.getConfig();
  $('#cfg-url').value = cfg?.url || '';
  $('#cfg-token').value = cfg?.token || '';
  $('#cfg-auto').checked = cfg ? cfg.auto !== false : true;
  $('#cfg-author').value = cfg?.author || '';
  $('#cfg-yt').value = yt.getClientId();
  $('#cfg-error').hidden = true;
  document.querySelector('#settings .steps').open = !cfg; // まだのときは手順を開いておく
  $('#settings').showModal();
}
$('#open-settings').addEventListener('click', () => openSettings());
$('#cfg-save').addEventListener('click', async () => {
  const err = $('#cfg-error');
  const show = (m) => {
    err.textContent = m;
    err.hidden = false;
  };
  try {
    yt.setClientId($('#cfg-yt').value);
  } catch (e) {
    return show(e.message);
  }
  const prev = cloud.getConfig();
  let cfg;
  try {
    cfg = cloud.setConfig({ url: $('#cfg-url').value, token: $('#cfg-token').value, auto: $('#cfg-auto').checked, author: $('#cfg-author').value.trim().slice(0, 30) });
  } catch (e) {
    return show(e.message);
  }
  const btn = $('#cfg-save');
  btn.disabled = true;
  btn.textContent = '確かめています…';
  try {
    await cloud.ping(cfg);
  } catch (e) {
    if (prev) localStorage.setItem(k('cloud'), JSON.stringify(prev));
    else cloud.clearConfig();
    return show(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '保存';
  }
  $('#settings').close();
  toast('クラウドにつながりました');
  // 名前を変えたら、共有中の動画のページにも反映する
  if ((prev?.author || '') !== (cfg.author || '')) {
    store.all().then(async (rows) => {
      for (const r of rows) if (r.cloud?.done) await cloud.putMeta(r).catch(() => {});
    });
  }
  afterSettings?.();
  if (!location.hash) renderHome();
});
$('#cfg-clear').addEventListener('click', () => {
  cloud.clearConfig();
  $('#cfg-url').value = '';
  $('#cfg-token').value = '';
  toast('この端末からクラウドの設定を消しました（クラウドの動画は残っています）');
});

/* ================= ルーティング ================= */

function route() {
  if (rec && rec.state !== 'idle') return; // 録画中は画面を切り替えない
  stopPreview();
  detailCleanup?.();
  detailCleanup = null;
  const m = location.hash.match(/^#v=([a-z0-9]+)/);
  if (m) renderDetail(m[1]);
  else renderHome();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
// 設定用リンク（#setup=...）で開いたら、クラウドの設定を自動で入れる。
// リンクには合言葉が入っているので、読み取ったらすぐにアドレスから消す。
async function applySetupLink() {
  const m = location.hash.match(/^#setup=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const json = new TextDecoder().decode(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
    const { url, token, author } = JSON.parse(json);
    const cfg = cloud.setConfig({ url, token, auto: true, author: author || cloud.getConfig()?.author || '' });
    await cloud.ping(cfg);
    toast('クラウドの設定が完了しました', 4000);
  } catch (e) {
    toast(`設定用リンクを読み込めませんでした（${e.message || e}）`, 6000);
  }
}

applySetupLink().finally(() => recoverInterrupted().finally(route));

// 文字起こしがないときに、録画のときの記録から理由を出す
function noTranscriptReason(info) {
  const head = '文字起こしはまだありません。';
  if (!info) return head + '録画のときに「自動テロップ」をオンにすると、話した言葉が文字になります。';
  if (!info.on) return head + 'この動画は「自動テロップ」がオフのまま録画されていました。次からはオンにして録画してください。';
  if (info.unsupported) return head + 'このブラウザは自動テロップに対応していません。Chrome か Edge で録画してください。';
  if (info.err && CAPTION_ERRORS[info.err]) return head + '理由：' + CAPTION_ERRORS[info.err] + '。';
  if (!info.heard) {
    // 原因を調べるための記録（ブラウザの種類と、マイクの渡し方）
    const ua = info.ua || '';
    const br = /Edg\/(\d+)/.exec(ua)?.[0] || /Chrome\/(\d+)/.exec(ua)?.[0] || (/Safari\//.test(ua) ? 'Safari' : '不明');
    const memo = info.ua ? `\n\n【調べるための記録】ブラウザ: ${br}／マイクの渡し方: ${info.via || 'なし'}${info.fellBack ? '（直接渡しから切り替え）' : ''}` : '';
    return head + '「自動テロップ」はオンでしたが、言葉が1つも届きませんでした。Mac の「システム設定 → サウンド → 入力」で選ばれているマイクに声が入っているか確かめてください。' + memo;
  }
  return head;
}
