#!/usr/bin/env node
// 使い方: node src/generate.js --month 2026-12 [--pdf]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRng } from './rng.js';
import { page, doc, SUBJECTS, inst } from './layout.js';
import { unicorn, star, emptyStar, rainbow, heart, sparkle, cloud } from './art.js';
import { mathSheet, nextMathLevel, MATH_LEVELS, mathLevel } from './math.js';
import { kokugoSheet, nextKokugoLevel, kokugoLevel } from './kokugo.js';
import { englishSheet, nextEnglishLevel, englishLevel, SIGHT } from './english.js';
import { readLog, decide, weakItems, habitStats } from './progress.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true] : null)).filter(Boolean));
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const month = args.month || config.firstMonth;
const [Y, M] = month.split('-').map(Number);
const outDir = path.join(ROOT, 'output', month);
fs.mkdirSync(outDir, { recursive: true });

// ---------- 先月の結果から、今月のスタート地点を決める ----------
const prevMonth = M === 1 ? `${Y - 1}-12` : `${Y}-${String(M - 1).padStart(2, '0')}`;
const prevPlanFile = path.join(ROOT, 'output', prevMonth, 'plan.json');
const prev = fs.existsSync(prevPlanFile) ? JSON.parse(fs.readFileSync(prevPlanFile, 'utf8')) : null;
const log = readLog(path.join(ROOT, 'progress', 'log.csv'));
const start = prev ? prev.endState : config.start;
const decisions = {
  math: decide(log, 'math', start.levels.math, nextMathLevel),
  kokugo: decide(log, 'kokugo', start.levels.kokugo, nextKokugoLevel),
  english: decide(log, 'english', start.levels.english, nextEnglishLevel),
};
// 手動で上書きしたいとき：config.override.levels
const lv = { ...Object.fromEntries(Object.entries(decisions).map(([k, d]) => [k, d.level])), ...(config.override?.[month]?.levels || {}) };
const stage = config.override?.[month]?.volumeStage || start.volumeStage || 1;
const review = { math: weakItems(log, 'math'), kokugo: weakItems(log, 'kokugo'), english: weakItems(log, 'english') };
const kokugoCfg = { ...config.kokugo, kanjiStart: start.kanjiNext ?? config.kokugo.kanjiStart };
const englishCfg = { ...config.english, sightStart: start.sightNext ?? config.english.sightStart };

const STAGES = {
  1: { weekday: ['math', 'kokugo', 'english'], weekend: ['asobi', 'review'] },
  2: { weekday: ['math', 'math', 'kokugo', 'english'], weekend: ['asobi', 'review'] },
  3: { weekday: ['math', 'math', 'kokugo', 'kokugo', 'english'], weekend: ['asobi', 'review', 'english'] },
  4: { weekday: ['math', 'math', 'kokugo', 'kokugo', 'english'], weekend: ['asobi', 'review', 'math'] },
};
const plan = STAGES[stage];
const lightDays = config.lightDays ?? [0]; // 0=日曜

const WD = ['日', '月', '火', '水', '木', '金', '土'];
const daysInMonth = new Date(Y, M, 0).getDate();
const allPages = []; const answerDays = []; const weeks = [];
let studyDayIndex = 0; let sheetCount = 0;

