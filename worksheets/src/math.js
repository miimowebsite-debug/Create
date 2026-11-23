// 計算：1年〜6年までのレベル表と問題生成
import { inst, star, rainbow } from './layout.js';
import { sticker } from './art.js';

const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
const lcm = (a, b) => (a / gcd(a, b)) * b;

// ---------- 表示ヘルパー ----------
const fr = (n, d) => `<span class="frac"><span>${n}</span><span class="bar"></span><span>${d}</span></span>`;
function frHtml(n, d) { // 仮分数 → 帯分数などはしない（そのまま）
  if (d === 1) return `${n}`;
  return fr(n, d);
}
function frText(n, d) {
  const g = gcd(n, d); n /= g; d /= g;
  if (d === 1) return `${n}`;
  if (n > d) { const w = Math.floor(n / d); return `${w}と${n % d}/${d}`; }
  return `${n}/${d}`;
}
function mixedHtml(n, d) {
  const w = Math.floor(n / d), r = n % d;
  if (r === 0) return `${w}`;
  return (w ? `<span class="whole">${w}</span>` : '') + fr(r, d);
}
const dec = (int, places) => { // 整数 int を 10^places でわった小数の文字列
  const neg = int < 0; let s = String(Math.abs(int)).padStart(places + 1, '0');
  if (places) s = s.slice(0, -places) + '.' + s.slice(-places);
  s = s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return (neg ? '-' : '') + s;
};

// 二項の計算問題。x op y = a。int: 答えが整数のとき true
const P = (x, op, y, a, extra = {}) => ({ x, op, y, a, int: true, key: `${x}${op}${y}`, ...extra });

