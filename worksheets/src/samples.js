// 全レベルの見本（おもて・うら）を output/samples.html に作る: node src/samples.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRng } from './rng.js';
import { page, doc } from './layout.js';
import { MATH_LEVELS, mathSheet } from './math.js';
import { KOKUGO_LEVELS, kokugoSheet } from './kokugo.js';
import { ENGLISH_LEVELS, englishSheet } from './english.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv[2];
const pages = [];
const ctx = (i) => ({ dayIndex: i, studyDayIndex: 8, volume: 1, storyIndex: i, kokugoCfg: { kanjiStart: 40 }, englishCfg: { sightStart: 6 } });
const add = (subject, list, fn) => list.forEach((l, i) => {
  if (only && !l.code.startsWith(only)) return;
  const s = fn(makeRng('sample' + l.code), l.code, ctx(i));
  const base = { subject, title: s.title, level: s.level.code, dateLabel: 'みほん', sheetNo: i, msgIndex: i };
  pages.push(page({ ...base, side: 'おもて', body: s.front }), page({ ...base, side: 'うら', body: s.back }));
});
add('math', MATH_LEVELS, mathSheet);
add('kokugo', KOKUGO_LEVELS.filter((l) => !l.todo), kokugoSheet);
add('english', ENGLISH_LEVELS, englishSheet);
fs.mkdirSync(path.join(ROOT, 'output'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'output', 'samples.html'), doc('レベル見本', pages));
console.log('pages:', pages.length);