for (let d = 1; d <= daysInMonth; d++) {
  const date = new Date(Y, M - 1, d); const wd = date.getDay();
  const iso = `${month}-${String(d).padStart(2, '0')}`;
  const dateLabel = `${M}/${d}（${WD[wd]}）`;
  const r = makeRng(`${config.seed || 'uni'}-${iso}`);
  const light = lightDays.includes(wd);
  const week = Math.floor((d - 1 + new Date(Y, M - 1, 1).getDay()) / 7);
  // 1週目は少なめ → 慣れたら ふつうの量（習慣づくりは「かんたん」から）
  const volume = d <= 7 ? 0.75 : d <= 14 ? 0.9 : 1;
  const lastWeek = d > daysInMonth - 7;
  const mixMath = decisions.math.action === 'consolidate' ? { mixLevel: MATH_LEVELS[Math.max(0, MATH_LEVELS.findIndex((l) => l.code === lv.math) - 1)].code, mixRate: 0.3 }
    : lastWeek ? { mixLevel: nextMathLevel(lv.math).code, mixRate: 0.2 } : {};
  const ctx = { dayIndex: d - 1, studyDayIndex, volume, kokugoCfg, englishCfg, storyIndex: Math.floor((d - 1) / 3), reviewFacts: review.math, reviewKanji: review.kokugo, reviewWords: review.english, ...mixMath };
  const subjects = light ? plan.weekend : plan.weekday;
  const dayAns = { label: dateLabel, sheets: [] };
  const pagesToday = [];
  subjects.forEach((subj, si) => {
    let s, subjKey = subj;
    const sctx = { ...ctx, dayIndex: ctx.dayIndex + si * 3 };
    if (subj === 'math') s = mathSheet(r, lv.math, sctx);
    else if (subj === 'kokugo') s = kokugoSheet(r, lv.kokugo, sctx);
    else if (subj === 'english') s = englishSheet(r, lv.english, sctx);
    else if (subj === 'asobi') {
      const m = mathSheet(r, lv.math, { ...sctx, volume: 0.5, dayIndex: d });
      const k = kokugoSheet(r, lv.kokugo, { ...sctx, dayIndex: 1 });
      s = { level: { code: 'あそび' }, title: 'ユニコーンの あそびプリント', front: m.back, back: k.back, answers: { front: m.answers.back, back: k.answers.back } };
    } else if (subj === 'review') {
      const m = mathSheet(r, lv.math, { ...sctx, volume: 0.8, dayIndex: d + 1 });
      const e = englishSheet(r, lv.english, sctx);
      s = { level: { code: 'ふりかえり' }, title: '1しゅうかんの ふりかえり', front: `${inst('♡', 'こんしゅう がんばった けいさん', 'さいごの いちまい。ゆっくり ていねいに')}${m.front.replace(/<div class="inst">.*?<\/div>/, '')}`, back: e.back, answers: { front: m.answers.front, back: e.answers.back } };
      subjKey = 'review';
    }
    if (!['math', 'kokugo', 'english'].includes(subj)) subjKey = subj;
    sheetCount++;
    const base = { subject: subjKey, title: s.title, level: s.level.code, dateLabel, sheetNo: si, msgIndex: d + si };
    pagesToday.push(page({ ...base, side: 'おもて', body: s.front }));
    pagesToday.push(page({ ...base, side: 'うら', body: s.back, msgIndex: d + si + 5 }));
    dayAns.sheets.push({ subject: SUBJECTS[subjKey].name, level: s.level.code, ...s.answers });
  });
  if (!light) studyDayIndex++;
  allPages.push(...pagesToday);
  (weeks[week] ||= []).push(...pagesToday);
  answerDays.push(dayAns);
}

// ---------- カレンダー（こども用）・きろく表（おとな用） ----------
function calendarPages() {
  const first = new Date(Y, M - 1, 1).getDay();
  let cells = ''; let day = 1 - first;
  for (let w = 0; w < 6 && day <= daysInMonth; w++) {
    cells += '<tr>';
    for (let k = 0; k < 7; k++, day++) {
      if (day < 1 || day > daysInMonth) { cells += '<td class="off"></td>'; continue; }
      const goal = [7, 14, 21, 28].includes(day + 0) ? sparkle(12, '#ff8fc7') : '';
      cells += `<td class="${k === 0 ? 'sun' : ''}"><b>${day}</b> ${goal}<div class="st">${emptyStar(40)}</div></td>`;
    }
    cells += '</tr>';
  }
  const cal = `<section class="page" style="--c:#a77cff;--soft:#f5f0ff">
  <div class="head">${unicorn(70, 3)}<div class="title"><span class="badge">${M}がつの がんばりカレンダー</span><h1>まいにち ひとつ、ほしを ぬろう</h1></div>${rainbow(90)}</div>
  <div class="body"><table class="cal"><tr>${WD.map((w) => `<th>${w}</th>`).join('')}</tr>${cells}</table>
  <div class="card tint" style="display:flex;gap:4mm;align-items:center">${sparkle(16, '#ff8fc7')}<div>7・14・21・28日めの ほしが ぬれたら、<b>ユニコーン ごほうび</b>！<br><span class="muted">ごほうびは おうちの ひとと きめよう：</span> <span class="line" style="display:inline-block;width:80mm;border-bottom:0.3mm solid #b9a8d6"></span></div></div>
  </div><div class="foot">${heart(12)} できなかった 日が あっても だいじょうぶ。つぎの 日に また はじめれば いい。${sparkle(11)}</div></section>`;
  const rows = Array.from({ length: 22 }, () => `<tr>${'<td></td>'.repeat(8)}</tr>`).join('');
  const rec = `<section class="page" style="--c:#a77cff;--soft:#f5f0ff">
  <div class="head"><div class="title"><span class="badge">おうちの方へ</span><h1>${M}月の きろく表</h1></div><div class="muted" style="max-width:95mm">まるつけ後に記入 → 月末に <b>progress/log.csv</b> へ入力すると、来月のレベル・復習問題が自動で決まります。</div></div>
  <div class="body"><table class="log"><tr><th style="width:15mm">日付</th><th>教科</th><th>レベル</th><th>正解</th><th>問題数</th><th>分</th><th style="width:55mm">まちがえた問題（例 13-7 8+6 / 休 森 / the see）</th><th>メモ</th></tr>${rows}</table>
  <div class="card tint" style="font-size:9.5pt;line-height:1.6"><b>今月のレベル</b>　けいさん ${lv.math}「${mathLevel(lv.math).name}」／こくご ${lv.kokugo}「${kokugoLevel(lv.kokugo).name}」／えいご ${lv.english}「${englishLevel(lv.english).name}」<br>
  <b>声かけのコツ</b>：結果より「やりきったこと」「なおしたこと」をほめる。まちがいは消しゴムで消さず、横にもう一度書かせると“伸びた跡”が見えて自信になります。</div></div></section>`;
  return [cal, rec];
}