// ---------- 生成器 ----------
const G = {
  add10: (r) => { const a = r.int(1, 9); const b = r.int(1, 10 - a); return P(a, '+', b, a + b); },
  sub10: (r) => { const a = r.int(2, 10); const b = r.int(1, a - 1); return P(a, '-', b, a - b); },
  addCarry: (r) => { const a = r.int(2, 9); const b = r.int(Math.max(2, 11 - a), 9); return P(a, '+', b, a + b); },
  subBorrow: (r) => { const a = r.int(11, 18); const b = r.int(a - 9, 9); return P(a, '-', b, a - b); },
  sub20Easy: (r) => { const o = r.int(1, 9); const a = 10 + o; const b = r.int(1, o); return P(a, '-', b, a - b); },
  mixCarry: (r) => {
    const t = r.next();
    if (t < 0.4) return G.addCarry(r);
    if (t < 0.8) return G.subBorrow(r);
    return r.chance(0.5) ? G.add10(r) : G.sub20Easy(r);
  },
  three: (r) => {
    for (;;) {
      const a = r.int(1, 9), b = r.int(1, 9), c = r.int(1, 9);
      const ops = r.pick([['+', '+'], ['+', '-'], ['-', '+'], ['-', '-']]);
      let v = a; const s1 = ops[0] === '+' ? v + b : v - b; if (s1 < 0) continue;
      const s2 = ops[1] === '+' ? s1 + c : s1 - c; if (s2 < 0 || s2 > 20 || s1 > 20) continue;
      const a0 = ops[0] === '-' ? r.int(10, 18) : a; // 引き算から始まるときは大きめ
      const t1 = ops[0] === '+' ? a0 + b : a0 - b; if (t1 < 0 || t1 > 20) continue;
      const t2 = ops[1] === '+' ? t1 + c : t1 - c; if (t2 < 0 || t2 > 20) continue;
      return { qh: `${a0} ${sym(ops[0])} ${b} ${sym(ops[1])} ${c}`, a: t2, int: true, key: `${a0}${ops[0]}${b}${ops[1]}${c}` };
    }
  },
  tens: (r) => {
    const k = r.int(0, 3);
    if (k === 0) { const a = r.int(1, 8) * 10, b = r.int(1, 9 - a / 10) * 10; return P(a, '+', b, a + b); }
    if (k === 1) { const a = r.int(2, 10) * 10, b = r.int(1, a / 10 - 1) * 10; return P(a, '-', b, a - b); }
    if (k === 2) { const t = r.int(2, 9) * 10, o = r.int(1, 8), b = r.int(1, 9 - o); return P(t + o, '+', b, t + o + b); }
    const t = r.int(2, 9) * 10, o = r.int(2, 9), b = r.int(1, o); return P(t + o, '-', b, t + o - b);
  },
  twoOne: (r) => {
    if (r.chance(0.5)) { const t = r.int(1, 8) * 10, o = r.int(2, 9), b = r.int(10 - o, 9); return P(t + o, '+', b, t + o + b); }
    const t = r.int(2, 9) * 10, o = r.int(0, 8), b = r.int(o + 1, 9); return P(t + o, '-', b, t + o - b);
  },
  v2add: (r) => { const a = r.int(12, 89), b = r.int(11, 99 - a < 11 ? 11 : 99 - a); return P(a, '+', b, a + b, { vert: true }); },
  v2sub: (r) => { const a = r.int(30, 99), b = r.int(11, a - 5); return P(a, '-', b, a - b, { vert: true }); },
  v3: (r) => {
    if (r.chance(0.5)) { const a = r.int(100, 800), b = r.int(50, 999 - a); return P(a, '+', b, a + b, { vert: true }); }
    const a = r.int(200, 999), b = r.int(50, a - 20); return P(a, '-', b, a - b, { vert: true });
  },
  kukuA: (r) => { const a = r.pick([2, 5, 3, 4]), b = r.int(1, 9); return P(a, '×', b, a * b); },
  kukuB: (r) => { const a = r.pick([6, 7, 8, 9, 1]), b = r.int(1, 9); return P(a, '×', b, a * b); },
  kukuMix: (r) => { const a = r.int(2, 9), b = r.int(2, 9); return P(a, '×', b, a * b); },
  divFact: (r) => { const b = r.int(2, 9), q = r.int(1, 9); return P(b * q, '÷', b, q); },
  divRem: (r) => {
    const b = r.int(2, 9), q = r.int(1, 9), m = r.int(1, b - 1);
    return { qh: `${b * q + m} ÷ ${b}`, a: `${q} あまり ${m}`, rem: true, key: `${b * q + m}÷${b}` };
  },
  mul21: (r) => { const a = r.chance(0.6) ? r.int(12, 98) : r.int(102, 499), b = r.int(2, 9); return P(a, '×', b, a * b, { vert: true }); },
  mul22: (r) => { const a = r.int(12, 98), b = r.int(12, 98); return P(a, '×', b, a * b, { vert: true }); },
  v4: (r) => {
    if (r.chance(0.5)) { const a = r.int(1000, 7000), b = r.int(300, 9999 - a); return P(a, '+', b, a + b, { vert: true }); }
    const a = r.int(2000, 9999), b = r.int(300, a - 100); return P(a, '-', b, a - b, { vert: true });
  },
  decAdd1: (r) => {
    if (r.chance(0.5)) { const a = r.int(1, 89), b = r.int(1, 99 - a); return { qh: `${dec(a, 1)} + ${dec(b, 1)}`, a: dec(a + b, 1), key: `d${a}+${b}` }; }
    const a = r.int(10, 99), b = r.int(1, a - 1); return { qh: `${dec(a, 1)} － ${dec(b, 1)}`, a: dec(a - b, 1), key: `d${a}-${b}` };
  },
  fracSame: (r) => {
    const d = r.int(3, 12);
    if (r.chance(0.5)) { const a = r.int(1, d - 2), b = r.int(1, d - a); return { qh: `${fr(a, d)} + ${fr(b, d)}`, a: frText(a + b, d), key: `f${a}/${d}+${b}` }; }
    const a = r.int(2, d), b = r.int(1, a - 1); return { qh: `${fr(a, d)} － ${fr(b, d)}`, a: frText(a - b, d), key: `f${a}/${d}-${b}` };
  },
  div31: (r) => {
    const b = r.int(2, 9), q = r.int(12, 199), m = r.chance(0.5) ? 0 : r.int(1, b - 1);
    return m ? { qh: `${b * q + m} ÷ ${b}`, a: `${q} あまり ${m}`, rem: true } : P(b * q, '÷', b, q);
  },
  div2d: (r) => {
    const b = r.int(12, 49), q = r.int(2, 30), m = r.chance(0.4) ? r.int(1, b - 1) : 0;
    return m ? { qh: `${b * q + m} ÷ ${b}`, a: `${q} あまり ${m}`, rem: true } : P(b * q, '÷', b, q);
  },
  order: (r) => {
    const k = r.int(0, 3), a = r.int(2, 9), b = r.int(2, 9), c = r.int(2, 9);
    if (k === 0) return { qh: `${a} × ${b} － ${c}`, a: a * b - c, int: true };
    if (k === 1) return { qh: `${a} + ${b} × ${c}`, a: a + b * c, int: true };
    if (k === 2) return { qh: `( ${a} + ${b} ) × ${c}`, a: (a + b) * c, int: true };
    return { qh: `${a * b * 2} ÷ ${b} － ${a}`, a: a, int: true };
  },
  decMulInt: (r) => {
    if (r.chance(0.5)) { const a = r.int(11, 99), b = r.int(2, 9); return { qh: `${dec(a, 1)} × ${b}`, a: dec(a * b, 1) }; }
    const b = r.int(2, 9), q = r.int(11, 99); return { qh: `${dec(b * q, 1)} ÷ ${b}`, a: dec(q, 1) };
  },
  mixedSame: (r) => {
    const d = r.int(3, 9);
    const a = r.int(d + 1, 4 * d), b = r.int(1, 3 * d);
    if (r.chance(0.5)) return { qh: `${mixedHtml(a, d)} + ${mixedHtml(b, d)}`, a: frText(a + b, d) };
    const big = Math.max(a, b) + 1, small = Math.min(a, b);
    return { qh: `${mixedHtml(big, d)} － ${mixedHtml(small, d)}`, a: frText(big - small, d) };
  },
  decMulDec: (r) => { const a = r.int(11, 99), b = r.int(11, 49); return { qh: `${dec(a, 1)} × ${dec(b, 1)}`, a: dec(a * b, 2) }; },
  decDivDec: (r) => { const b = r.int(2, 9), q = r.int(2, 40); return { qh: `${dec(b * q, 1)} ÷ ${dec(b, 1)}`, a: `${q}` }; },
  reduce: (r) => { const g = r.int(2, 9), n = r.int(1, 8), d = r.int(n + 1, 10); if (gcd(n, d) !== 1) return G.reduce(r); return { qh: `${fr(n * g, d * g)} をやくぶん`, a: frText(n, d) }; },
  fracDiff: (r) => {
    const d1 = r.int(2, 9), d2 = r.int(2, 9); if (d1 === d2) return G.fracDiff(r);
    const n1 = r.int(1, d1 - 1), n2 = r.int(1, d2 - 1), L = lcm(d1, d2);
    const A = n1 * (L / d1), B = n2 * (L / d2);
    if (r.chance(0.5) || A <= B) return { qh: `${fr(n1, d1)} + ${fr(n2, d2)}`, a: frText(A + B, L) };
    return { qh: `${fr(n1, d1)} － ${fr(n2, d2)}`, a: frText(A - B, L) };
  },
  percent: (r) => { const base = r.int(2, 20) * 10, p = r.pick([10, 20, 25, 30, 40, 50, 60, 75, 80]); return { qh: `${base} の ${p}%`, a: `${base * p / 100}` }; },
  fracMul: (r) => { const b = r.int(2, 9), d = r.int(2, 9), a = r.int(1, b - 1), c = r.int(1, d - 1); return { qh: `${fr(a, b)} × ${fr(c, d)}`, a: frText(a * c, b * d) }; },
  fracDiv: (r) => { const b = r.int(2, 9), d = r.int(2, 9), a = r.int(1, b - 1), c = r.int(1, d - 1); return { qh: `${fr(a, b)} ÷ ${fr(c, d)}`, a: frText(a * d, b * c) }; },
  fracDecMix: (r) => { const a = r.int(1, 9), d = r.pick([3, 4, 6, 7, 9]), n = r.int(1, d - 1); return { qh: `${dec(a, 1)} × ${fr(n, d)}`, a: frText(a * n, 10 * d) }; },
  ratio: (r) => { const g = r.int(2, 9), a = r.int(1, 9), b = r.int(1, 9); if (gcd(a, b) !== 1 || a === b) return G.ratio(r); return { qh: `${a * g} : ${b * g} をかんたんに`, a: `${a}:${b}` }; },
  algebra: (r) => {
    const x = r.int(2, 15), k = r.int(0, 2);
    if (k === 0) { const b = r.int(3, 30); return { qh: `x + ${b} = ${x + b}`, a: `x=${x}` }; }
    if (k === 1) { const b = r.int(2, 9); return { qh: `x × ${b} = ${x * b}`, a: `x=${x}` }; }
    const b = r.int(1, x - 1); return { qh: `x － ${b} = ${x - b}`, a: `x=${x}` };
  },
};
const sym = (op) => ({ '-': '－', '+': '+', '×': '×', '÷': '÷' }[op] || op);

