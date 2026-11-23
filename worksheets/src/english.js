// 英語：フォニックス ＋ サイトワーズ
import { inst, star, unicorn, sparkle, heart } from './layout.js';
import { icon, ICON_WORDS, sticker } from './art.js';

export const CVC = {
  a: ['cat', 'hat', 'bat', 'mat', 'rat', 'sat', 'fan', 'can', 'man', 'pan', 'ran', 'van', 'map', 'cap', 'nap', 'tap', 'bag', 'rag', 'tag', 'wag', 'dad', 'bad', 'sad', 'had', 'jam', 'ham', 'ram'],
  i: ['pig', 'big', 'dig', 'wig', 'pin', 'bin', 'fin', 'win', 'tin', 'lip', 'hip', 'dip', 'zip', 'sit', 'hit', 'fit', 'kit', 'bib', 'rib', 'kid', 'lid', 'hid', 'mix', 'six', 'fix'],
  o: ['dog', 'log', 'fog', 'hog', 'jog', 'box', 'fox', 'pot', 'hot', 'dot', 'cot', 'not', 'top', 'mop', 'hop', 'pop', 'cob', 'job', 'rob', 'nod', 'rod', 'god'].filter((w) => w !== 'god'),
  u: ['sun', 'run', 'fun', 'bun', 'cup', 'pup', 'bus', 'bug', 'hug', 'mug', 'rug', 'jug', 'tub', 'cub', 'rub', 'nut', 'cut', 'hut', 'gum', 'hum', 'mud', 'bud'],
  e: ['bed', 'red', 'fed', 'led', 'pen', 'hen', 'ten', 'men', 'den', 'web', 'jet', 'net', 'pet', 'wet', 'vet', 'get', 'leg', 'peg', 'beg', 'yes'],
};
export const FAMILIES = { a: ['at', 'an', 'ap', 'ag'], i: ['ig', 'in', 'it', 'ip'], o: ['og', 'ot', 'op'], u: ['ug', 'un', 'ut', 'ub'], e: ['et', 'en', 'ed'] };
const DIGRAPH = { sh: ['ship', 'shop', 'fish', 'dish', 'wish', 'shell', 'shed', 'cash'], ch: ['chip', 'chin', 'chop', 'rich', 'much', 'lunch', 'chat'], th: ['this', 'that', 'then', 'them', 'with', 'bath', 'math', 'thin'], ck: ['duck', 'sock', 'kick', 'back', 'neck', 'rock', 'pick'], wh: ['when', 'whip', 'which', 'whiz'] };
const BLENDS = ['frog', 'drum', 'flag', 'clap', 'stop', 'swim', 'crab', 'plum', 'grin', 'step', 'spot', 'trip', 'snap', 'glad', 'best', 'hand', 'jump', 'milk', 'tent', 'nest'];
const MAGIC_E = ['cake', 'make', 'game', 'name', 'bike', 'kite', 'time', 'nine', 'home', 'rope', 'bone', 'note', 'cube', 'tube', 'mule', 'cute', 'lake', 'ride'];
const TEAMS = ['rain', 'tail', 'play', 'day', 'tree', 'see', 'eat', 'sea', 'boat', 'goat', 'snow', 'grow', 'pie', 'tie', 'moon', 'book'];
const RCTRL = ['car', 'star', 'park', 'corn', 'fork', 'horse', 'her', 'fern', 'bird', 'girl', 'fur', 'turn', 'shirt', 'farm'];

// Dolch の pre-primer → primer の順。1日1〜2語ずつ。
export const SIGHT = ['a', 'I', 'the', 'see', 'can', 'like', 'is', 'to', 'and', 'go', 'my', 'you', 'it', 'in', 'we', 'up', 'look', 'here', 'said', 'play', 'big', 'little', 'red', 'blue', 'yellow', 'one', 'two', 'three', 'me', 'for', 'not', 'come', 'down', 'jump', 'run', 'help', 'make', 'find', 'where', 'away', 'funny', 'he', 'she', 'was', 'are', 'have', 'they', 'what', 'do', 'good', 'new', 'all', 'yes', 'no', 'be', 'eat', 'did', 'get', 'ride', 'saw', 'say', 'that', 'this', 'with', 'want', 'went', 'there', 'please', 'pretty', 'now'];

export const ENGLISH_LEVELS = [
  { code: 'E01', name: 'Letter sounds（アルファベットの おと）' },
  { code: 'E02', name: 'CVC words（3もじの ことば）', vowelsByWeek: ['a', 'i', 'o', 'u', 'e'] },
  { code: 'E03', name: 'CVC mix ＋ みじかい ぶん', vowelsByWeek: ['a', 'e', 'i', 'o', 'u'], mix: true },
  { code: 'E04', name: 'Digraphs（sh・ch・th・ck・wh）', words: DIGRAPH },
  { code: 'E05', name: 'Blends（fr・st・cl など）', list: BLENDS },
  { code: 'E06', name: 'Magic e（a_e・i_e・o_e・u_e）', list: MAGIC_E },
  { code: 'E07', name: 'Vowel teams（ai・ee・oa など）', list: TEAMS },
  { code: 'E08', name: 'Bossy r（ar・or・er・ir・ur）', list: RCTRL },
];
export const englishLevel = (c) => ENGLISH_LEVELS.find((l) => l.code === c) || ENGLISH_LEVELS[1];
export const nextEnglishLevel = (c) => { const i = ENGLISH_LEVELS.findIndex((l) => l.code === c); return ENGLISH_LEVELS[Math.min(i + 1, ENGLISH_LEVELS.length - 1)]; };

