// 録画本体: 画面・カメラ・マイクを1枚のキャンバスに合成して MediaRecorder で記録する
import { workerTicker } from './util.js';
import { splitCue } from './telop.js';

export const QUALITY = {
  standard: { maxW: 1920, bitrate: 1_500_000, label: '標準' },
  saver: { maxW: 1280, bitrate: 750_000, label: '節約' },
};

export function pickMime() {
  const list = [
    // H.264 + AAC の MP4 が、どのアプリ（QuickTime、Windows のフォト、編集ソフト）でも開ける
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'video/mp4;codecs=avc1,opus',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return list.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
}

export const canScreen = () => !!navigator.mediaDevices?.getDisplayMedia;
export const canCaption = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

// 文字起こしが止まった理由（音声認識のエラー名 → 利用者向けの説明）
export const CAPTION_ERRORS = {
  'not-allowed': '音声認識が許可されませんでした。アドレス欄の左のマークから、マイクを「許可」にしてください',
  'service-not-allowed': 'このブラウザでは音声認識が使えませんでした。Safari の場合は、Mac の Siri をオンにするか、Chrome で録画してください',
  'audio-capture': 'マイクの音が取れませんでした。Mac の「システム設定 → サウンド → 入力」で使うマイクを選んでください',
  'network': 'インターネットにつながらず、文字にできませんでした（Chrome は音声を Google に送って文字にしています）',
  'language-not-supported': 'このブラウザは日本語の音声認識に対応していません。Chrome で録画してください',
  'bad-grammar': '音声認識がうまく動きませんでした',
};

// 音声認識でテロップを作る（Chrome / Edge）。録画時間を基準にした時刻で記録する
class Captioner {
  // track: 録画に使っているマイクの音。対応しているブラウザ（新しめの Chrome）では、これを直接文字起こしに渡す。
  // 渡さないと、ブラウザは Mac の「サウンド → 入力」で選ばれたマイクを別に聞くので、声が届かないことがある
  constructor(clock, onLive, onError, track) {
    this.clock = clock;
    this.track = track && track.readyState === 'live' ? track.clone() : null;
    this.via = null;
    this.onLive = onLive;
    this.onError = onError;
    this.cues = [];
    this.active = false;
    this.phraseStart = null;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = (this.r = new SR());
    r.lang = 'ja-JP';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0].transcript;
        this.heard = true;
        if (this.phraseStart == null) this.phraseStart = Math.max(0, this.clock() - 600);
        if (res.isFinal) {
          const end = this.clock();
          const start = Math.min(this.phraseStart, end - 400);
          this.cues.push(...splitCue(Math.max(0, start), end + 300, text));
          this.phraseStart = null;
          this.lastFinal = text;
        } else interim += text;
      }
      this.onLive(interim || this.lastFinal || '');
    };
    r.onerror = (e) => {
      // 無音（no-speech）や自分で止めたとき（aborted）はいつものことなので知らせない
      const msg = CAPTION_ERRORS[e.error];
      if (!msg) return;
      // マイクを直接渡したやり方でつまずいたら、次からはブラウザ任せのやり方に戻す
      if (this.via === 'track' && !this.heard && e.error !== 'not-allowed' && e.error !== 'service-not-allowed') {
        this.dropTrack();
        return;
      }
      this.err = e.error;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') this.active = false;
      // 同じ理由は1回だけ知らせる（止まっても付け直すので、何度も起きることがある）
      if (this.warned !== e.error) {
        this.warned = e.error;
        this.onError(`テロップ：${msg}`);
      }
    };
    r.onend = () => {
      this.phraseStart = null;
      // 無音が続くと勝手に終わるので、録画中は付け直す
      if (this.active) setTimeout(() => this.active && this.safeStart(), 250);
    };
  }
  safeStart() {
    if (this.track) {
      try {
        this.r.start(this.track);
        this.via = 'track';
        return;
      } catch {
        this.dropTrack(false);
      }
    }
    try { this.r.start(); this.via = 'default'; } catch {}
  }
  // マイクを直接渡すのをやめる（restart=true なら、すぐ付け直す。onend で付け直されるので stop だけでよい）
  dropTrack(restart = true) {
    this.track?.stop();
    this.track = null;
    this.fellBack = true;
    if (restart) try { this.r.stop(); } catch {}
  }
  start() {
    this.active = true;
    this.safeStart();
    // 20秒たっても1文字も届かないときは、録画中に知らせる（理由がわかっていればそちらを先に出している）
    clearTimeout(this.watch);
    clearTimeout(this.watchTrack);
    // マイクを直接渡しても10秒なにも届かなければ、ブラウザ任せのやり方も試す
    this.watchTrack = setTimeout(() => {
      if (this.active && !this.heard && this.track) this.dropTrack();
    }, 10000);
    this.watch = setTimeout(() => {
      if (this.active && !this.heard && !this.warned) {
        this.warned = 'silent';
        this.onError('テロップ：まだ言葉が文字になっていません。Mac の「システム設定 → サウンド → 入力」のマイクで声が拾えているか確かめてください');
      }
    }, 20000);
  }
  pause() { this.active = false; clearTimeout(this.watch); clearTimeout(this.watchTrack); try { this.r.stop(); } catch {} }
  // 録り終わったあとに「なぜ文字にならなかったか」を出すための記録
  info() { return { on: true, heard: !!this.heard, err: this.err || null, via: this.via, fellBack: !!this.fellBack, ua: navigator.userAgent.slice(0, 200) }; }
  stop() { this.pause(); this.track?.stop(); return this.snapshot(); }
  snapshot() { return [...this.cues].sort((a, b) => a.start - b.start); }
}