// ---------- レベル表 ----------
// per: おもての問題数。gen: 生成器。stepGen: 週ごとの段階（1〜4）で少し難しく
export const MATH_LEVELS = [
  { code: 'M01', grade: 1, name: '10までの たしざん', gen: ['add10'], per: 20 },
  { code: 'M02', grade: 1, name: '10までの ひきざん', gen: ['sub10'], per: 20 },
  { code: 'M03', grade: 1, name: 'くりあがりの ある たしざん', gen: ['addCarry', 'add10'], per: 20 },
  { code: 'M04', grade: 1, name: 'くりさがりの ある ひきざん', gen: ['subBorrow', 'sub20Easy'], per: 20 },
  { code: 'M05', grade: 1, name: 'くりあがり・くりさがり ミックス', gen: ['mixCarry'], per: 20 },
  { code: 'M06', grade: 1, name: '3つの かずの けいさん', gen: ['three', 'mixCarry'], per: 20 },
  { code: 'M07', grade: 1, name: 'なんじゅう と 2けたの けいさん', gen: ['tens', 'mixCarry'], per: 24 },
  { code: 'M08', grade: 2, name: '2けた ± 1けた（くりあがり・くりさがり）', gen: ['twoOne', 'tens'], per: 24 },
  { code: 'M09', grade: 2, name: 'ひっさん 2けたの たしざん', gen: ['v2add'], per: 12, vert: true },
  { code: 'M10', grade: 2, name: 'ひっさん 2けたの ひきざん', gen: ['v2sub'], per: 12, vert: true },
  { code: 'M11', grade: 2, name: 'ひっさん 3けたの たしざん・ひきざん', gen: ['v3'], per: 12, vert: true },
  { code: 'M12', grade: 2, name: 'かけざん九九（2・5・3・4のだん）', gen: ['kukuA'], per: 30 },
  { code: 'M13', grade: 2, name: 'かけざん九九（6・7・8・9・1のだん）', gen: ['kukuB'], per: 30 },
  { code: 'M14', grade: 2, name: '九九 ミックス', gen: ['kukuMix'], per: 36 },
  { code: 'M15', grade: 3, name: 'わりざん（九九の ぎゃく）', gen: ['divFact'], per: 30 },
  { code: 'M16', grade: 3, name: 'あまりの ある わりざん', gen: ['divRem'], per: 20 },
  { code: 'M17', grade: 3, name: '2・3けた × 1けた', gen: ['mul21'], per: 12, vert: true },
  { code: 'M18', grade: 3, name: '2けた × 2けた', gen: ['mul22'], per: 9, vert: true },
  { code: 'M19', grade: 3, name: '4けたの たしざん・ひきざん', gen: ['v4'], per: 12, vert: true },
  { code: 'M20', grade: 3, name: '小数・分数の たしざん・ひきざん', gen: ['decAdd1', 'fracSame'], per: 20 },
  { code: 'M21', grade: 4, name: '3けた ÷ 1けた', gen: ['div31'], per: 16 },
  { code: 'M22', grade: 4, name: '2けたで わる わりざん', gen: ['div2d'], per: 16 },
  { code: 'M23', grade: 4, name: '計算の じゅんじょ', gen: ['order'], per: 20 },
  { code: 'M24', grade: 4, name: '小数 × ÷ 整数', gen: ['decMulInt'], per: 20 },
  { code: 'M25', grade: 4, name: '帯分数の たしざん・ひきざん', gen: ['mixedSame'], per: 16 },
  { code: 'M26', grade: 5, name: '小数 × 小数・小数 ÷ 小数', gen: ['decMulDec', 'decDivDec'], per: 20 },
  { code: 'M27', grade: 5, name: '約分', gen: ['reduce'], per: 20 },
  { code: 'M28', grade: 5, name: '分母のちがう 分数の たしざん・ひきざん', gen: ['fracDiff'], per: 16 },
  { code: 'M29', grade: 5, name: '割合（%）', gen: ['percent'], per: 20 },
  { code: 'M30', grade: 6, name: '分数 × 分数・分数 ÷ 分数', gen: ['fracMul', 'fracDiv'], per: 16 },
  { code: 'M31', grade: 6, name: '分数と小数の まじった計算', gen: ['fracDecMix', 'fracMul'], per: 16 },
  { code: 'M32', grade: 6, name: '比', gen: ['ratio'], per: 20 },
  { code: 'M33', grade: 6, name: '文字と式（x を もとめよう）', gen: ['algebra'], per: 20 },
];
export const mathLevel = (code) => MATH_LEVELS.find((l) => l.code === code) || MATH_LEVELS[0];
export const nextMathLevel = (code) => { const i = MATH_LEVELS.findIndex((l) => l.code === code); return MATH_LEVELS[Math.min(i + 1, MATH_LEVELS.length - 1)]; };

