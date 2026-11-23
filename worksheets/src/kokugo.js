// 国語：漢字（よみ・なぞり・かきとり）＋ うら面（読解・カタカナ・ことばのきまり・ことばあそび）
import { inst, star, sparkle } from './layout.js';
import { sticker } from './art.js';
import { KANJI1 } from './data/kanji1.js';
import { STORIES, KATAKANA_WORDS, HIRAGANA_ONLY, JOSHI, SPELL, NARABE, RIDDLES, OPPOSITES, SHIRITORI, PALINDROMES, WS_THEMES } from './data/kokugo-bank.js';

export const KOKUGO_LEVELS = [
  { code: 'K01', grade: 1, name: 'ひらがな', kanji: null },
  { code: 'K02', grade: 1, name: 'ちいさい「っ」「ゃゅょ」・のばす おと', kanji: null },
  { code: 'K03', grade: 1, name: 'カタカナ', kanji: null },
  { code: 'K04', grade: 1, name: '1年の かんじ（1〜40）', kanji: [0, 40] },
  { code: 'K05', grade: 1, name: '1年の かんじ（41〜80）', kanji: [40, 80] },
  { code: 'K06', grade: 1, name: '1年の まとめ・ぶんしょう', kanji: [0, 80] },
  // 2年以降は data/ に漢字データを足して有効にする（README参照）
  { code: 'K07', grade: 2, name: '2年の かんじ①（データ追加が必要）', kanji: [0, 80], todo: true },
];
export const kokugoLevel = (c) => KOKUGO_LEVELS.find((l) => l.code === c) || KOKUGO_LEVELS[4];
export const nextKokugoLevel = (c) => { const i = KOKUGO_LEVELS.findIndex((l) => l.code === c); return KOKUGO_LEVELS[Math.min(i + 1, KOKUGO_LEVELS.length - 1)]; };

const TO_KATA = (s) => s.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
// {漢字} を <u>漢字</u> に、ふりがなを付けない形
const markU = (s) => s.replace(/\{([^}]+)\}/g, '<u>$1</u>');
const plain = (s) => s.replace(/[{}]/g, '');

// 月の中で「新しい漢字」をどこから始めるかを決める
export function kanjiForDay(ctx) {
  const { kanjiStart = 40, newPerDay = 2 } = ctx.kokugoCfg || {};
  const i0 = kanjiStart + ctx.studyDayIndex * newPerDay;
  const learnedEnd = Math.min(KANJI1.length, i0);
  const fresh = [];
  if (!ctx.kanjiReviewOnly) for (let i = i0; i < i0 + newPerDay && i < KANJI1.length; i++) fresh.push(i);
  return { fresh, learnedEnd };
}

