// プリントの絵。絵文字は使わず、すべて手描きのSVG。
export const PALETTE = {
  pink: '#ff8fc7', purple: '#b58cff', sky: '#7cc8ff', mint: '#7fe0c2',
  lemon: '#ffe27a', peach: '#ffb38a', lilac: '#e6d9ff', ink: '#5a4672',
};
const RAINBOW = ['#ff8fa3', '#ffb38a', '#ffe27a', '#8fe3a8', '#7cc8ff', '#b58cff'];

const MANES = [
  ['#ff8fc7', '#b58cff', '#7cc8ff', '#7fe0c2'],
  ['#ffb38a', '#ffe27a', '#ff8fc7', '#b58cff'],
  ['#7fe0c2', '#7cc8ff', '#b58cff', '#ff8fc7'],
  ['#b58cff', '#ff8fc7', '#ffe27a', '#7cc8ff'],
];

// ユニコーンの顔（右向き）。variant でたてがみの色がかわる。
export function unicorn(size = 60, variant = 0, mood = 'happy') {
  const m = MANES[variant % MANES.length];
  const eye = mood === 'wink'
    ? '<path d="M55 50 q4 -4 8 0" stroke="#5a4672" stroke-width="2.4" fill="none" stroke-linecap="round"/>'
    : '<ellipse cx="59" cy="50" rx="3" ry="3.6" fill="#5a4672"/><circle cx="60.2" cy="48.6" r="1.1" fill="#fff"/>';
  return `<svg class="art" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
  <circle cx="30" cy="42" r="13" fill="${m[0]}"/><circle cx="23" cy="60" r="12" fill="${m[1]}"/>
  <circle cx="26" cy="78" r="11" fill="${m[2]}"/><circle cx="38" cy="90" r="9" fill="${m[3]}"/>
  <path d="M30 88 C 26 60, 34 34, 56 30 C 74 28, 86 46, 88 62 C 90 76, 80 84, 68 82 C 58 81, 52 86, 48 92 Z" fill="#fff" stroke="#5a4672" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M40 34 L45 14 L54 31 Z" fill="#fff" stroke="#5a4672" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M43 30 L46 20 L50 29 Z" fill="#ffc4e1"/>
  <path d="M58 30 L70 2 L70 33 Z" fill="#ffe27a" stroke="#5a4672" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M61 24 L70 20 M64 15 L70 12" stroke="#e8b84a" stroke-width="2"/>
  <circle cx="44" cy="36" r="10" fill="${m[1]}"/><circle cx="52" cy="30" r="7" fill="${m[0]}"/>
  ${eye}
  <ellipse cx="66" cy="62" rx="5" ry="3.2" fill="#ffc4e1"/>
  <circle cx="82" cy="66" r="1.8" fill="#5a4672"/>
  <path d="M74 74 q5 3 9 -1" stroke="#5a4672" stroke-width="2" fill="none" stroke-linecap="round"/>
</svg>`;
}

export function star(size = 18, color = '#ffe27a', outline = '#e0a93a') {
  return `<svg class="art" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17.1l-5.9 3.2 1.3-6.5L2.5 9.3l6.6-.8z" fill="${color}" stroke="${outline}" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
}
export function emptyStar(size = 22) { return star(size, '#fff', '#c9b6e8'); }

export function heart(size = 16, color = '#ff8fc7') {
  return `<svg class="art" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z" fill="${color}"/></svg>`;
}

export function rainbow(w = 70) {
  const arcs = RAINBOW.map((c, i) => {
    const r = 46 - i * 6;
    return `<path d="M${50 - r} 50 A${r} ${r} 0 0 1 ${50 + r} 50" stroke="${c}" stroke-width="6" fill="none"/>`;
  }).join('');
  return `<svg class="art" width="${w}" height="${w / 2}" viewBox="0 0 100 52" aria-hidden="true">${arcs}
  <ellipse cx="10" cy="48" rx="10" ry="5" fill="#fff" stroke="#d8cdea"/><ellipse cx="90" cy="48" rx="10" ry="5" fill="#fff" stroke="#d8cdea"/></svg>`;
}

export function sparkle(size = 14, color = '#b58cff') {
  return `<svg class="art" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1 C13 9,15 11,23 12 C15 13,13 15,12 23 C11 15,9 13,1 12 C9 11,11 9,12 1Z" fill="${color}"/></svg>`;
}

export function cloud(w = 50) {
  return `<svg class="art" width="${w}" height="${w * 0.55}" viewBox="0 0 100 55" aria-hidden="true"><path d="M20 50 a14 14 0 0 1 2-28 a20 20 0 0 1 36-8 a16 16 0 0 1 26 12 a12 12 0 0 1-2 24z" fill="#fff" stroke="#c9d9f2" stroke-width="2.5"/></svg>`;
}