// レビュー用：記録の「まちがえた もんだい」（例 13-7, 8+6, 7×8）を問題にもどす
export function parseFact(s) {
  const m = String(s).replace(/\s/g, '').replace(/[−－]/g, '-').replace('x', '×').replace('*', '×').replace('/', '÷').match(/^(\d+)([+\-×÷])(\d+)$/);
  if (!m) return null;
  const x = +m[1], y = +m[3], op = m[2];
  const a = op === '+' ? x + y : op === '-' ? x - y : op === '×' ? x * y : (x % y === 0 ? x / y : null);
  if (a === null || a < 0) return null;
  return P(x, op, y, a, { review: true });
}

function makeSet(r, level, n, review = [], preview = null, previewRate = 0) {
  const out = []; const seen = new Set();
  const rv = r.shuffle(review);
  let guard = 0;
  while (out.length < n && guard++ < 5000) {
    let p;
    if (rv.length && out.length % 3 === 1) p = rv.shift();
    else if (preview && r.chance(previewRate)) p = G[r.pick(preview.gen)](r);
    else p = G[r.pick(level.gen)](r);
    const k = p.key || p.qh;
    if (seen.has(k) && guard < 4000) continue;
    seen.add(k); out.push(p);
  }
  return out;
}

const qOf = (p) => p.qh || `${p.x} ${sym(p.op)} ${p.y}`;
const ansOf = (p) => `${p.a}`;

