// 録り終わった動画の音声から、テロップ（文字起こし）を作る。処理は asr-worker.js（このパソコンの中だけ）
import { splitCue } from './telop.js';

const RATE = 16000; // Whisper が読む音の細かさ

export const canAsr = () => typeof Worker !== 'undefined' && typeof OfflineAudioContext !== 'undefined';

// 動画から音声だけを取り出して、16kHz・1チャンネルにする
async function decodeAudio(blob) {
  const buf = await blob.arrayBuffer();
  let decoded;
  try {
    decoded = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(buf);
  } catch {
    throw new Error('この動画から音声を取り出せませんでした（音声が入っていないかもしれません）');
  }
  const n = decoded.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const d = decoded.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += d[i] / decoded.numberOfChannels;
  }
  return mono;
}

// onStage(文字): いまの段階 / onProgress(0〜1): 進み具合 / signal で中止
export async function transcribe(blob, { onStage, onProgress, signal } = {}) {
  onStage?.('動画から音声を取り出しています');
  const audio = await decodeAudio(blob);
  if (signal?.aborted) throw new DOMException('中止しました', 'AbortError');
  const worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('中止しました', 'AbortError')), { once: true });
      worker.onerror = (e) => reject(new Error(`文字起こしの準備に失敗しました（${e.message || 'ネットにつながっているか確かめてください'}）`));
      worker.onmessage = ({ data }) => {
        if (data.type === 'stage') onStage?.(data.text);
        else if (data.type === 'download') {
          onStage?.(`文字起こし用のデータを読み込んでいます（${Math.round(data.loaded / 1e6)} / ${Math.round(data.total / 1e6)}MB・初回だけ）`);
          onProgress?.(data.total ? data.loaded / data.total : 0);
        } else if (data.type === 'progress') onProgress?.(data.value);
        else if (data.type === 'done') resolve(data.cues.flatMap((c) => splitCue(c.start, c.end, c.text)));
        else if (data.type === 'error') reject(new Error(`文字にできませんでした（${data.message}）`));
      };
      worker.postMessage({ audio, rate: RATE }, [audio.buffer]);
    });
  } finally {
    worker.terminate();
  }
}
