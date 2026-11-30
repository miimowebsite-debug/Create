// スマホをカメラにする（パソコン側）
// パソコンが WebRTC の「接続の申し込み」を Worker に置いて短いコードをもらい、QR コードで見せる。
// スマホが cam.html でそれを読んで応答すると、スマホのカメラ映像がパソコンに直接届く。
import * as cloud from './cloud.js';

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];

// ICE の候補が集まるまで待つ（接続の手続きを1往復で済ませるため）
export function waitIce(pc, ms = 3000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(t);
        resolve();
      }
    });
  });
}

export class PhoneCam {
  constructor() {
    this.pc = null;
    this.stream = null;
    this.code = null;
    this.state = 'idle'; // idle / waiting / connected / closed
    this.listeners = new Set();
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(state, extra = {}) {
    this.state = state;
    for (const fn of this.listeners) fn(state, extra);
  }
  get live() {
    return this.state === 'connected' && this.stream?.getVideoTracks().some((t) => t.readyState === 'live');
  }

  // 接続を始めて、スマホで開くページの URL を返す
  async begin() {
    this.close();
    const cfg = cloud.getConfig();
    if (!cfg) throw new Error('先に「クラウドの設定」をしてください（スマホとの接続に使います）');
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ICE }));
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    const stream = (this.stream = new MediaStream());
    pc.ontrack = (e) => {
      stream.addTrack(e.track);
      e.track.addEventListener('ended', () => this.emit('closed'));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.emit('connected');
      if (['failed', 'closed'].includes(pc.connectionState)) this.emit('closed', { failed: pc.connectionState === 'failed' });
      if (pc.connectionState === 'disconnected') this.emit('unstable');
    };
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    const res = await fetch(`${cfg.url}/api/pair`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ offer: pc.localDescription.sdp }),
    });
    if (!res.ok) throw new Error(`スマホとの接続を準備できませんでした（${res.status}）`);
    const { code } = await res.json();
    this.code = code;
    this.emit('waiting', { code });
    this.poll(cfg, code, pc);
    const page = new URL('cam.html', location.href);
    page.search = '';
    page.hash = `c=${code}&w=${new URL(cfg.url).host}`;
    return page.toString();
  }

  // スマホの応答を待つ（1.5秒ごと、最大15分）
  async poll(cfg, code, pc) {
    const until = Date.now() + 15 * 60 * 1000;
    while (this.pc === pc && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
      if (this.pc !== pc) return;
      try {
        const res = await fetch(`${cfg.url}/api/pair/${code}`, { headers: { Authorization: `Bearer ${cfg.token}` }, cache: 'no-store' });
        if (res.status === 404) break;
        const { answer } = await res.json();
        if (answer) {
          await pc.setRemoteDescription({ type: 'answer', sdp: answer });
          fetch(`${cfg.url}/api/pair/${code}`, { method: 'DELETE', headers: { Authorization: `Bearer ${cfg.token}` } }).catch(() => {});
          return;
        }
      } catch {}
    }
    if (this.pc === pc && this.state === 'waiting') this.emit('closed', { expired: true });
  }

  close() {
    try { this.pc?.close(); } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    this.pc = null;
    this.stream = null;
    this.code = null;
    if (this.state !== 'idle') this.emit('idle');
  }
}

export const phoneCam = new PhoneCam();

// QR コード（cdnjs の qrcode-generator を必要なときだけ読み込む）
let qrLib;
export async function qrSvg(text) {
  qrLib ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
    s.onload = () => resolve(window.qrcode);
    s.onerror = () => reject(new Error('QRコードを作れませんでした'));
    document.head.append(s);
  });
  const qrcode = await qrLib;
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
}