function drillHtml(ps, start = 1, cols = 2) {
  return `<div class="drill fill ${cols === 3 ? 'c3' : ''}">${ps.map((p, i) => `<div class="p"><span class="n">${start + i}</span><span class="q">${qOf(p)} =</span>${p.rem ? '<span class="box s"></span><small>あまり</small><span class="box s"></span>' : '<span class="box"></span>'}${p.review ? ' ' + star(11, '#ffd6ea', '#ff9fc9') : ''}</div>`).join('')}</div>`;
}
function vertHtml(p, n) {
  const xs = String(p.x), ys = String(p.y);
  const w = Math.max(xs.length, ys.length + 1, String(p.a).length) + (p.op === '×' && ys.length > 1 ? 1 : 0);
  const cells = (s, op = '') => {
    const pad = Array(w - s.length).fill('');
    const arr = pad.concat(s.split(''));
    if (op) arr[0] = sym(op);
    return arr.map((c) => `<td>${c}</td>`).join('');
  };
  const ansRow = Array(w).fill('<td class="d"></td>').join('');
  const extra = p.op === '×' && ys.length > 1 ? `<tr class="ans">${ansRow}</tr><tr>${Array(w).fill('<td class="d" style="border-top:0"></td>').join('')}</tr><tr class="ans">${ansRow}</tr>` : `<tr class="ans">${ansRow}</tr>`;
  return `<div class="vwrap"><span class="n">${n}</span><table class="vert"><tr>${cells(xs)}</tr><tr>${cells(ys, p.op)}</tr>${extra}</table></div>`;
}