const CONS = 'bcdfghjklmnprstvwz'.split('');
function nonsense(r, v) { for (;;) { const w = r.pick(CONS) + v + r.pick(CONS.filter((c) => !'hjwvc'.includes(c))); if (!Object.values(CVC).flat().includes(w)) return w; } }

function sightForDay(ctx) {
  const { sightStart = 0, sightPerWeek = 3 } = ctx.englishCfg || {};
  const known = Math.min(SIGHT.length, sightStart + Math.floor(ctx.studyDayIndex * sightPerWeek / 7) + 1);
  return { today: SIGHT[known - 1], known: SIGHT.slice(0, known) };
}

function wordsFor(level, ctx) {
  if (level.vowelsByWeek) {
    const wk = Math.min(level.vowelsByWeek.length - 1, Math.floor(ctx.studyDayIndex / 7));
    const v = level.vowelsByWeek[wk];
    const pool = level.mix ? level.vowelsByWeek.slice(0, wk + 1).flatMap((x) => CVC[x]) : CVC[v];
    return { v, pool, label: `short ${v}` };
  }
  if (level.words) { const keys = Object.keys(level.words); const k = keys[Math.floor(ctx.studyDayIndex / 5) % keys.length]; return { v: k, pool: level.words[k], label: k }; }
  if (level.list) return { v: null, pool: level.list, label: level.code };
  return { v: 'a', pool: CVC.a, label: 'letters' };
}

function phonicsFront(r, level, ctx) {
  const { v, pool, label } = wordsFor(level, ctx);
  const missed = (ctx.reviewWords || []).filter((w) => pool.includes(w));
  const pics = ICON_WORDS.filter((w) => pool.includes(w));
  const blendWords = [...new Set([...missed, ...r.sample(pool, 6)])].slice(0, 6);
  // 1. おとを つなげて よもう
  const b1 = blendWords.map((w) => `<div class="p">${icon(w, 34) || sparkle(18, '#4aa8ef')}<span class="sound">${[...w].map((c) => `<span>${c}</span>`).join('')}</span> → <span class="line4"></span></div>`).join('');
  // 2. えに あう ことば（絵がある語だけ）
  let b2 = '', a2 = [];
  if (pics.length >= 2 && v && CVC[v]) {
    const chosen = r.sample(pics, Math.min(4, pics.length));
    b2 = `${inst(2, 'えに あう ことばに ○を つけよう', 'Circle the word.')}<div class="pick card">${chosen.map((w) => {
      const others = Object.keys(CVC).filter((x) => x !== v).map((x) => w[0] + x + w[2]);
      const opts = r.shuffle([w, ...r.sample(others, 2)]);
      a2.push(w);
      return `<div class="p">${icon(w, 40)}${opts.map((o) => `<span class="opt">${o}</span>`).join(' ')}</div>`;
    }).join('')}</div>`;
  } else {
    const chosen = r.sample(pool, 4);
    b2 = `${inst(2, 'よめたら ○、もういちど かこう', 'Read & write.')}<div class="pick card">${chosen.map((w) => { a2.push(w); return `<div class="p"><b>${w}</b> → <span class="line4"></span></div>`; }).join('')}</div>`;
  }
  // 3. ユニコーンは ほんものの ことばしか たべない
  const reals = r.sample(pool.filter((w) => w.length === 3), 5);
  const fakes = Array.from({ length: 3 }, () => nonsense(r, v || 'a'));
  const mix = r.shuffle([...reals, ...fakes]);
  const b3 = `${inst(3, 'ユニコーンの ごはん', 'ほんとうに ある ことばの ほしだけ ぬろう（Real or silly?）')}
  <div class="card tint" style="display:flex;align-items:center;gap:4mm">${sticker('thankyou', 26)}<div class="stars grow">${mix.map((w) => `<div class="s">${star(22, '#fff', '#9fd0f7')}${w}</div>`).join('')}</div></div>`;
  // 4. ぬけている ぼいん
  const vw = r.sample(pool.filter((w) => w.length === 3 && !blendWords.includes(w)), 4);
  const b4 = v && CVC[v] ? `${inst(4, 'ぬけている もじは どれ？', 'a・i・u・e・o から えらんで かこう')}<div class="pick card">${vw.map((w) => `<div class="p">${icon(w, 34) || sparkle(16, '#4aa8ef')}<span class="sound"><span>${w[0]}</span><span style="border-style:dashed"></span><span>${w[2]}</span></span><span class="muted">（a i u e o）</span></div>`).join('')}</div>` : '';
  return {
    label,
    html: `${inst(1, 'おとを つなげて よもう', 'Say each sound, then blend!  ゆびで おさえながら')}<div class="blend card">${b1}</div>${b2}${b3}${b4}`,
    ans: `blend: ${blendWords.join(', ')}　vowel: ${vw.join(', ')}　picture: ${a2.join(', ')}　real: ${reals.join(', ')}（silly: ${fakes.join(', ')}）`,
    words: blendWords,
  };
}

