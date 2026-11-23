// 記録（progress/log.csv）を読んで、来月のレベルと復習問題を決める
import fs from 'node:fs';

// 列: date,subject,level,score,total,minutes,missed,note
export function readLog(file) {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  const [head, ...rows] = lines; const cols = head.split(',').map((s) => s.trim());
  return rows.map((l) => {
    const cells = []; let cur = '', q = false;
    for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; }
    cells.push(cur);
    const o = {}; cols.forEach((c, i) => { o[c] = (cells[i] || '').trim(); });
    o.score = +o.score; o.total = +o.total; o.minutes = +o.minutes || null;
    return o;
  }).filter((o) => o.date && o.subject && o.total > 0);
}

// 合格ライン（くもん式：正確さ ＋ はやさ）
export const RULES = { minSessions: 6, advanceAcc: 0.9, advanceMinutes: { math: 15, kokugo: 20, english: 15 }, stayAcc: 0.7 };

// かんたん記録：月に1回、教科ごとに「かんたん／ちょうど／むずかしい」と にがてな問題だけ
// progress/monthly.csv の列: month,subject,feel,weak
export function readMonthly(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#') && !l.startsWith('month'))
    .map((l) => { const [month, subject, feel, ...weak] = l.split(','); return { month: month.trim(), subject: (subject || '').trim(), feel: (feel || '').trim(), weak: weak.join(' ').trim() }; });
}

export function decide(log, subject, current, nextFn, feel = null) {
  const rows = log.filter((r) => r.subject === subject && r.level === current).slice(-10);
  const acc = rows.length ? rows.reduce((a, r) => a + r.score, 0) / rows.reduce((a, r) => a + r.total, 0) : null;
  const mins = rows.map((r) => r.minutes).filter(Boolean).sort((a, b) => a - b);
  const med = mins.length ? mins[Math.floor(mins.length / 2)] : null;
  let action = 'stay', reason = '';
  if (!rows.length) {
    if (feel === 'むずかしい') { action = 'consolidate'; reason = '「むずかしい」→ おなじ レベルで ふくしゅう多め'; }
    else if (feel) { action = 'advance'; reason = `「${feel}」→ つぎの レベルへ`; }
    else { action = 'advance'; reason = 'きろく なし → よていどおり つぎの レベルへ（むずかしそうなら おしえてください）'; }
  }
  else if (rows.length >= RULES.minSessions && acc >= RULES.advanceAcc && (med === null || med <= RULES.advanceMinutes[subject])) { action = 'advance'; reason = `せいかい ${(acc * 100).toFixed(0)}%・${med ?? '?'}ふん → つぎの レベルへ`; }
  else if (acc < RULES.stayAcc) { action = 'consolidate'; reason = `せいかい ${(acc * 100).toFixed(0)}% → おなじ レベルで ふくしゅう多め（まえの レベルの ちからだめしも）`; }
  else reason = `せいかい ${(acc * 100).toFixed(0)}%（${rows.length}かい） → もう すこし おなじ レベル`;
  const level = action === 'advance' ? nextFn(current).code : current;
  return { level, action, reason, acc, sessions: rows.length, medianMinutes: med };
}

// まちがえた問題の集計（多いものから）
export function weakItems(log, subject, limit = 30) {
  const cnt = new Map();
  log.filter((r) => r.subject === subject && r.missed).forEach((r) => r.missed.split(/[\s、;／/|]+/).filter(Boolean).forEach((m) => cnt.set(m, (cnt.get(m) || 0) + 1)));
  return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
}

export function habitStats(log, monthPrefix) {
  const days = new Set(log.filter((r) => r.date.startsWith(monthPrefix)).map((r) => r.date));
  return { daysDone: days.size };
}