// ---------- ゲーム（うら面） ----------
function rainbowMaze(r, level, review) {
  const R = 4, C = 5;
  // スタート(0,0)→ゴール(R-1,C-1) の右・下だけの道
  const path = [[0, 0]]; let i = 0, j = 0;
  while (i < R - 1 || j < C - 1) { if (i === R - 1) j++; else if (j === C - 1) i++; else if (r.chance(0.5)) i++; else j++; path.push([i, j]); }
  const onPath = new Set(path.map(([a, b]) => `${a},${b}`));
  const pool = []; for (let t = 0; t < 600; t++) { const p = G[r.pick(level.gen)](r); if (p.int !== false && typeof p.a === 'number') pool.push(p); }
  const by = {}; pool.forEach((p) => { (by[p.a] ||= new Map()).set(p.key || qOf(p), p); });
  const cand = Object.entries(by).filter(([, m]) => m.size >= path.length).map(([a]) => +a);
  let rule, isGood, goods, bads;
  if (cand.length) {
    const T = r.pick(cand); rule = `こたえが <b>${T}</b> の マス`;
    goods = r.shuffle([...by[T].values()]); bads = r.shuffle(pool.filter((p) => p.a !== T));
  } else {
    const sorted = pool.map((p) => p.a).sort((a, b) => a - b); const T = sorted[Math.floor(sorted.length / 2)];
    rule = `こたえが <b>${T}</b> より おおきい マス`;
    goods = r.shuffle(pool.filter((p) => p.a > T)); bads = r.shuffle(pool.filter((p) => p.a <= T));
  }
  const used = new Set(); const take = (arr) => { for (;;) { const p = arr.shift(); const k = p.key || qOf(p); if (!used.has(k) || !arr.length) { used.add(k); return p; } } };
  let rows = ''; const ans = [];
  for (let a = 0; a < R; a++) {
    rows += '<tr>';
    for (let b = 0; b < C; b++) {
      const good = onPath.has(`${a},${b}`); const p = take(good ? goods : bads);
      const cls = a === 0 && b === 0 ? 'start' : a === R - 1 && b === C - 1 ? 'goal' : '';
      const tag = cls === 'start' ? '<span class="tag">スタート</span>' : cls === 'goal' ? '<span class="tag">ゴール</span>' : '';
      rows += `<td class="${cls}">${tag}${qOf(p)}</td>`;
      if (good) ans.push(qOf(p).replace(/<[^>]+>/g, ''));
    }
    rows += '</tr>';
  }
  return {
    html: `${inst('★', 'にじの めいろ', `${rule}を いろで ぬって、ユニコーンを ゴールへ つれていこう`)}
    <div class="card tint center" style="display:flex;align-items:center;gap:3mm">${sticker('imoff', 24)}<table class="maze">${rows}</table>${rainbow(46)}</div>`,
    ans: `めいろ: ${ans.join(' → ')}`,
  };
}

const CODE_WORDS = ['ゆにこーん', 'にじいろ', 'がんばった', 'すてきなひ', 'ほしのくに', 'まほうのつの', 'きらきら', 'できたね', 'ふわふわ', 'つづけるちから', 'ありがとう', 'だいすき'];
function secretCode(r, level) {
  const word = r.pick(CODE_WORDS); const chars = [...new Set(word.split(''))];
  const pool = []; for (let t = 0; t < 800; t++) { const p = G[r.pick(level.gen)](r); if (!p.rem) pool.push(p); }
  const byA = new Map(); r.shuffle(pool).forEach((p) => { if (!byA.has(String(p.a))) byA.set(String(p.a), p); });
  const answers = [...byA.keys()]; if (answers.length < chars.length + 3) return null;
  const pickA = r.sample(answers, chars.length + 3);
  const map = {}; chars.forEach((c, i) => { map[c] = pickA[i]; });
  const decoys = 'あいうえおかさたなはまやらわ'.split('').filter((c) => !chars.includes(c));
  const table = pickA.map((a, i) => [a, i < chars.length ? chars[i] : r.pick(decoys)]);
  const sortedTable = table.sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]));
  const cells = word.split('').map((c, i) => `<div class="cell">${qOf(byA.get(map[c]))}<span class="box"></span><small class="muted">${i + 1}</small></div>`).join('');
  return {
    html: `${inst('★', 'あんごうを とこう', 'こたえの かずを ひょうで さがして、もじに しよう')}
    <div class="card tint"><table class="keytbl"><tr>${sortedTable.map(([a]) => `<td>${a}</td>`).join('')}</tr><tr>${sortedTable.map(([, c]) => `<td>${c}</td>`).join('')}</tr></table>
    <div class="code">${cells}</div>
    <div class="center" style="margin-top:2mm">ユニコーンからの ひみつの ことば：${'<span class="box s"></span>'.repeat(word.length)}</div></div>`,
    ans: `あんごう:「${word}」`,
  };
}

