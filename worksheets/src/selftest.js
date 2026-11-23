// すべてのレベルで プリントが作れるか確認する: npm test
import { makeRng } from './rng.js';
import { MATH_LEVELS, mathSheet, parseFact } from './math.js';
import { KOKUGO_LEVELS, kokugoSheet } from './kokugo.js';
import { ENGLISH_LEVELS, englishSheet } from './english.js';

let n = 0;
const ctxBase = { volume: 1, kokugoCfg: { kanjiStart: 40, newPerDay: 2 }, englishCfg: { sightStart: 0, sightPerWeek: 3 }, reviewFacts: ['13-7', '8+6', '7×8'], reviewKanji: ['休'], reviewWords: ['the'] };
for (let d = 0; d < 12; d++) {
  const ctx = { ...ctxBase, dayIndex: d, studyDayIndex: d * 2, storyIndex: d };
  for (const l of MATH_LEVELS) { const s = mathSheet(makeRng(`t${d}${l.code}`), l.code, ctx); if (!s.front || !s.back) throw new Error(l.code); n++; }
  for (const l of KOKUGO_LEVELS) { kokugoSheet(makeRng(`k${d}${l.code}`), l.code, ctx); n++; }
  for (const l of ENGLISH_LEVELS) { englishSheet(makeRng(`e${d}${l.code}`), l.code, ctx); n++; }
}
console.assert(parseFact('13-7').a === 6 && parseFact('7×8').a === 56 && parseFact('13－7').a === 6, 'parseFact');
console.log(`ok: ${n} sheets`);
