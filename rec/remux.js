// MediaRecorder が出す「細切れ MP4（fragmented MP4）」を、普通の MP4 に組み直す。
// 中身（映像・音声のデータ）はコピーせず、先頭に目次（moov）を作って付け替えるだけなので、
// 1時間の動画でも数秒で終わり、メモリもほとんど使わない。
// これで長さが正しく出て、共有先でもすぐにシーク（早送り・巻き戻し）できるようになる。
//
// 戻り値: { header: Uint8Array, ranges: [[start, end], ...], duration: ms }
//   新しい動画 = header + 元の動画の ranges 部分をつなげたもの
// 細切れ MP4 でなければ null を返す。

async function read(blob, start, len) {
  const end = Math.min(blob.size, start + len);
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

function boxHeader(dv, off) {
  if (off + 8 > dv.byteLength) return null;
  let size = dv.getUint32(off);
  const type = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5), dv.getUint8(off + 6), dv.getUint8(off + 7));
  let hdr = 8;
  if (size === 1) {
    if (off + 16 > dv.byteLength) return null;
    size = Number(dv.getBigUint64(off + 8));
    hdr = 16;
  }
  return { size, type, hdr };
}

// dv の [start, end) にある子ボックスを並べる
function children(dv, start, end) {
  const out = [];
  let off = start;
  while (off + 8 <= end) {
    const h = boxHeader(dv, off);
    if (!h) break;
    const size = h.size === 0 ? end - off : h.size;
    if (size < 8 || off + size > end) break;
    out.push({ type: h.type, start: off, body: off + h.hdr, end: off + size });
    off += size;
  }
  return out;
}
const find = (list, type) => list.find((b) => b.type === type);
const bytes = (dv, b) => new Uint8Array(dv.buffer, dv.byteOffset + b.start, b.end - b.start);