function pyramid(r, level) {
  const big = level.grade >= 3; const lo = big ? 5 : 1, hi = big ? 40 : (level.grade >= 2 ? 15 : 4);
  const base = Array.from({ length: 4 }, () => r.int(lo, hi));
  const rows = [base]; while (rows[0].length > 1) { const p = rows[0]; rows.unshift(p.slice(1).map((v, i) => v + p[i])); }
  // 下の段だけ見せる + ひとつ上の段から1つヒント
  const html = rows.map((row, ri) => `<div class="r">${row.map((v, ci) => {
    const show = ri === rows.length - 1 || (ri === rows.length - 2 && ci === 1);
    return `<div class="b ${show ? '' : 'f'}">${show ? v : ''}</div>`; }).join('')}</div>`).join('');
  return {
    html: `${inst('★', 'ピラミッド けいさん', 'となりどうしを たした かずを うえに かこう')}<div class="card tint pyr">${html}</div>`,
    ans: `ピラミッド: てっぺん ${rows[0][0]}（${rows.slice(1, -1).map((x) => x.join('・')).join(' / ')}）`,
  };
}

function magicSquare(r, level) {
  const base = [[2, 7, 6], [9, 5, 1], [4, 3, 8]];
  let sq = base; const rot = (m) => m[0].map((_, i) => m.map((row) => row[i]).reverse());
  for (let k = r.int(0, 3); k > 0; k--) sq = rot(sq);
  if (r.chance(0.5)) sq = sq.map((row) => row.slice().reverse());
  const add = level.grade >= 2 ? r.int(1, level.grade * 5) : 0; sq = sq.map((row) => row.map((v) => v + add));
  const sum = sq[0].reduce((a, b) => a + b, 0);
  const blanks = new Set(r.sample([...Array(9).keys()], level.grade >= 2 ? 5 : 4));
  const html = sq.map((row, i) => `<tr>${row.map((v, j) => blanks.has(i * 3 + j) ? '<td class="e"></td>' : `<td>${v}</td>`).join('')}</tr>`).join('');
  return {
    html: `${inst('★', 'まほうじん', `たて・よこ・ななめ、どれを たしても <b>${sum}</b> に なるように しよう`)}<div class="card tint" style="display:flex;align-items:center;justify-content:center;gap:6mm"><table class="magic">${html}</table><div class="muted">ヒント：<br>わかる れつから<br>うめよう ${star(14)}</div></div>`,
    ans: `まほうじん: ${sq.map((r2) => r2.join(' ')).join(' / ')}`,
  };
}

const SHOP_ITEMS = [['ほしの ピン', 'star'], ['にじの リボン'], ['つのの カチューシャ'], ['ハートの シール'], ['ゆめの ゼリー'], ['くもの わたあめ'], ['きらきら ペン'], ['まほうの ステッキ']];
function unicornShop(r, level) {
  const g = level.grade; const its = r.sample(SHOP_ITEMS, 4).map(([n]) => [n, g === 1 ? r.int(2, 9) : g === 2 ? r.int(12, 60) : r.int(80, 480)]);
  const [A, B, C, D] = its; const qs = []; const ans = [];
  qs.push(`${A[0]}と ${B[0]}を かうと、あわせて なんえん？`); ans.push(`${A[1] + B[1]}えん`);
  const have = g === 1 ? r.int(Math.max(C[1] + 1, 11), 18) : (g === 2 ? 100 : 1000);
  qs.push(`${have}えん もっています。${C[0]}を かうと、のこりは なんえん？`); ans.push(`${have - C[1]}えん`);
  if (g === 1) { qs.push(`${D[0]}と ${A[0]}、どちらが なんえん たかい？`); ans.push(`${D[1] >= A[1] ? D[0] : A[0]}が ${Math.abs(D[1] - A[1])}えん`); }
  else { const n = r.int(2, g === 2 ? 4 : 9); qs.push(`${D[0]}を ${n}こ かうと なんえん？`); ans.push(`${D[1] * n}えん`); }
  return {
    html: `${inst('★', 'ユニコーンの おみせやさん', 'しきと こたえを かこう')}
    <div class="card tint"><div class="shop">${its.map(([n, p]) => `<div class="it">${star(16)} ${n}<b>${p}えん</b></div>`).join('')}</div>
    ${qs.map((q, i) => `<div class="wp">(${i + 1}) ${q}<span class="ansline">しき <span class="box w"></span>　こたえ <span class="box w"></span></span></div>`).join('')}</div>`,
    ans: `おみせ: ${ans.join(' / ')}`,
  };
}