const cover = calendarPages();
const title = `${Y}年${M}月 ユニコーンプリント`;
fs.writeFileSync(path.join(outDir, 'worksheets.html'), doc(title, [...cover, ...allPages]));
weeks.filter(Boolean).forEach((p, i) => fs.writeFileSync(path.join(outDir, `week${i + 1}.html`), doc(`${title} ${i + 1}しゅうめ`, i === 0 ? [...cover, ...p] : p)));

// こたえ
const akHtml = `<section class="page" style="--c:#a77cff;--soft:#f5f0ff;height:auto;min-height:297mm"><div class="head"><div class="title"><span class="badge">こたえ</span><h1>${title}</h1></div></div>
<div class="body"><div class="ak">${answerDays.map((d) => `<div class="day"><h3>${d.label}</h3>${d.sheets.map((s) => `<div class="sh"><b>${s.subject} ${s.level}</b>　おもて: ${s.front}<br>うら: ${s.back}</div>`).join('')}</div>`).join('')}</div></div></section>`;
fs.writeFileSync(path.join(outDir, 'answers.html'), doc(`${title} こたえ`, [akHtml]).replace('.page { width: 210mm; height: 297mm;', '.page { width: 210mm;'));

// プランと次月への引き継ぎ
const newPerDay = config.kokugo.newPerDay || 2;
const endState = {
  levels: lv, volumeStage: stage,
  kanjiNext: Math.min(80, kokugoCfg.kanjiStart + studyDayIndex * newPerDay),
  sightNext: Math.min(SIGHT.length, englishCfg.sightStart + Math.floor(studyDayIndex * (config.english.sightPerWeek || 3) / 6) + 1),
};
const planObj = { month, generatedAt: new Date().toISOString(), startState: start, decisions, levels: lv, volumeStage: stage, review, sheets: sheetCount, studyDays: studyDayIndex, endState };
fs.writeFileSync(path.join(outDir, 'plan.json'), JSON.stringify(planObj, null, 2));
const hs = habitStats(log, prevMonth);
const report = `# ${title} 作成レポート

| 教科 | 先月のレベル | 今月のレベル | 判定 |
|---|---|---|---|
${Object.entries(decisions).map(([k, d]) => `| ${SUBJECTS[k].name} | ${start.levels[k]} | **${lv[k]}** | ${d.reason} |`).join('\n')}

- 1日の枚数: ステージ ${stage}（平日 ${plan.weekday.length}枚 / ${lightDays.map((x) => WD[x]).join('・')}曜 ${plan.weekend.length}枚、すべて裏表）
- 今月のプリント: ${sheetCount}枚（${sheetCount * 2}ページ）
- 先月の学習日数: ${hs.daysDone}日
- 復習に入れた問題: けいさん ${review.math.join(' ') || 'なし'} ／ かんじ ${review.kokugo.join(' ') || 'なし'} ／ えいご ${review.english.join(' ') || 'なし'}
- 漢字: ${kokugoCfg.kanjiStart + 1}字目から1日${newPerDay}字ずつ → 来月は ${endState.kanjiNext + 1}字目から
- サイトワーズ: 来月は ${endState.sightNext}語目まで

## ステージ（枚数）を上げる目安
平日のプリントを **毎日30分以内・2週間以上つづけて** できていたら、config.json の override で volumeStage を1つ上げてください。
`;
fs.writeFileSync(path.join(outDir, 'report.md'), report);
console.log(report);

// ---------- PDF ----------
// playwright がグローバルにしか無い環境でも動くように探す
function require_resolve() {
  const { execSync } = process.getBuiltinModule('node:child_process');
  return execSync('node -e "process.stdout.write(require.resolve(\'playwright\'))"', { cwd: '/' }).toString();
}
if (args.pdf) {
  const { createRequire } = await import('node:module');
  let pw; try { pw = await import('playwright'); } catch { pw = createRequire(import.meta.url)(require_resolve()); }
  const { chromium } = pw.default || pw;
  const browser = await chromium.launch();
  const pg = await browser.newPage();
  const files = ['answers', ...weeks.filter(Boolean).map((_, i) => `week${i + 1}`)];
  for (const f of files) {
    await pg.goto('file://' + path.join(outDir, `${f}.html`), { waitUntil: 'networkidle' });
    await pg.evaluate(() => document.fonts.ready);
    await pg.pdf({ path: path.join(outDir, `${f}.pdf`), format: 'A4', printBackground: true, preferCSSPageSize: true });
    console.log('PDF:', f);
  }
  await browser.close();
}