/* ---------- 書き出し用 ---------- */
function u32(n) {
  const a = new Uint8Array(4);
  new DataView(a.buffer).setUint32(0, n >>> 0);
  return a;
}
function u64(n) {
  const a = new Uint8Array(8);
  new DataView(a.buffer).setBigUint64(0, BigInt(Math.max(0, Math.round(n))));
  return a;
}
// 数の並びをまとめて書き出す（長い録画では数十万個になるので、引数に展開しない）
function u32s(list) {
  const a = new Uint8Array(list.length * 4);
  const dv = new DataView(a.buffer);
  for (let i = 0; i < list.length; i++) dv.setUint32(i * 4, list[i] >>> 0);
  return a;
}
function u64s(list) {
  const a = new Uint8Array(list.length * 8);
  const dv = new DataView(a.buffer);
  for (let i = 0; i < list.length; i++) dv.setBigUint64(i * 8, BigInt(Math.max(0, Math.round(list[i]))));
  return a;
}
function concat(parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function box(type, ...parts) {
  const body = concat(parts);
  const head = new Uint8Array(8);
  const dv = new DataView(head.buffer);
  dv.setUint32(0, body.length + 8);
  for (let i = 0; i < 4; i++) head[4 + i] = type.charCodeAt(i);
  return concat([head, body]);
}
const full = (type, version, flags, ...parts) => box(type, u32((version << 24) | flags), ...parts);

// 既存のボックスをコピーし、duration 欄だけ書き換える（mvhd / tkhd / mdhd）
function patchDuration(src, kind, duration) {
  const out = src.slice();
  const dv = new DataView(out.buffer);
  const v = out[8];
  const at = { mvhd: v ? 32 : 24, tkhd: v ? 36 : 28, mdhd: v ? 32 : 24 }[kind];
  if (v) dv.setBigUint64(at, BigInt(Math.round(duration)));
  else dv.setUint32(at, Math.min(0xffffffff, Math.round(duration)));
  return out;
}

export async function flattenMp4(blob) {
  /* 1. 一番外側のボックスをたどる（mdat の中身は読まない） */
  let ftyp, moov;
  const moofs = []; // { offset, dv }
  const mdats = []; // { start, end }  中身（ペイロード）の範囲
  let off = 0;
  while (off < blob.size) {
    const dv = await read(blob, off, 16);
    const h = boxHeader(dv, 0);
    if (!h) break;
    let size = h.size === 0 ? blob.size - off : h.size;
    if (size < 8) break;
    const truncated = off + size > blob.size; // 録画が途中で止まったとき
    if (h.type === 'mdat') {
      mdats.push({ start: off + h.hdr, end: Math.min(blob.size, off + size) });
    } else if (!truncated) {
      if (h.type === 'ftyp') ftyp = await read(blob, off, size);
      else if (h.type === 'moov') moov = await read(blob, off, size);
      else if (h.type === 'moof') moofs.push({ offset: off, dv: await read(blob, off, size) });
    }
    if (truncated) break;
    off += size;
  }
  if (!ftyp || !moov || !moofs.length) return null;

  /* 2. moov からトラックの情報を拾う */
  const top = children(moov, 0, moov.byteLength)[0];
  const moovKids = children(moov, top.body, top.end);
  const mvhd = find(moovKids, 'mvhd');
  const mvTimescale = moov.getUint8(mvhd.body) ? moov.getUint32(mvhd.body + 20) : moov.getUint32(mvhd.body + 12);
  const trex = {};
  const mvex = find(moovKids, 'mvex');
  if (mvex)
    for (const t of children(moov, mvex.body, mvex.end).filter((b) => b.type === 'trex')) {
      const p = t.body + 4;
      trex[moov.getUint32(p)] = { dur: moov.getUint32(p + 8), size: moov.getUint32(p + 12), flags: moov.getUint32(p + 16) };
    }
  const tracks = new Map();
  for (const trak of moovKids.filter((b) => b.type === 'trak')) {
    const tk = children(moov, trak.body, trak.end);
    const tkhd = find(tk, 'tkhd');
    const v = moov.getUint8(tkhd.body);
    const id = moov.getUint32(tkhd.body + (v ? 20 : 12));
    const mdia = find(tk, 'mdia');
    const md = children(moov, mdia.body, mdia.end);
    const mdhd = find(md, 'mdhd');
    const mv = moov.getUint8(mdhd.body);
    const timescale = moov.getUint32(mdhd.body + (mv ? 20 : 12));
    const hdlr = find(md, 'hdlr');
    const handler = String.fromCharCode(...bytes(moov, hdlr).slice(16, 20));
    const minf = find(md, 'minf');
    const mi = children(moov, minf.body, minf.end);
    const stbl = find(mi, 'stbl');
    const stsd = find(children(moov, stbl.body, stbl.end), 'stsd');
    tracks.set(id, {
      id,
      timescale,
      handler,
      tkhd: bytes(moov, tkhd),
      mdhd: bytes(moov, mdhd),
      hdlr: bytes(moov, hdlr),
      // vmhd/smhd と dinf。dinf は MediaRecorder の形（url ボックスに余分な 1 バイト）ではなく、決まりどおりの形にする
      minfHead: mi.filter((b) => b.type !== 'stbl').map((b) => (b.type === 'dinf' ? DINF : bytes(moov, b))),
      stsd: bytes(moov, stsd),
      sizes: [],
      durs: [],
      ctos: [],
      syncs: [],
      chunks: [], // { pos(入力側の位置), count }
      positions: [],
    });
  }

  /* 3. 各 moof の trun から、サンプル（1フレームなど）の位置・大きさ・長さを集める */
  for (const { offset: moofOff, dv } of moofs) {
    const moofBox = children(dv, 0, dv.byteLength)[0];
    for (const traf of children(dv, moofBox.body, moofBox.end).filter((b) => b.type === 'traf')) {
      const tf = children(dv, traf.body, traf.end);
      const tfhd = find(tf, 'tfhd');
      const tflags = dv.getUint32(tfhd.body) & 0xffffff;
      let p = tfhd.body + 4;
      const trackId = dv.getUint32(p);
      p += 4;
      const tr = tracks.get(trackId);
      if (!tr) continue;
      const def = { ...(trex[trackId] || { dur: 0, size: 0, flags: 0 }) };
      let base = moofOff;
      if (tflags & 0x1) { base = Number(dv.getBigUint64(p)); p += 8; }
      if (tflags & 0x2) p += 4;
      if (tflags & 0x8) { def.dur = dv.getUint32(p); p += 4; }
      if (tflags & 0x10) { def.size = dv.getUint32(p); p += 4; }
      if (tflags & 0x20) { def.flags = dv.getUint32(p); p += 4; }
      let next = base;
      for (const trun of tf.filter((b) => b.type === 'trun')) {
        const rflags = dv.getUint32(trun.body) & 0xffffff;
        const version = dv.getUint8(trun.body);
        let q = trun.body + 4;
        const count = dv.getUint32(q);
        q += 4;
        let pos = next;
        if (rflags & 0x1) { pos = base + dv.getInt32(q); q += 4; }
        let firstFlags = null;
        if (rflags & 0x4) { firstFlags = dv.getUint32(q); q += 4; }
        const chunk = { pos, count: 0 };
        for (let i = 0; i < count; i++) {
          const dur = rflags & 0x100 ? dv.getUint32((q += 4) - 4) : def.dur;
          const size = rflags & 0x200 ? dv.getUint32((q += 4) - 4) : def.size;
          let flags = rflags & 0x400 ? dv.getUint32((q += 4) - 4) : def.flags;
          if (i === 0 && firstFlags !== null) flags = firstFlags;
          const cto = rflags & 0x800 ? (version ? dv.getInt32((q += 4) - 4) : dv.getUint32((q += 4) - 4)) : 0;
          tr.sizes.push(size);
          tr.durs.push(dur);
          tr.ctos.push(cto);
          tr.syncs.push(!(flags & 0x10000));
          tr.positions.push(pos);
          chunk.count++;
          pos += size;
        }
        next = pos;
        if (chunk.count) tr.chunks.push(chunk);
      }
    }
  }

  /* 4. 途中で切れた録画のために、mdat の外にはみ出すサンプルを落とす */
  const inMdat = (pos, size) => mdats.some((m) => pos >= m.start && pos + size <= m.end);
  for (const tr of tracks.values()) {
    let keep = tr.sizes.length;
    while (keep > 0 && !inMdat(tr.positions[keep - 1], tr.sizes[keep - 1])) keep--;
    if (keep < tr.sizes.length) {
      for (const k of ['sizes', 'durs', 'ctos', 'syncs', 'positions']) tr[k].length = keep;
      let n = 0;
      tr.chunks = tr.chunks.filter((c) => {
        if (n >= keep) return false;
        c.count = Math.min(c.count, keep - n);
        n += c.count;
        return true;
      });
    }
  }
  const list = [...tracks.values()].filter((t) => t.sizes.length);
  if (!list.length) return null;

  /* 5. 入力の位置 → 出力の位置の対応（mdat の中身を順番にそのままつなぐ） */
  let acc = 0;
  const map = mdats.map((m) => {
    const r = { ...m, out: acc };
    acc += m.end - m.start;
    return r;
  });
  const payload = acc;
  const toOut = (pos) => {
    let lo = 0, hi = map.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (map[mid].start <= pos) lo = mid;
      else hi = mid - 1;
    }
    return map[lo].out + (pos - map[lo].start);
  };

  /* 6. 新しい moov を作る
   * iPhone（Safari / AVFoundation）は MP4 の決まりに厳しいので、MediaRecorder の細切れ MP4 から
   * 引き継いだ次の点を直す:
   *  - mvhd の next_track_ID が 0 → 使っている番号より大きい数にする
   *  - トラックの変換行列が全部 0 → 単位行列にする
   *  - 音声（mp4a）の esds に必須の SLConfigDescriptor がない → 作り直す
   *  - ftyp の宣言、mdat の大きさ・チャンク位置の書き方を、一般的な形（32bit）にそろえる
   * FLAT_VERSION 3 で追加（2026-12-02、v2 でも iPhone で再生できない録画があった）:
   *  - tkhd（version 1）の duration を書く位置がずれていて、トラックの長さが 0 になっていた → 正しい位置に書く
   *  - edts/elst（編集リスト）を付ける、音声トラックの alternate_group を 1 にする
   *  - 映像（avc1）のサンプル記述の予約欄を 0 にし、avcC を先頭に並べる。dinf を決まりどおりの形にする
   */
  const maxTrackId = Math.max(...list.map((t) => t.id));
  const totalGuess = ftyp.byteLength + moov.byteLength * 2 + payload + 64;
  const small = totalGuess < 0xffffffff; // 4GB 未満なら 32bit の書き方にする
  const buildMoov = (dataStart) => {
    const traks = [];
    let movieDur = 0;
    for (const tr of list) {
      const mediaDur = tr.durs.reduce((a, b) => a + b, 0);
      const mvDur = (mediaDur * mvTimescale) / tr.timescale;
      movieDur = Math.max(movieDur, mvDur);
      // stts: 同じ長さが続く部分をまとめる
      const stts = [];
      for (const d of tr.durs) {
        const last = stts[stts.length - 1];
        if (last && last[1] === d) last[0]++;
        else stts.push([1, d]);
      }
      const sttsBox = full('stts', 0, 0, u32(stts.length), u32s(stts.flat()));
      let cttsBox = new Uint8Array(0);
      if (tr.ctos.some((c) => c !== 0)) {
        const runs = [];
        for (const c of tr.ctos) {
          const last = runs[runs.length - 1];
          if (last && last[1] === c) last[0]++;
          else runs.push([1, c]);
        }
        cttsBox = full('ctts', tr.ctos.some((c) => c < 0) ? 1 : 0, 0, u32(runs.length), u32s(runs.flat()));
      }
      let stssBox = new Uint8Array(0);
      if (tr.handler === 'vide' && tr.syncs.some((s) => !s)) {
        const idx = [];
        tr.syncs.forEach((s, i) => s && idx.push(i + 1));
        stssBox = full('stss', 0, 0, u32(idx.length), u32s(idx));
      }
      const stsc = [];
      tr.chunks.forEach((c, i) => {
        const last = stsc[stsc.length - 1];
        if (!last || last[1] !== c.count) stsc.push([i + 1, c.count]);
      });
      const stscBox = full('stsc', 0, 0, u32(stsc.length), u32s(stsc.flatMap(([f, n]) => [f, n, 1])));
      const stszBox = full('stsz', 0, 0, u32(0), u32(tr.sizes.length), u32s(tr.sizes));
      const offsets = tr.chunks.map((c) => dataStart + toOut(c.pos));
      const coBox = small ? full('stco', 0, 0, u32(offsets.length), u32s(offsets)) : full('co64', 0, 0, u32(offsets.length), u64s(offsets));
      const stsd = tr.handler === 'soun' ? fixAudioStsd(tr.stsd, tr, mediaDur) : fixVideoStsd(tr.stsd);
      const stbl = box('stbl', stsd, sttsBox, cttsBox, stssBox, stscBox, stszBox, coBox);
      const minf = box('minf', ...tr.minfHead, stbl);
      const mdia = box('mdia', patchDuration(tr.mdhd, 'mdhd', mediaDur), tr.hdlr, minf);
      // edts: 「最初から最後までそのまま再生」という編集リスト（ffmpeg と同じ形）
      // （B フレームで表示時刻がずれている映像は、ずれの分だけ先から始める）
      const mediaTime = tr.handler === 'vide' && tr.ctos[0] > 0 ? tr.ctos[0] : 0;
      const edts = box('edts', full('elst', 0, 0, u32(1), u32(Math.min(0xffffffff, Math.round(mvDur))), u32(mediaTime), u32(0x00010000)));
      const tkhdOut = fixMatrix(patchDuration(tr.tkhd, 'tkhd', mvDur));
      if (tr.handler === 'soun') setAlternateGroup(tkhdOut, 1);
      traks.push({ mvDur, make: () => box('trak', tkhdOut, edts, mdia) });
    }
    const mvhdOut = patchDuration(bytes(moov, mvhd), 'mvhd', movieDur);
    new DataView(mvhdOut.buffer).setUint32(mvhdOut.length - 4, maxTrackId + 1); // next_track_ID
    return { moov: box('moov', mvhdOut, ...traks.map((t) => t.make())), movieDur };
  };
  // 一般的な ftyp（MediaRecorder の iso6 などは付けない）
  const ftypBytes = box('ftyp', new TextEncoder().encode('isom'), u32(0x200), new TextEncoder().encode('isomiso2avc1mp41'));
  const mdatHeadLen = small ? 8 : 16;
  const probe = buildMoov(0);
  const dataStart = ftypBytes.length + probe.moov.length + mdatHeadLen;
  const { moov: moovOut, movieDur } = buildMoov(dataStart);
  const mdatHead = small
    ? concat([u32(payload + 8), new TextEncoder().encode('mdat')])
    : concat([u32(1), new TextEncoder().encode('mdat'), u64(payload + 16)]);
  return {
    header: concat([ftypBytes, moovOut, mdatHead]),
    ranges: mdats.map((m) => [m.start, m.end]),
    duration: Math.round((movieDur / mvTimescale) * 1000),
    codecs: list.map((t) => String.fromCharCode(...t.stsd.slice(20, 24))), // 例: ['avc1', 'mp4a'] / ['avc1', 'Opus']
    version: FLAT_VERSION,
  };
}

