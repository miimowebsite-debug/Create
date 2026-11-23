import { unicorn, face, star, sparkle, heart, rainbow, sticker, stickerCSS } from './art.js';

export const SUBJECTS = {
  math: { name: 'けいさん', color: '#ff7eb9', soft: '#fff0f7', variant: 0 },
  kokugo: { name: 'こくご', color: '#3fbf98', soft: '#ebfbf5', variant: 2 },
  english: { name: 'えいご', color: '#4aa8ef', soft: '#ecf6ff', variant: 1 },
  asobi: { name: 'あそび', color: '#a77cff', soft: '#f5f0ff', variant: 3 },
  review: { name: 'ふりかえり', color: '#ff9f5a', soft: '#fff4ea', variant: 1 },
};

// 失敗をこわがらない・続ける力を育てる声かけ（ひらがな中心）
const MESSAGES = [
  'まちがえた ところは、あたまが のびる ところ。',
  'きのうの じぶんより、ひとつだけ がんばろう。',
  'むずかしい ときは、ゆっくり もういちど よんでみよう。',
  'さいごまで やりきったら、それが いちばん すごい！',
  'わからなくても だいじょうぶ。かんがえた じかんが たからもの。',
  'まいにち すこしずつ。それが まほうの ちから。',
  'あきらめない こころは、ユニコーンの つの みたいに つよい。',
  'しっぱいは、せいこうの たまご。',
  'じぶんで みなおしが できたら、はなまる！',
  'にがてな もんだいは、なかよく なれる チャンス。',
  'きょうも つくえに すわれた じぶんに はくしゅ！',
  'はやさより ていねいさ。ていねいは、はやさの もと。',
];
export const messageFor = (n) => MESSAGES[n % MESSAGES.length];