function mushikui(r, level, n) {
  const out = []; const ans = [];
  for (let t = 0; out.length < n && t < 400; t++) {
    const p = G[r.pick(level.gen)](r); if (!('x' in p)) continue;
    const hideX = r.chance(0.5);
    out.push(`<div class="p"><span class="n">${out.length + 1}</span><span class="q">${hideX ? '<span class="box s"></span>' : p.x} ${sym(p.op)} ${hideX ? p.y : '<span class="box s"></span>'} = ${p.a}</span></div>`);
    ans.push(hideX ? p.x : p.y);
  }
  if (!out.length) return null;
  return { html: `${inst('★', 'むしくい けいさん', 'あいている ところに はいる かずは？')}<div class="drill fill">${out.join('')}</div>`, ans: `むしくい: ${ans.join(', ')}` };
}

// ---------- 1まい分（おもて・うら） ----------
export function mathSheet(r, levelCode, ctx) {
  const level = mathLevel(levelCode);
  const preview = ctx.mixLevel ? mathLevel(ctx.mixLevel) : null;
  const review = (ctx.reviewFacts || []).map(parseFact).filter(Boolean);
  const per = Math.round(level.per * (ctx.volume || 1));
  const set = makeSet(r, level, per, review.slice(0, Math.ceil(per / 4)), preview, ctx.mixRate);
  const frontAns = set.map(ansOf);
  let front;
  if (level.vert) {
    const cols = per <= 9 ? 3 : 4;
    front = `${inst(1, 'ひっさんで けいさんしましょう', '1けたずつ ていねいに')}<div class="vgrid fill ${cols === 3 ? 'c3' : ''}">${set.map((p, i) => p.vert ? vertHtml(p, i + 1) : `<div>${i + 1}. ${qOf(p)} = <span class="box"></span></div>`).join('')}</div>`;
  } else {
    const cols = per > 26 ? 3 : 2;
    front = `${inst(1, 'けいさんを しましょう', `${star(12)} は まえに まちがえた もんだい。リベンジ！`)}${drillHtml(set, 1, cols)}`;
  }
  // うら：日によってゲームを入れかえる
  const intLevel = level.gen.every((g) => ['add10', 'sub10', 'addCarry', 'subBorrow', 'sub20Easy', 'mixCarry', 'three', 'tens', 'twoOne', 'kukuA', 'kukuB', 'kukuMix', 'divFact', 'v2add', 'v2sub', 'v3', 'mul21', 'v4', 'order'].includes(g));
  const games = intLevel ? [rainbowMaze, secretCode, pyramid, magicSquare, unicornShop] : [pyramid, magicSquare, unicornShop];
  const g1 = games[ctx.dayIndex % games.length];
  const gameA = g1(r, level) || pyramid(r, level);
  let gameB = (intLevel && !level.vert && g1 !== unicornShop && ctx.dayIndex % 2 === 0) ? mushikui(r, level, 8) : null;
  if (!gameB) {
    const extra = makeSet(r, level, level.vert ? (level.per <= 9 ? 3 : 4) : 10, review.slice(Math.ceil(per / 4)), preview, ctx.mixRate);
    gameB = {
      html: level.vert ? `${inst(2, 'ひっさん チャレンジ')}<div class="vgrid ${level.per <= 9 ? 'c3' : ''}">${extra.map((p, i) => vertHtml(p, i + 1)).join('')}</div>`
        : `${inst(2, 'スピード チャレンジ', 'きのうの タイムを こえられるかな？　タイム：　　ふん　　びょう')}${drillHtml(extra)}`,
      ans: `チャレンジ: ${extra.map(ansOf).join(', ')}`,
    };
  }
  return {
    level, title: level.name,
    front, back: `${gameA.html}${gameB.html}`,
    answers: { front: frontAns.map((a, i) => `(${i + 1})${a}`).join(' '), back: `${gameA.ans}　${gameB.ans}` },
  };
}

export const _G = G; // テスト用