function kanjiFront(r, ctx) {
  const { fresh, learnedEnd } = kanjiForDay(ctx);
  const missed = (ctx.reviewKanji || []).map((k) => KANJI1.findIndex((e) => e[0] === k)).filter((i) => i >= 0);
  const learned = [...Array(learnedEnd).keys()];
  // なぞり：新しい字（なければ にがて → ランダム復習）を3つ
  const traceIdx = [...fresh];
  for (const i of r.shuffle(missed)) if (traceIdx.length < 3 && !traceIdx.includes(i)) traceIdx.push(i);
  for (const i of r.shuffle(learned)) if (traceIdx.length < 3 && !traceIdx.includes(i)) traceIdx.push(i);
  const pool = [...new Set([...traceIdx, ...missed, ...missed, ...r.shuffle(learned).slice(0, 12)])];
  const yomi = r.sample(pool, 8); let kaki = r.sample(pool.filter((i) => !yomi.includes(i)), 6);
  if (kaki.length < 6) kaki = kaki.concat(r.sample(learned.filter((i) => !yomi.includes(i) && !kaki.includes(i)), 6 - kaki.length));
  const trace = traceIdx.map((i) => {
    const [k, rd] = KANJI1[i];
    const tag = fresh.includes(i) ? `<span class="badge" style="font-size:8pt;padding:0 2mm">あたらしい</span>` : '<span class="muted">ふくしゅう</span>';
    return `<div class="trace"><div class="info">${tag}<br><b>${k}</b>　${rd}</div><span class="masu"><span class="m">${k}</span></span><span class="masu"><span class="t">${k}</span></span><span class="masu"><span class="t">${k}</span></span><span class="masu"></span><span class="masu"></span><span class="masu"></span></div>`;
  }).join('');
  const yomiHtml = yomi.map((i, n) => `<div class="p">(${n + 1}) ${markU(KANJI1[i][3])}<br><span class="muted">よみ</span><span class="paren"></span></div>`).join('');
  const kakiHtml = kaki.map((i, n) => {
    const [k, , y, s] = KANJI1[i];
    const html = s.replace(/\{([^}]+)\}/, () => `<span class="rb"><span class="rt">${y}</span><span class="masu"></span></span>`);
    return `<div class="p">(${n + 1}) ${html}</div>`;
  }).join('');
  return {
    html: `${inst(1, 'かんじを なぞって かこう', 'はじめは うすい じを なぞる → じぶんで かく')}<div class="card">${trace}</div>
    ${inst(2, '——の かんじの よみかたを かこう')}<div class="yomi card">${yomiHtml}</div>
    ${inst(3, '□に かんじを かこう')}<div class="kaki card">${kakiHtml}</div>`,
    ans: `よみ: ${yomi.map((i, n) => `(${n + 1})${KANJI1[i][2]}`).join(' ')}　かき: ${kaki.map((i, n) => `(${n + 1})${KANJI1[i][0]}`).join(' ')}`,
    kanji: traceIdx.map((i) => KANJI1[i][0]),
  };
}

// かんじが まだ のレベル用（ひらがな・カタカナ中心）
function kanaFront(r, level) {
  const words = r.sample(KATAKANA_WORDS, 8);
  const sp = r.sample(SPELL, 6);
  return {
    html: `${inst(1, 'カタカナで かこう')}<div class="kaki card">${words.map((w, n) => `<div class="p">(${n + 1}) ${w} → ${'<span class="masu" style="width:11mm;height:11mm;line-height:10.5mm;font-size:24pt"></span>'.repeat([...TO_KATA(w)].length)}</div>`).join('')}</div>
    ${inst(2, 'ただしい ほうに ○を つけよう')}<div class="yomi card">${sp.map(([a, b], n) => { const o = r.chance(0.5) ? [a, b] : [b, a]; return `<div class="p">(${n + 1}) <span class="choice">${o[0]}</span> <span class="choice">${o[1]}</span></div>`; }).join('')}</div>`,
    ans: `カタカナ: ${words.map(TO_KATA).join('、')}　ただしい: ${sp.map(([a]) => a).join('、')}`,
  };
}