export const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Klee+One:wght@400;600&family=Zen+Maru+Gothic:wght@500;700&family=Andika:wght@400;700&display=swap');
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #f2eef8; color: #3d3350; }
body { font-family: 'Klee One', 'Zen Maru Gothic', sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 210mm; height: 297mm; padding: 9mm 11mm 8mm; margin: 0 auto 8mm; background: #fff; position: relative; overflow: hidden; display: flex; flex-direction: column; page-break-after: always; break-after: page; }
@media print { body { background: #fff; } .page { margin: 0; } }
.art { display: inline-block; vertical-align: middle; }
.stk { display: inline-block; vertical-align: middle; background-size: contain; background-repeat: no-repeat; background-position: center; flex: none; }
.head { padding-top: 1mm !important; padding-bottom: 1mm !important; }
.head { display: flex; align-items: center; gap: 3mm; border-radius: 6mm; padding: 2mm 4mm; background: var(--soft); border: 0.6mm solid var(--c); }
.head .title { flex: 1; }
.badge { font-family: 'Zen Maru Gothic'; font-weight: 700; font-size: 10pt; color: #fff; background: var(--c); border-radius: 3mm; padding: 0.5mm 3mm; display: inline-block; }
.head .lv { font-family: 'Zen Maru Gothic'; font-size: 8.5pt; color: var(--c); margin-left: 2mm; }
.head h1 { font-family: 'Zen Maru Gothic'; font-size: 16pt; margin: 1mm 0 0; color: #4a3b63; }
.head .side { font-size: 9.5pt; display: grid; grid-template-columns: auto auto; gap: 1mm 3mm; align-items: center; }
.head .line { display: inline-block; min-width: 24mm; border-bottom: 0.3mm solid #9b8bb5; height: 5mm; }
.head .line.s { min-width: 10mm; }
.moods { display: flex; gap: 1.5mm; }
.score { position: absolute; right: 11mm; top: 32mm; width: 22mm; height: 22mm; border-radius: 50%; border: 0.5mm dashed var(--c); display: flex; align-items: center; justify-content: center; flex-direction: column; font-size: 7pt; color: #8a7aa3; background: #fff; }
.score b { font-size: 12pt; color: #c9b6e8; font-weight: 400; }
.body { flex: 1; display: flex; flex-direction: column; gap: 3mm; padding-top: 3mm; }
.foot { display: flex; align-items: center; justify-content: center; gap: 2mm; font-size: 9.5pt; color: #7a6a94; border-top: 0.3mm dotted #d6c9ea; padding-top: 2mm; }
.foot .side { margin-left: auto; font-size: 8pt; color: #b0a3c6; }
.inst { font-family: 'Zen Maru Gothic'; font-weight: 700; font-size: 12pt; color: #4a3b63; display: flex; align-items: center; gap: 2mm; margin: 1mm 0 1mm; }
.inst .no { width: 7mm; height: 7mm; border-radius: 50%; background: var(--c); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 10.5pt; }
.inst small { font-weight: 500; font-size: 9pt; color: #8a7aa3; }
.box { display: inline-block; min-width: 13mm; height: 10mm; border: 0.4mm solid #b9a8d6; border-radius: 2mm; vertical-align: middle; background: #fff; }
.box.w { min-width: 20mm; } .box.s { min-width: 9mm; }
.card { border: 0.4mm solid #e4daf2; border-radius: 4mm; padding: 2.5mm 4mm; background: #fff; }
.card.tint { background: var(--soft); border-color: transparent; }
.grow { flex: 1; }
.fill { flex: 1; align-content: space-evenly; }
.foot .score2 { margin-left: 4mm; font-size: 8.5pt; color: #8a7aa3; }
.row { display: flex; gap: 4mm; } .row > * { flex: 1; }
.center { text-align: center; }
.muted { color: #8a7aa3; font-size: 9pt; }
/* 計算 */
.drill { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8mm; font-size: 17pt; }
.drill.c3 { grid-template-columns: 1fr 1fr 1fr; font-size: 15pt; gap: 0 5mm; }
.drill .p { display: flex; align-items: center; gap: 2mm; padding: 1.3mm 0; border-bottom: 0.25mm dotted #eadff5; }
.drill .n { font-size: 8pt; color: #b9a8d6; width: 5mm; font-family: 'Zen Maru Gothic'; }
.drill .q { white-space: nowrap; }
.vgrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4mm 6mm; }
.vgrid.c3 { grid-template-columns: repeat(3, 1fr); }
.vert { font-size: 17pt; border-collapse: collapse; margin: 0 auto; }
.vert td { width: 9mm; height: 10mm; text-align: center; padding: 0; }
.vert tr.ans td { border-top: 0.6mm solid #5a4672; }
.vert tr.ans td.d { border: 0.3mm dashed #c9b6e8; border-top: 0.6mm solid #5a4672; }
.vwrap { position: relative; padding-left: 5mm; }
.vwrap .n { position: absolute; left: 0; top: 0; font-size: 8pt; color: #b9a8d6; }
.frac { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; line-height: 1.05; margin: 0 0.6mm; font-size: 0.82em; }
.frac .bar { border-top: 0.35mm solid currentColor; width: 100%; }
.frac.box2 .boxf { width: 9mm; height: 7mm; border: 0.35mm solid #b9a8d6; border-radius: 1.2mm; margin: 0.4mm 0; }
.whole { font-size: 1em; margin-right: 0.3mm; }
.maze { border-collapse: separate; border-spacing: 1.6mm; margin: 0 auto; }
.maze td { width: 26mm; height: 13mm; border-radius: 3mm; border: 0.4mm solid #d9cbee; text-align: center; font-size: 12.5pt; background: #fff; }
.maze td.start, .maze td.goal { background: #fff7d6; }
.maze .tag { display: block; font-size: 7pt; color: #c49a2c; font-family: 'Zen Maru Gothic'; }
.code { display: flex; flex-wrap: wrap; gap: 3mm; justify-content: center; }
.code .cell { text-align: center; font-size: 13pt; }
.code .cell .box { display: block; margin: 1mm auto 0; min-width: 14mm; height: 12mm; }
.keytbl { border-collapse: collapse; margin: 2mm auto; font-size: 11pt; }
.keytbl td { border: 0.3mm solid #d9cbee; padding: 1mm 2.4mm; text-align: center; }
.keytbl tr:first-child td { background: #fff7d6; font-weight: 600; }
.pyr { display: flex; flex-direction: column; align-items: center; gap: 1.2mm; }
.pyr .r { display: flex; gap: 1.2mm; }
.pyr .b { width: 15mm; height: 11mm; border: 0.4mm solid #c9b6e8; border-radius: 2mm; display: flex; align-items: center; justify-content: center; font-size: 14pt; background: #fff; }
.pyr .b.f { background: #fff0f7; }
.magic { border-collapse: collapse; margin: 0 auto; }
.magic td { width: 15mm; height: 15mm; border: 0.5mm solid #b58cff; text-align: center; font-size: 16pt; }
.magic td.e { background: #f5f0ff; }
.shop { display: flex; gap: 3mm; justify-content: center; flex-wrap: wrap; }
.shop .it { border: 0.4mm solid #ffd1e6; border-radius: 3mm; padding: 1.5mm 3mm; text-align: center; font-size: 10.5pt; background: #fff; }
.shop .it b { display: block; font-size: 13pt; color: #e0559a; }
.wp { font-size: 12pt; line-height: 1.75; margin: 1mm 0; display: flex; gap: 2mm; align-items: flex-end; }
.wp .ansline { margin-left: auto; white-space: nowrap; }
/* 国語 */
.kana { font-size: 13pt; line-height: 2.1; }
.yomi { display: grid; grid-template-columns: 1fr 1fr; gap: 1mm 6mm; font-size: 15pt; }
.yomi .p { padding: 1mm 0; }
.yomi u { text-decoration: none; border-bottom: 0.5mm solid #3fbf98; }
.paren { display: inline-block; min-width: 20mm; height: 9mm; border: 0.35mm solid #b9e7d6; border-radius: 4mm; vertical-align: middle; margin-left: 1mm; }
.masu { display: inline-block; width: 16mm; height: 16mm; border: 0.45mm solid #7fcfb4; position: relative; vertical-align: middle; text-align: center; line-height: 15.5mm; font-size: 40pt; background: #fff; }
.masu::before { content: ''; position: absolute; left: 50%; top: 0; bottom: 0; border-left: 0.25mm dashed #cdeee2; }
.masu::after { content: ''; position: absolute; top: 50%; left: 0; right: 0; border-top: 0.25mm dashed #cdeee2; }
.masu .t { position: relative; z-index: 1; color: #d6d6d6; }
.masu .m { position: relative; z-index: 1; color: #3d3350; }
.trace { display: flex; align-items: center; gap: 1.8mm; margin: 1.5mm 0; }
.trace .info { width: 30mm; font-size: 9.5pt; line-height: 1.5; }
.trace .info b { font-size: 11pt; }
.kaki { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm 6mm; font-size: 14pt; }
.kaki .p { display: flex; align-items: center; gap: 1mm; flex-wrap: wrap; }
.rb { display: inline-flex; flex-direction: column; align-items: center; vertical-align: bottom; }
.rb .rt { font-size: 8pt; color: #3fbf98; line-height: 1; margin-bottom: 0.4mm; }
.rb .masu { width: 12mm; height: 12mm; line-height: 11.5mm; font-size: 28pt; }
.story { font-size: 13.5pt; line-height: 2.0; background: #f6fffb; border-radius: 4mm; padding: 3mm 5mm; border: 0.4mm solid #c9eedf; }
.qa { font-size: 12.5pt; line-height: 1.6; margin: 1.5mm 0; }
.ansbar { display: block; height: 10mm; border-bottom: 0.4mm solid #b9e7d6; margin: 0 0 1mm 6mm; }
.choice { display: inline-block; border: 0.35mm solid #c9b6e8; border-radius: 3mm; padding: 0 2mm; margin: 0 0.6mm; }
.wsearch { border-collapse: collapse; margin: 0 auto; }
.wsearch td { width: 11mm; height: 11mm; text-align: center; font-size: 15pt; border: 0.3mm solid #e4daf2; }
.chips { display: flex; flex-wrap: wrap; gap: 2mm; justify-content: center; font-size: 11.5pt; }
.chips span { border-radius: 4mm; padding: 0.5mm 3mm; background: #f5f0ff; }
.shiri { display: flex; align-items: center; flex-wrap: wrap; gap: 1.5mm; font-size: 14pt; }
.shiri .w { border: 0.4mm solid #c9eedf; border-radius: 4mm; padding: 1mm 3mm; background: #fff; }
.shiri .arrow { color: #b9a8d6; }
/* 英語 */
.en { font-family: 'Andika', sans-serif; }
.sound { display: inline-flex; gap: 1mm; }
.sound span { width: 9mm; height: 9mm; border: 0.4mm solid #9fd0f7; border-radius: 2mm; display: inline-flex; align-items: center; justify-content: center; font-family: 'Andika'; font-size: 15pt; background: #fff; }
.line4 { display: inline-block; width: 38mm; height: 10mm; vertical-align: bottom; background: linear-gradient(#fff 0 32%, #d7ebfb 32% 34%, #fff 34% 66%, #b8dcf7 66% 69%, #fff 69%); border-bottom: 0.4mm solid #4aa8ef; }
.line4.long { width: 100%; }
.tracew { font-family: 'Andika'; font-size: 26pt; color: #cfd8e3; letter-spacing: 1mm; }
.blend { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm 6mm; }
.blend .p { display: flex; align-items: center; gap: 2mm; }
.pick { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm 6mm; }
.pick .p { display: flex; align-items: center; gap: 2mm; font-family: 'Andika'; font-size: 14pt; }
.pick .opt { border: 0.35mm solid #c9e3f8; border-radius: 4mm; padding: 0 2.4mm; }
.stars { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2mm; }
.stars .s { display: flex; align-items: center; gap: 1.5mm; font-family: 'Andika'; font-size: 16pt; }
.family { display: flex; gap: 5mm; justify-content: center; }
.house { width: 52mm; border: 0.5mm solid #4aa8ef; border-radius: 3mm; background: #fff; position: relative; padding: 9mm 3mm 2mm; margin-top: 8mm; }
.house .roof { position: absolute; left: 50%; top: -9mm; transform: translateX(-50%); width: 0; height: 0; border-left: 28mm solid transparent; border-right: 28mm solid transparent; border-bottom: 12mm solid #bfe0fb; }
.house .fam { position: absolute; left: 0; right: 0; top: -6mm; text-align: center; font-family: 'Andika'; font-size: 16pt; font-weight: 700; color: #2f7fc0; }
.house .r { display: flex; align-items: center; gap: 1.5mm; font-family: 'Andika'; font-size: 15pt; margin: 1.2mm 0; }
.sw { display: flex; align-items: center; gap: 3mm; margin: 1mm 0; }
.sw .big { font-family: 'Andika'; font-size: 26pt; font-weight: 700; color: #2f7fc0; min-width: 22mm; text-align: center; background: #ecf6ff; border-radius: 3mm; }
.findgrid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 1.6mm; }
.findgrid span { font-family: 'Andika'; font-size: 14pt; text-align: center; border: 0.3mm solid #dbeaf7; border-radius: 3mm; padding: 1mm 0; }
.sent { font-family: 'Andika'; font-size: 18pt; display: flex; align-items: center; gap: 3mm; margin: 1mm 0; }
/* カレンダー・きろく */
.cal { width: 100%; border-collapse: separate; border-spacing: 1.6mm; }
.cal th { font-family: 'Zen Maru Gothic'; font-size: 10pt; color: #8a7aa3; }
.cal td { height: 26mm; border-radius: 3mm; border: 0.4mm solid #e4daf2; vertical-align: top; padding: 1mm 1.5mm; font-size: 10pt; background: #fff; }
.cal td.off { border: none; background: transparent; }
.cal td .st { display: flex; justify-content: center; margin-top: 2mm; }
.cal td.sun { background: #fff8ef; }
.log { width: 100%; border-collapse: collapse; font-size: 9pt; }
.log th, .log td { border: 0.3mm solid #d9cbee; padding: 1mm; height: 6.6mm; }
.log th { background: #f5f0ff; font-family: 'Zen Maru Gothic'; }
/* こたえ */
.ak { columns: 2; column-gap: 8mm; font-size: 9pt; line-height: 1.45; }
.ak .day { break-inside: avoid; margin-bottom: 2.5mm; }
.ak h3 { font-family: 'Zen Maru Gothic'; font-size: 10pt; margin: 0 0 0.5mm; color: #7a5fb0; border-bottom: 0.3mm solid #e4daf2; }
.ak .sh b { color: #4a3b63; }
`;

const FRONT_STK = ['youcandoit', 'imoff', 'yay', 'peek', 'thankyou'];
const BACK_STK = ['hmm', 'what', 'bow', 'seeyou', 'yay'];
export function page({ subject, title, level, dateLabel, side, sheetNo, body, msgIndex = 0 }) {
  const s = SUBJECTS[subject];
  return `<section class="page" style="--c:${s.color};--soft:${s.soft}">
  <div class="head">
    ${sticker((side === 'うら' ? BACK_STK : FRONT_STK)[((msgIndex || 0) + (sheetNo || 0)) % 5], 24)}
    <div class="title"><span class="badge">${s.name}</span><span class="lv">${level || ''}</span><h1>${title}</h1></div>
    <div class="side">
      <span>${dateLabel}</span><span>${side === 'うら' ? '（うら）' : '（おもて）'}</span>
      <span>なまえ</span><span class="line"></span>
      <span>かかった じかん</span><span><span class="line s"></span> ふん</span>
      <span>きもち</span><span class="moods">${face('good')}${face('ok')}${face('hard')}</span>
    </div>
  </div>
  <div class="body">${body}</div>
  <div class="foot">${heart(12)} ${messageFor(msgIndex)} ${sparkle(11)}<span class="side">おうちの ひと：　　／　　もん</span></div>
</section>`;
}

export function inst(no, text, small = '') {
  return `<div class="inst"><span class="no">${no}</span>${text}${small ? ` <small>${small}</small>` : ''}</div>`;
}

export function doc(title, pages) {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${CSS}
${stickerCSS()}</style></head><body>${pages.join('\n')}</body></html>`;
}

export { star, rainbow, sparkle, heart, unicorn };
