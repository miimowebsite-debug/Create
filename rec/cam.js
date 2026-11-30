// スマホ側: パソコンの QR コードから開かれ、このスマホのカメラ映像をパソコンへ送る
import { waitIce } from './phonecam.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.hash.slice(1));
const code = params.get('c') || '';
const host = params.get('w') || '';
const base = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host}` : '';
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];

const video = $('#me');
let facing = 'environment'; // 最初は背面カメラ（画質が良い）
let stream = null;
let pc = null;

function setStatus(text, badge, ok = false) {
  $('#status').textContent = text;
  const b = $('#badge');
  b.textContent = badge;
  b.classList.toggle('on', ok);
}

async function openCamera() {
  const s = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 }, aspectRatio: { ideal: 16 / 9 }, frameRate: { ideal: 30 } },
    audio: false,
  });
  stream?.getTracks().forEach((t) => t.stop());
  stream = s;
  video.srcObject = s;
  video.style.transform = facing === 'user' ? 'scaleX(-1)' : '';
  return s.getVideoTracks()[0];
}

// 画面が消えないようにする（できる端末だけ）
async function keepAwake() {
  try {
    const lock = await navigator.wakeLock?.request('screen');
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && keepAwake(), { once: true });
    return lock;
  } catch {}
}

async function main() {
  if (!code || !base) return setStatus('リンクが正しくありません。パソコンの QR コードをもう一度読み取ってください。', 'エラー');
  let offer;
  try {
    const res = await fetch(`${base}/p/${code}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'つながりませんでした');
    if (data.used) throw new Error('このコードはもう使われています。パソコンで新しい QR コードを出してください');
    offer = data.offer;
  } catch (e) {
    return setStatus(e.message || 'パソコンとつながりませんでした', 'エラー');
  }

  let track;
  try {
    track = await openCamera();
  } catch {
    return setStatus('カメラを使えませんでした。ブラウザの設定でカメラを「許可」にして、ページを開き直してください。', 'エラー');
  }

  pc = new RTCPeerConnection({ iceServers: ICE });
  await pc.setRemoteDescription({ type: 'offer', sdp: offer });
  const tr = pc.getTransceivers().find((t) => t.receiver.track.kind === 'video');
  await tr.sender.replaceTrack(track);
  tr.direction = 'sendonly';
  // 音声はパソコンのマイクを使うので送らない
  for (const t of pc.getTransceivers()) if (t !== tr) t.direction = 'inactive';
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'connected') setStatus('パソコンとつながりました。このまま置いておいてください。', '接続中', true);
    if (s === 'disconnected') setStatus('接続が不安定です。同じ Wi-Fi につながっているか確かめてください。', '不安定');
    if (s === 'failed' || s === 'closed') setStatus('接続が切れました。パソコンで新しい QR コードを出して、読み取り直してください。', '切断');
  };
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc);
  // できるだけきれいに送る
  try {
    const p = tr.sender.getParameters();
    p.encodings = [{ ...(p.encodings?.[0] || {}), maxBitrate: 4_000_000 }];
    await tr.sender.setParameters(p);
  } catch {}
  setStatus('パソコンにつないでいます…', '接続中…');
  const res = await fetch(`${base}/p/${code}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ answer: pc.localDescription.sdp }),
  });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    return setStatus(d.message || 'パソコンとつながりませんでした', 'エラー');
  }
  keepAwake();

  $('#flip').addEventListener('click', async () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    try {
      const t = await openCamera();
      await tr.sender.replaceTrack(t);
    } catch {
      setStatus('カメラを切り替えられませんでした', '接続中', pc.connectionState === 'connected');
    }
  });
}
main();