// 組み直し方を変えたら上げる（古いやり方で組み直した録画を作り直すため）
export const FLAT_VERSION = 3;

// トラックの変換行列が全部 0 なら単位行列にする（tkhd の最後の 44 バイト = 行列 36 + 幅・高さ 8）
function fixMatrix(tkhd) {
  const at = tkhd.length - 44;
  if (tkhd.slice(at, at + 36).some((b) => b !== 0)) return tkhd;
  const out = tkhd.slice();
  const dv = new DataView(out.buffer);
  dv.setUint32(at, 0x00010000);
  dv.setUint32(at + 16, 0x00010000);
  dv.setUint32(at + 32, 0x40000000);
  return out;
}

// 決まりどおりの dinf（dref の中に、同じファイルを指す url ボックスが1つ）
const DINF = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));

// tkhd の alternate_group を書き換える（同じ役割のトラックの組。音声は 1 が一般的）
function setAlternateGroup(tkhd, group) {
  const at = tkhd[8] ? 54 : 42;
  new DataView(tkhd.buffer, tkhd.byteOffset).setUint16(at, group);
}

// 映像（avc1 など）のサンプル記述を整える: 予約欄（pre_defined）を 0 にし、avcC / hvcC を先頭に、中身が 0 の btrt は外す
function fixVideoStsd(stsd) {
  try {
    const dv = new DataView(stsd.buffer, stsd.byteOffset, stsd.byteLength);
    const entryStart = 16;
    const entrySize = dv.getUint32(entryStart);
    const type = String.fromCharCode(...stsd.slice(entryStart + 4, entryStart + 8));
    if (!['avc1', 'avc3', 'hvc1', 'hev1'].includes(type) || dv.getUint32(12) !== 1) return stsd;
    const head = stsd.slice(entryStart, entryStart + 86); // VisualSampleEntry の固定部分
    head[16] = 0;
    head[17] = 0;
    const kids = [];
    let o = entryStart + 86;
    while (o + 8 <= entryStart + entrySize) {
      const size = dv.getUint32(o);
      if (size < 8) break;
      kids.push({ t: String.fromCharCode(...stsd.slice(o + 4, o + 8)), b: stsd.slice(o, o + size) });
      o += size;
    }
    const order = (t) => (t === 'avcC' || t === 'hvcC' ? 0 : t === 'colr' ? 1 : t === 'pasp' ? 2 : 3);
    const keep = kids.filter((k) => !(k.t === 'btrt' && k.b.slice(8).every((x) => x === 0))).sort((a, b) => order(a.t) - order(b.t));
    const entry = concat([head, ...keep.map((k) => k.b)]);
    new DataView(entry.buffer).setUint32(0, entry.length);
    return full('stsd', 0, 0, u32(1), entry);
  } catch {
    return stsd;
  }
}

