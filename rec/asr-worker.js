// 録り終わった動画の音声を、このパソコンの中で文字にする（Whisper）。音声はどこにも送らない。
// 重い処理なので、画面が固まらないように別のスレッド（Worker）で動かす。
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

const MODEL = 'onnx-community/whisper-small';
env.allowLocalModels = false; // モデルは Hugging Face から読み込み、ブラウザに残す（2回目からは読み込まない）

let asr = null;
const files = new Map();

async function load() {
  if (asr) return asr;
  const progress_callback = (p) => {
    if (p.status !== 'progress' || !p.total) return;
    files.set(p.file, { loaded: p.loaded, total: p.total });
    let loaded = 0, total = 0;
    for (const f of files.values()) { loaded += f.loaded; total += f.total; }
    postMessage({ type: 'download', loaded, total });
  };
  // 速く動かせるパソコン（WebGPU）ならそちら、だめなら普通のやり方で
  const gpu = typeof navigator !== 'undefined' && navigator.gpu ? await navigator.gpu.requestAdapter().catch(() => null) : null;
  if (gpu) {
    try {
      asr = await pipeline('automatic-speech-recognition', MODEL, { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback });
      return asr;
    } catch {}
  }
  asr = await pipeline('automatic-speech-recognition', MODEL, { device: 'wasm', dtype: 'q8', progress_callback });
  return asr;
}

// 無音のところで区切るため、少しずつ区間の音の大きさを測る
function rms(a, from, to) {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

// 何も話していないところで Whisper が作りがちな決まり文句
const NOISE = /^(ご視聴ありがとうございました|ありがとうございました|おやすみなさい|字幕.*|\(.*\)|（.*）|\[.*\]|…+|\.+)。?$/;

onmessage = async (e) => {
  const { audio, rate } = e.data;
  try {
    postMessage({ type: 'stage', text: '文字起こしの準備をしています' });
    const model = await load();
    postMessage({ type: 'stage', text: '文字にしています' });
    const out = [];
    // 1回に読む長さは最大15秒。長くすると、途中の文が抜けることがある
    const win = 15 * rate;
    let start = 0;
    while (start < audio.length) {
      let end = Math.min(audio.length, start + win);
      // 区切りは、終わりの5秒の中でいちばん静かなところにする（言葉の途中で切らないように）
      if (end < audio.length) {
        const step = Math.round(0.05 * rate);
        let best = end, bestV = Infinity;
        for (let i = start + 10 * rate; i + step <= end; i += step) {
          const v = rms(audio, i, i + step);
          if (v < bestV) { bestV = v; best = i + Math.round(step / 2); }
        }
        end = best;
      }
      const seg = audio.subarray(start, end);
      // ほぼ無音の区間は飛ばす
      let peak = 0;
      for (let i = 0; i < seg.length; i += 160) peak = Math.max(peak, Math.abs(seg[i]));
      if (peak > 0.01) {
        const res = await model(seg, { language: 'japanese', task: 'transcribe', return_timestamps: true });
        const segMs = (seg.length / rate) * 1000;
        const offset = (start / rate) * 1000;
        for (const c of res.chunks || [{ timestamp: [0, null], text: res.text }]) {
          const text = (c.text || '').trim();
          if (!text || NOISE.test(text)) continue;
          const a = Math.max(0, (c.timestamp?.[0] ?? 0) * 1000);
          const b = c.timestamp?.[1] != null ? Math.min(segMs, c.timestamp[1] * 1000) : segMs;
          const cue = { start: Math.round(offset + a), end: Math.round(offset + Math.max(b, a + 500)), text };
          // 区切りの直後に、直前の終わりと同じ短い言葉をもう一度拾ったときは捨てる
          // （同じ文をくり返して話したときは残すよう、短いものだけ）
          const prev = out[out.length - 1];
          const bare = (t) => t.replace(/[。、！？!?.,\s]/g, '');
          if (prev && a < 1500 && bare(text).length <= 15 && bare(prev.text).endsWith(bare(text))) continue;
          out.push(cue);
        }
      }
      start = end;
      postMessage({ type: 'progress', value: start / audio.length });
    }
    postMessage({ type: 'done', cues: out });
  } catch (err) {
    postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