// ---------- うら面 ----------
function storyBack(r, ctx) {
  const st = STORIES[ctx.storyIndex % STORIES.length];
  return {
    html: `${inst('★', 'おはなしを よんで こたえよう', 'こえに だして 2かい よもう')}
    <div class="story"><b>「${plain(st.title)}」</b><br>${plain(st.text)}</div>
    ${st.q.map(([q], n) => `<div class="qa">(${n + 1}) ${plain(q)}<span class="ansbar"></span></div>`).join('')}
    <div class="muted">よめたら ほしを ぬろう：1かいめ ${star(16, '#fff', '#c9b6e8')} 2かいめ ${star(16, '#fff', '#c9b6e8')}</div>`,
    ans: `おはなし「${plain(st.title)}」: ${st.q.map(([, a], n) => `(${n + 1})${a}`).join(' ')}`,
  };
}
function kataBack(r) {
  const kata = r.sample(KATAKANA_WORDS, 6), hira = r.sample(HIRAGANA_ONLY, 6);
  const mix = r.shuffle([...kata, ...hira]);
  const rid = r.pick(RIDDLES);
  const conv = r.sample(KATAKANA_WORDS.filter((w) => !kata.includes(w) && w.length <= 5), 4);
  return {
    html: `${inst('★', 'カタカナで かく ことばを さがそう', 'カタカナで かく ことばに ○を つけて、カタカナで かこう')}
    <div class="card tint chips">${mix.map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="card yomi">${[1, 2, 3, 4, 5, 6].map((n) => `<div class="p">(${n}) <span class="paren" style="min-width:55mm"></span></div>`).join('')}</div>
    ${inst('★', 'ひらがなを カタカナに しよう')}<div class="kaki card">${conv.map((w, n) => `<div class="p">(${n + 1}) ${w} → ${'<span class="masu" style="width:11mm;height:11mm;line-height:10.5mm;font-size:24pt"></span>'.repeat([...TO_KATA(w)].length)}</div>`).join('')}</div>
    ${riddleBox(rid)}`,
    ans: `カタカナ: ${kata.map(TO_KATA).join('、')}　かきかえ: ${conv.map(TO_KATA).join('、')}　なぞなぞ: ${rid[1]}`,
  };
}
function grammarBack(r) {
  const js = r.sample(JOSHI, 5); const nb = r.sample(NARABE, 2); const opp = r.sample(OPPOSITES, 4);
  const jHtml = js.map((s, n) => `<div class="qa">(${n + 1}) ${s.replace(/\[([^,\]]+),([^\]]+)\]/g, (_, a, b) => { const o = r.chance(0.5) ? [a, b] : [b, a]; return `（<span class="choice">${o[0]}</span>・<span class="choice">${o[1]}</span>）`; })}</div>`).join('');
  const jAns = js.map((s, n) => `(${n + 1})${[...s.matchAll(/\[([^,\]]+),/g)].map((m) => m[1]).join('・')}`).join(' ');
  return {
    html: `${inst('★', 'ただしい ほうに ○を つけよう', '「は・わ」「を・お」「へ・え」')}<div class="card">${jHtml}</div>
    ${inst('★', 'ことばを ならべて ぶんに しよう')}<div class="card">${nb.map((w, n) => `<div class="qa">(${n + 1}) ${r.shuffle(w).map((x) => `<span class="choice">${x}</span>`).join(' ')}<span class="ansbar"></span></div>`).join('')}</div>
    ${inst('★', 'はんたいの ことばを かこう')}<div class="card yomi">${opp.map(([a], n) => `<div class="p">(${n + 1}) ${a} ⇔ <span class="paren" style="min-width:30mm"></span></div>`).join('')}</div>`,
    ans: `は・を・へ: ${jAns}　ならべかえ: ${nb.map((w) => w.join(' ')).join(' / ')}　はんたい: ${opp.map(([a, b]) => `${a}⇔${b}`).join('、')}`,
  };
}
function wordSearch(r) {
  const th = r.pick(WS_THEMES); const N = 6;
  const grid = Array.from({ length: N }, () => Array(N).fill(''));
  const placed = [];
  for (const w of r.shuffle(th.words)) {
    if (placed.length >= 5) break;
    const cs = [...w];
    for (let t = 0; t < 60; t++) {
      const dir = r.pick([[0, 1], [1, 0]]); const i = r.int(0, N - 1 - dir[0] * (cs.length - 1)); const j = r.int(0, N - 1 - dir[1] * (cs.length - 1));
      if (i < 0 || j < 0) continue;
      if (cs.every((c, k) => { const g = grid[i + dir[0] * k][j + dir[1] * k]; return g === '' || g === c; })) {
        cs.forEach((c, k) => { grid[i + dir[0] * k][j + dir[1] * k] = c; }); placed.push(w); break;
      }
    }
  }
  const fill = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわ';
  const html = grid.map((row) => `<tr>${row.map((c) => `<td>${c || fill[r.int(0, fill.length - 1)]}</td>`).join('')}</tr>`).join('');
  return { theme: th.name, words: placed, html: `<table class="wsearch">${html}</table>` };
}
function playBack(r) {
  const ws = wordSearch(r); const ch = r.pick(SHIRITORI); const blanks = r.sample([1, 2, 3, 4], 2).sort();
  const pal = r.pick(PALINDROMES); const rid = r.pick(RIDDLES);
  const palHtml = [...pal[0]].map((c, i) => (i === pal[1] ? '<span class="box s"></span>' : c)).join(' ');
  return {
    html: `${inst('★', `ことばさがし「${ws.theme}」`, 'たて（↓）と よこ（→）に かくれた ことばを ○で かこもう')}
    <div class="card tint" style="display:flex;align-items:center;gap:6mm;justify-content:center">${ws.html}<div class="muted">かくれて いる かず：${ws.words.length}こ<br><br>${sticker('peek', 26)}</div></div>
    ${inst('★', 'しりとりを つなげよう')}<div class="card shiri">${ch.map((w, i) => (blanks.includes(i) ? `<span class="w">${w[0]}${'＿'.repeat(w.length - 1)}</span>` : `<span class="w">${w}</span>`)).join('<span class="arrow">→</span>')}</div>
    <div class="row"><div class="card"><b>かいぶん</b> <span class="muted">うえから よんでも したから よんでも おなじ</span><div style="font-size:16pt;margin-top:1mm">${palHtml}</div></div>${riddleBox(rid, true)}</div>`,
    ans: `ことばさがし: ${ws.words.join('、')}　しりとり: ${ch.join('→')}　かいぶん: ${pal[0]}　なぞなぞ: ${rid[1]}`,
  };
}
function spellBack(r) {
  const sp = r.sample(SPELL, 8); const rid = r.pick(RIDDLES); const opp = r.sample(OPPOSITES, 4);
  return {
    html: `${inst('★', 'ただしい かきかたは どっち？', 'ちいさい「っ」「ゃ ゅ ょ」、のばす おとに きを つけよう')}
    <div class="card yomi">${sp.map(([a, b], n) => { const o = r.chance(0.5) ? [a, b] : [b, a]; return `<div class="p">(${n + 1}) <span class="choice">${o[0]}</span> <span class="choice">${o[1]}</span></div>`; }).join('')}</div>
    ${inst('★', 'はんたいの ことばを かこう')}<div class="card yomi">${opp.map(([a], n) => `<div class="p">(${n + 1}) ${a} ⇔ <span class="paren" style="min-width:30mm"></span></div>`).join('')}</div>
    ${inst('★', 'きょうの ことば日記', 'きょう あった ことを 1ぶん かこう')}<div class="card"><span class="ansbar"></span><span class="ansbar"></span></div>
    ${riddleBox(rid)}`,
    ans: `かきかた: ${sp.map(([a]) => a).join('、')}　はんたい: ${opp.map(([a, b]) => `${a}⇔${b}`).join('、')}　なぞなぞ: ${rid[1]}`,
  };
}
function riddleBox([q], small = false) {
  return `<div class="card tint" ${small ? '' : 'style="display:flex;align-items:center;gap:3mm"'}>${sparkle(16, '#3fbf98')} <b>ユニの なぞなぞ</b>　${q}　こたえ <span class="paren" style="min-width:28mm"></span></div>`;
}

export function kokugoSheet(r, code, ctx) {
  const level = kokugoLevel(code);
  const front = level.kanji ? kanjiFront(r, ctx) : kanaFront(r, level);
  const backs = [storyBack, playBack, grammarBack, kataBack, storyBack, spellBack];
  const b = backs[ctx.dayIndex % backs.length](r, ctx);
  return { level, title: level.kanji ? (ctx.kanjiReviewOnly ? 'かんじ ふくしゅう と ことば' : 'かんじ と ことば') : level.name, front: front.html, back: b.html, answers: { front: front.ans, back: b.ans }, kanji: front.kanji || [] };
}