// MPEG-4 の記述子（タグ + 長さ + 中身）
function descriptor(tag, ...parts) {
  const body = concat(parts);
  const n = body.length;
  return concat([new Uint8Array([tag, 0x80 | ((n >> 21) & 0x7f), 0x80 | ((n >> 14) & 0x7f), 0x80 | ((n >> 7) & 0x7f), n & 0x7f]), body]);
}

// esds の中から DecoderSpecificInfo（AudioSpecificConfig）を取り出す
function findAsc(esds) {
  for (let i = 12; i + 2 < esds.length; i++) {
    if (esds[i] !== 0x05) continue;
    let j = i + 1, len = 0;
    for (let k = 0; k < 4; k++) {
      const b = esds[j++];
      len = (len << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    if (len > 0 && len < 64 && j + len <= esds.length) return esds.slice(j, j + len);
  }
  return null;
}

// 音声（mp4a）のサンプル記述を、決まりどおりの esds（SLConfigDescriptor つき）で作り直す
function fixAudioStsd(stsd, tr, mediaDur) {
  try {
    const dv = new DataView(stsd.buffer, stsd.byteOffset, stsd.byteLength);
    const entryStart = 16; // stsd: size4 type4 verflags4 count4
    const entrySize = dv.getUint32(entryStart);
    const type = String.fromCharCode(...stsd.slice(entryStart + 4, entryStart + 8));
    if (type !== 'mp4a') return stsd;
    const head = stsd.slice(entryStart, entryStart + 36); // AudioSampleEntry の固定部分
    const children = [];
    let o = entryStart + 36;
    let asc = null;
    while (o + 8 <= entryStart + entrySize) {
      const size = dv.getUint32(o);
      const t = String.fromCharCode(...stsd.slice(o + 4, o + 8));
      if (size < 8) break;
      const b = stsd.slice(o, o + size);
      if (t === 'esds') asc = findAsc(b);
      else children.push(b);
      o += size;
    }
    if (!asc) return stsd;
    const totalBytes = tr.sizes.reduce((a, b) => a + b, 0);
    const seconds = mediaDur / tr.timescale || 1;
    const avg = Math.round((totalBytes * 8) / seconds);
    const maxSize = tr.sizes.reduce((m, n) => (n > m ? n : m), 0);
    const dcd = descriptor(
      0x04,
      new Uint8Array([0x40, 0x15, (maxSize >> 16) & 0xff, (maxSize >> 8) & 0xff, maxSize & 0xff]),
      u32(avg),
      u32(avg),
      descriptor(0x05, asc),
    );
    const es = descriptor(0x03, new Uint8Array([(tr.id >> 8) & 0xff, tr.id & 0xff, 0x00]), dcd, descriptor(0x06, new Uint8Array([0x02])));
    const esds = full('esds', 0, 0, es);
    const bodyLen = head.length - 8 + esds.length + children.reduce((n, c) => n + c.length, 0);
    const entry = concat([u32(bodyLen + 8), head.slice(4), esds, ...children]);
    return full('stsd', 0, 0, u32(1), entry);
  } catch {
    return stsd;
  }
}

export function flatBlob(raw, flat) {
  return new Blob([flat.header, ...flat.ranges.map(([s, e]) => raw.slice(s, e))], { type: 'video/mp4' });
}