// きもちチェック用の顔
export function face(kind, size = 22) {
  const mouths = {
    good: '<path d="M7 14 q5 5 10 0" stroke="#5a4672" stroke-width="1.8" fill="none" stroke-linecap="round"/>',
    ok: '<path d="M8 15 h8" stroke="#5a4672" stroke-width="1.8" stroke-linecap="round"/>',
    hard: '<path d="M7 16 q2.5 -3 5 0 q2.5 3 5 0" stroke="#5a4672" stroke-width="1.8" fill="none" stroke-linecap="round"/>',
  };
  const fills = { good: '#ffe0ef', ok: '#fff3c4', hard: '#dcefff' };
  return `<svg class="art" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="${fills[kind]}" stroke="#5a4672" stroke-width="1.4"/><circle cx="8.5" cy="9.5" r="1.3" fill="#5a4672"/><circle cx="15.5" cy="9.5" r="1.3" fill="#5a4672"/>${mouths[kind]}</svg>`;
}

// 英語の単語カード用アイコン（40x40）
const S = 'stroke="#5a4672" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"';
const ICONS = {
  cat: `<path d="M9 14 L11 5 L17 11 M31 14 L29 5 L23 11" fill="#ffcf9e" ${S}/><circle cx="20" cy="22" r="12" fill="#ffcf9e" ${S}/><circle cx="15.5" cy="20" r="1.5" fill="#5a4672"/><circle cx="24.5" cy="20" r="1.5" fill="#5a4672"/><path d="M18.5 25 L20 26.5 L21.5 25 M6 24 h8 M26 24 h8 M7 28 l7 -2 M33 28 l-7 -2" fill="none" ${S}/>`,
  hat: `<rect x="12" y="8" width="16" height="20" rx="2" fill="#b58cff" ${S}/><rect x="12" y="21" width="16" height="4" fill="#ff8fc7"/><ellipse cx="20" cy="29" rx="15" ry="4" fill="#b58cff" ${S}/>`,
  fan: `<path d="M20 34 L4 16 A22 22 0 0 1 36 16 Z" fill="#7fe0c2" ${S}/><path d="M20 34 L12 9 M20 34 L20 7 M20 34 L28 9" fill="none" ${S}/><circle cx="20" cy="34" r="2.5" fill="#ff8fc7" ${S}/>`,
  map: `<path d="M4 9 L14 6 L26 10 L36 7 L36 32 L26 35 L14 31 L4 34 Z" fill="#fff3c4" ${S}/><path d="M14 6 V31 M26 10 V35" ${S} fill="none"/><path d="M17 16 l4 4 m0 -4 l-4 4" stroke="#ff6b8a" stroke-width="2" stroke-linecap="round"/>`,
  bag: `<path d="M14 14 V10 a6 6 0 0 1 12 0 V14" fill="none" ${S}/><rect x="7" y="14" width="26" height="20" rx="4" fill="#ff8fc7" ${S}/>`,
  bed: `<rect x="4" y="10" width="5" height="24" fill="#c49a6c" ${S}/><rect x="9" y="20" width="27" height="8" fill="#7cc8ff" ${S}/><ellipse cx="14" cy="18" rx="5" ry="3" fill="#fff" ${S}/><path d="M9 28 V33 M36 20 V33" ${S}/>`,
  pen: `<path d="M8 32 L11 24 L28 7 L33 12 L16 29 Z" fill="#7cc8ff" ${S}/><path d="M8 32 L11 24 L16 29 Z" fill="#fff3c4" ${S}/>`,
  web: `<g fill="none" ${S}><path d="M20 3 V37 M3 20 H37 M8 8 L32 32 M32 8 L8 32"/><path d="M20 9 L28 12 L31 20 L28 28 L20 31 L12 28 L9 20 L12 12 Z"/><path d="M20 15 L24 16 L25 20 L24 24 L20 25 L16 24 L15 20 L16 16 Z"/></g>`,
  pig: `<path d="M9 11 L12 4 L17 9 M31 11 L28 4 L23 9" fill="#ffc4d6" ${S}/><circle cx="20" cy="21" r="13" fill="#ffc4d6" ${S}/><ellipse cx="20" cy="25" rx="6" ry="4.2" fill="#ff9fbd" ${S}/><circle cx="18" cy="25" r="1" fill="#5a4672"/><circle cx="22" cy="25" r="1" fill="#5a4672"/><circle cx="15" cy="17" r="1.5" fill="#5a4672"/><circle cx="25" cy="17" r="1.5" fill="#5a4672"/>`,
  pin: `<circle cx="20" cy="13" r="8" fill="#ff8fa3" ${S}/><path d="M20 21 V36" ${S}/><circle cx="17" cy="11" r="2" fill="#fff"/>`,
  lip: `<path d="M5 20 Q12 10 20 15 Q28 10 35 20 Q28 31 20 30 Q12 31 5 20 Z" fill="#ff8fa3" ${S}/><path d="M5 20 Q20 23 35 20" fill="none" ${S}/>`,
  dog: `<circle cx="20" cy="21" r="12" fill="#f3d6b0" ${S}/><ellipse cx="9" cy="19" rx="4" ry="8" fill="#a8774a" ${S}/><ellipse cx="31" cy="19" rx="4" ry="8" fill="#a8774a" ${S}/><circle cx="16" cy="19" r="1.5" fill="#5a4672"/><circle cx="24" cy="19" r="1.5" fill="#5a4672"/><ellipse cx="20" cy="25" rx="3" ry="2" fill="#5a4672"/>`,
  box: `<path d="M6 14 L20 8 L34 14 L34 30 L20 36 L6 30 Z" fill="#e8c38f" ${S}/><path d="M6 14 L20 20 L34 14 M20 20 V36" fill="none" ${S}/>`,
  fox: `<path d="M5 6 L14 14 L26 14 L35 6 L33 22 L20 35 L7 22 Z" fill="#ffa25e" ${S}/><path d="M12 25 L20 35 L28 25 Q20 22 12 25Z" fill="#fff" ${S}/><circle cx="15" cy="20" r="1.5" fill="#5a4672"/><circle cx="25" cy="20" r="1.5" fill="#5a4672"/><circle cx="20" cy="33" r="1.6" fill="#5a4672"/>`,
  log: `<rect x="5" y="13" width="28" height="15" rx="3" fill="#c49a6c" ${S}/><ellipse cx="33" cy="20.5" rx="4" ry="7.5" fill="#f3d6b0" ${S}/><ellipse cx="33" cy="20.5" rx="1.6" ry="3.5" fill="none" ${S}/>`,
  pot: `<path d="M8 15 H32 L30 33 H10 Z" fill="#9aa7c7" ${S}/><path d="M5 15 H35 M17 15 V11 H23 V15" fill="none" ${S}/>`,
  sun: `<circle cx="20" cy="20" r="8" fill="#ffe27a" ${S}/><g ${S}><path d="M20 3 V8 M20 32 V37 M3 20 H8 M32 20 H37 M8 8 L11.5 11.5 M28.5 28.5 L32 32 M32 8 L28.5 11.5 M11.5 28.5 L8 32"/></g>`,
  cup: `<path d="M8 12 H28 L26 34 H10 Z" fill="#7fe0c2" ${S}/><path d="M28 16 a5 5 0 0 1 0 10" fill="none" ${S}/><path d="M14 8 q2 -3 0 -5 M20 8 q2 -3 0 -5" fill="none" ${S}/>`,
  bus: `<rect x="4" y="8" width="32" height="22" rx="4" fill="#ffe27a" ${S}/><rect x="8" y="12" width="7" height="7" fill="#dff1ff" ${S}/><rect x="17" y="12" width="7" height="7" fill="#dff1ff" ${S}/><rect x="26" y="12" width="7" height="7" fill="#dff1ff" ${S}/><circle cx="12" cy="31" r="3.5" fill="#5a4672"/><circle cx="28" cy="31" r="3.5" fill="#5a4672"/>`,
  bug: `<circle cx="20" cy="22" r="12" fill="#ff6b8a" ${S}/><path d="M20 10 V34" ${S}/><circle cx="20" cy="9" r="4.5" fill="#5a4672"/><circle cx="14" cy="19" r="2.2" fill="#5a4672"/><circle cx="26" cy="19" r="2.2" fill="#5a4672"/><circle cx="14" cy="27" r="2.2" fill="#5a4672"/><circle cx="26" cy="27" r="2.2" fill="#5a4672"/>`,
  egg: `<ellipse cx="20" cy="21" rx="11" ry="14" fill="#fffaf0" ${S}/>`,
};
export const ICON_WORDS = Object.keys(ICONS);
export function icon(word, size = 40) {
  if (!ICONS[word]) return '';
  return `<svg class="art icon" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${ICONS[word]}</svg>`;
}

// ---------- ユニコーンのステッカー（assets/stickers/*.png） ----------
// HTML 1ファイルで完結するよう、画像は CSS に1回だけ埋め込む
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const STK_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'stickers');
export const STICKERS = ['yay', 'thankyou', 'bow', 'imoff', 'peek', 'goodnight', 'what', 'youcandoit', 'hmm', 'seeyou'];
export function stickerCSS() {
  return STICKERS.filter((n) => fs.existsSync(path.join(STK_DIR, `${n}.png`)))
    .map((n) => `.stk-${n}{background-image:url(data:image/png;base64,${fs.readFileSync(path.join(STK_DIR, `${n}.png`)).toString('base64')})}`).join('\n');
}
export function sticker(name, h = 22) {
  return `<span class="stk stk-${name}" style="height:${h}mm;width:${(h * 0.78).toFixed(1)}mm"></span>`;
}