function sightBack(r, level, ctx) {
  const { today, known } = sightForDay(ctx);
  const review = [...new Set([...(ctx.reviewWords || []).filter((w) => SIGHT.includes(w)), ...known])];
  const two = [...new Set([today, ...(known.length > 1 ? r.sample(known.filter((w) => w !== today), 1) : [])])];
  const { v, pool } = wordsFor(level, ctx);
  // ことばさがし（サイトワーズを いろで ぬる）
  const targets = two;
  const grid = r.shuffle([...targets, ...targets, ...targets, ...r.sample(review.filter((w) => !targets.includes(w)), Math.min(4, review.length)), ...r.sample(pool, 18)]).slice(0, 24);
  const counts = targets.map((t) => grid.filter((g) => g === t).length);
  const fam = v && FAMILIES[v] ? r.pick(FAMILIES[v]) : null;
  const famWords = fam ? (pool.filter((w) => w.endsWith(fam))) : [];
  const sentenceObj = ICON_WORDS.filter((w) => pool.includes(w));
  const obj = sentenceObj.length ? r.pick(sentenceObj) : r.pick(pool);
  const sentence = known.includes('see') ? `I see a ${obj}.` : known.includes('the') ? `the ${obj}` : `a ${obj}`;
  const listen = r.sample(pool.filter((w) => w.length === 3), 3);
  const famHtml = fam && famWords.length >= 2 ? `${inst(3, 'ことばの おうち', `-${fam} の かぞく。あたまに もじを つけて ことばを つくろう`)}
  <div class="family">${[0, 1].map((k) => `<div class="house"><span class="roof"></span><span class="fam">_${fam}</span>${[0, 1, 2].map(() => `<div class="r">${heart(10, '#9fd0f7')}<span class="line4" style="width:34mm"></span></div>`).join('')}</div>`).slice(0, 1).join('')}
  <div class="card" style="flex:1"><div class="muted">つかえる もじ</div><div style="font-family:Andika;font-size:18pt;letter-spacing:3mm">${r.shuffle([...new Set(famWords.map((w) => w[0]))].concat(r.sample(CONS, 2))).join(' ')}</div><div class="muted">ほんとうに ある ことばに なるかな？ こえに だして たしかめよう</div></div></div>` : '';
  return {
    html: `${inst(1, 'きょうの サイトワーズ', 'Sight words: みたら すぐ よめる ことば')}
    <div class="card">${two.map((w) => `<div class="sw"><span class="big">${w}</span><span class="tracew">${w}</span><span class="tracew">${w}</span><span class="line4" style="width:40mm"></span></div>`).join('')}</div>
    ${inst(2, 'さがして いろを ぬろう', two.map((w, i) => `「${w}」は ${i === 0 ? 'ピンク' : 'みずいろ'}`).join('、'))}
    <div class="card tint findgrid">${grid.map((g) => `<span>${g}</span>`).join('')}</div>
    ${famHtml}
    ${inst(fam ? 4 : 3, 'きいて かこう', 'Listen & write.  おうちの ひとが いう ことばを かこう')}
    <div class="card" style="display:flex;gap:4mm;align-items:center">${listen.map((w, i) => `<span>(${i + 1})</span><span class="line4" style="width:34mm"></span>`).join('')}<span class="muted" style="font-size:7pt;transform:rotate(180deg);margin-left:auto">おうちの方：${listen.join(' / ')} をよんでください</span></div>
    ${inst(fam ? 5 : 4, 'よんでみよう', 'Read it!  よめたら ほしを ぬろう')}
    <div class="card sent">${icon(obj, 44)} <span>${sentence}</span> <span class="grow"></span>${star(22, '#fff', '#9fd0f7')}${star(22, '#fff', '#9fd0f7')}${star(22, '#fff', '#9fd0f7')}</div>`,
    ans: `listen: ${listen.join(', ')}　sight: ${two.map((w, i) => `${w}×${counts[i]}`).join(', ')}${fam ? `　-${fam}: ${famWords.join(', ')}` : ''}`,
    words: two,
  };
}

export function englishSheet(r, code, ctx) {
  const level = englishLevel(code);
  const f = phonicsFront(r, level, ctx); const b = sightBack(r, level, ctx);
  return { level, title: `Phonics: ${f.label}`, front: f.html, back: b.html, answers: { front: f.ans, back: b.ans }, words: [...f.words, ...b.words] };
}