// カメラ映像を、回転（0/90/180/270度）・左右反転して、(dx,dy,dw,dh) の枠いっぱいに描く
// cover=true ははみ出す分を切り取り、false は全体が入るように縮める
export function drawCam(ctx, v, dx, dy, dw, dh, { cover = true, mirror = false, rotate = 0 } = {}) {
  const vw = v.videoWidth, vh = v.videoHeight;
  if (!vw || !vh) return;
  const rot = (((rotate || 0) % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const sw = swap ? vh : vw, sh = swap ? vw : vh;
  const s = cover ? Math.max(dw / sw, dh / sh) : Math.min(dw / sw, dh / sh);
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (mirror) ctx.scale(-1, 1);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(v, (-vw * s) / 2, (-vh * s) / 2, vw * s, vh * s);
  ctx.restore();
}

export class Recorder {
  // onChunk(seq, blob): 録画データのかけらを受け取って保存する（Promise を返す）
  // camId / micId: 使うカメラ・マイク（空なら既定のもの）。mirror: 丸ワイプを鏡のように左右反転するか
  // camStream: スマホなど外から受け取ったカメラ映像（あれば camId より優先）
  // camRotate: カメラ映像を回す角度（スマホの向きが合わないとき用）
  constructor({ mode, camCorner, captions, quality, camId, micId, mirror = true, camStream = null, camRotate = 0, onTick, onLive, onWarn, onEnded, onChunk }) {
    Object.assign(this, { mode, camCorner, captions, quality, camId, micId, mirror, camStream, camRotate, onTick, onLive, onWarn, onEnded, onChunk });
    this.state = 'idle';
    this.elapsedBefore = 0;
    this.segStart = 0;
    this.streams = [];
  }

  clock = () => this.elapsedBefore + (this.state === 'recording' ? performance.now() - this.segStart : 0);

  // 画面と（必要なら）カメラ・マイクを取得して、キャンバスにプレビューを出す
  async prepare(canvas) {
    const wantScreen = this.mode !== 'cam';
    const wantCam = this.mode !== 'screen';
    const external = wantCam && this.camStream?.getVideoTracks().length ? this.camStream : null;
    if (wantScreen) {
      this.screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: true,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
      });
      this.streams.push(this.screen);
      this.screen.getVideoTracks()[0].addEventListener('ended', () => this.onEnded?.());
    }
    const video = wantCam && !external
      ? { width: { ideal: 1920 }, height: { ideal: 1080 }, ...(this.camId ? { deviceId: { exact: this.camId } } : { facingMode: 'user' }) }
      : false;
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(this.micId ? { deviceId: { exact: this.micId } } : {}) };
    try {
      try {
        this.user = await navigator.mediaDevices.getUserMedia({ video, audio });
      } catch (err) {
        // 選んだカメラ・マイクが外れているときは、既定のものでやり直す
        if (!(this.camId || this.micId) || !['OverconstrainedError', 'NotFoundError', 'NotReadableError'].includes(err?.name)) throw err;
        this.user = await navigator.mediaDevices.getUserMedia({
          video: wantCam && !external ? { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'user' } : false,
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        this.onWarn?.('選んだカメラかマイクが見つからなかったので、パソコンのものを使います');
      }
      this.streams.push(this.user);
    } catch (err) {
      if (!wantScreen) throw err;
      this.onWarn?.('カメラ・マイクが使えないので、画面だけを録画します');
    }

    this.screenVideo = wantScreen ? await videoOf(this.screen) : null;
    const camTrack = external ? external.getVideoTracks()[0] : this.user?.getVideoTracks()[0];
    this.camVideo = camTrack ? await videoOf(new MediaStream([camTrack])) : null;
    if (this.mode === 'cam' && !this.camVideo) throw new Error('カメラが見つかりません');
    // 録画中にカメラ（スマホなど）が外れたら、丸ワイプを消して知らせる
    camTrack?.addEventListener('ended', () => {
      if (this.state === 'idle') return;
      if (this.mode === 'both') this.camVideo = null;
      this.onWarn?.('カメラが切れました。つなぎ直したら、一度「完了」して撮り直してください');
    });

    const q = QUALITY[this.quality];
    const base = this.screenVideo || this.camVideo;
    let sw = base.videoWidth || 1280, sh = base.videoHeight || 720;
    // スマホから届く映像は、つながった直後は小さく始まって徐々にきれいになるので、
    // 最初の大きさではなく、きれいになったときの大きさで録画する
    // スマホを縦に置いたときも横長（16:9）で録る（縦の映像は真ん中を切り出す）
    if (!this.screenVideo && external) {
      sw = 1920;
      sh = 1080;
    }
    const scale = Math.min(1, q.maxW / sw);
    canvas.width = Math.round((sw * scale) / 2) * 2;
    canvas.height = Math.round((sh * scale) / 2) * 2;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.stopTick = workerTicker(30, () => this.draw());
    this.draw();
  }

  draw() {
    const { ctx, canvas } = this;
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, W, H);
    if (this.screenVideo) {
      ctx.drawImage(this.screenVideo, 0, 0, W, H);
      if (this.camVideo) this.drawBubble(W, H);
    } else if (this.camVideo) {
      // 全面カメラ: はみ出す分を切り取る（文字が逆にならないよう反転はしない）
      drawCam(ctx, this.camVideo, 0, 0, W, H, { cover: true, rotate: this.camRotate });
    }
    if (!this.thumb && this.state === 'recording' && this.clock() > 800) this.thumb = snapshot(canvas);
    if (this.state === 'recording') this.onTick?.(this.clock());
  }

  drawBubble(W, H) {
    const ctx = this.ctx, v = this.camVideo;
    const d = Math.round(Math.min(W, H) * 0.26);
    const m = Math.round(Math.min(W, H) * 0.035);
    const x = this.camCorner === 'right' ? W - d - m : m;
    const y = H - d - m;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = d * 0.08;
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    drawCam(ctx, v, x, y, d, d, { cover: true, mirror: this.mirror, rotate: this.camRotate });
    ctx.restore();
    ctx.beginPath();
    ctx.arc(x + d / 2, y + d / 2, d / 2 - 1.5, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(3, d * 0.025);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.stroke();
  }

  start() {
    const tracks = [...this.canvas.captureStream(30).getVideoTracks()];
    const audio = mixAudio([this.user, this.screen].filter(Boolean));
    if (audio) {
      this.audioCtx = audio.ctx;
      tracks.push(...audio.stream.getAudioTracks());
    }
    this.mime = pickMime();
    this.seq = 0;
    this.writing = Promise.resolve();
    this.mr = new MediaRecorder(new MediaStream(tracks), {
      mimeType: this.mime || undefined,
      videoBitsPerSecond: QUALITY[this.quality].bitrate,
      audioBitsPerSecond: 96_000,
      // 2秒ごとに区切りを入れる。シークが軽くなり、落ちたときも直前まで残る
      videoKeyFrameIntervalDuration: 2000,
    });
    this.mime = this.mr.mimeType || this.mime || 'video/webm';
    this.mr.ondataavailable = (e) => {
      if (!e.data.size) return;
      const seq = this.seq++;
      // 書き込みは順番に。失敗したら知らせる（空き容量不足など）
      this.writing = this.writing.then(() => this.onChunk(seq, e.data)).catch((err) => {
        this.writeError = err;
        this.onWarn?.('録画データを保存できませんでした。パソコンの空き容量を確かめてください');
      });
    };
    this.mr.start(2000);
    this.state = 'recording';
    this.segStart = performance.now();
    if (this.captions && canCaption()) {
      this.cap = new Captioner(this.clock, (t) => this.onLive?.(t), (m) => this.onWarn?.(m), this.user?.getAudioTracks()[0]);
      this.cap.start();
    }
  }

  pause() {
    if (this.state !== 'recording') return;
    this.elapsedBefore = this.clock();
    this.state = 'paused';
    this.mr.pause();
    this.cap?.pause();
    this.onLive?.('');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.segStart = performance.now();
    this.state = 'recording';
    this.mr.resume();
    this.cap?.start();
  }

  // 途中経過（落ちたときの復元用）
  progress() {
    return { duration: this.clock(), cues: this.cap ? this.cap.snapshot() : [], thumb: this.thumb };
  }

  async finish() {
    const duration = this.clock();
    this.state = 'stopping';
    const cues = this.cap ? this.cap.stop() : [];
    const stopped = new Promise((r) => (this.mr.onstop = r));
    if (this.mr.state !== 'inactive') this.mr.stop();
    await stopped;
    await this.writing;
    const result = {
      mime: this.mime,
      duration,
      width: this.canvas.width,
      height: this.canvas.height,
      cues: cues.map((c) => ({ ...c, end: Math.min(c.end, duration) })),
      capInfo: this.cap ? this.cap.info() : { on: !!this.captions, unsupported: !!this.captions && !canCaption() },
      thumb: this.thumb || snapshot(this.canvas),
    };
    this.dispose();
    return result;
  }

  dispose() {
    this.state = 'idle';
    this.stopTick?.();
    // 破棄したときも、文字起こし用に借りたマイクを返す（返さないとマイク使用中の表示が残る）
    this.cap?.stop();
    try { if (this.mr && this.mr.state !== 'inactive') this.mr.stop(); } catch {}
    for (const s of this.streams) s.getTracks().forEach((t) => t.stop());
    this.audioCtx?.close();
    this.streams = [];
  }
}

function videoOf(stream) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = stream;
  return new Promise((resolve) => {
    v.onloadedmetadata = () => v.play().then(() => resolve(v), () => resolve(v));
  });
}

function mixAudio(streams) {
  const sources = streams.filter((s) => s.getAudioTracks().length);
  if (!sources.length) return null;
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  for (const s of sources) ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(dest);
  return { ctx, stream: dest.stream };
}

function snapshot(canvas) {
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = Math.round((480 * canvas.height) / canvas.width);
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.78);
}
