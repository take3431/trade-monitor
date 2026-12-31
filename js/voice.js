/* 市場の終了時の読み上げ：あらかじめ用意した声の部品（voice/*.mp3、tools/gen-voice.py で作る）をつなぎ、
   チャイムと一緒に1つの音声（WAV）にして、audio 要素で再生する。

   端末の音声合成（speechSynthesis）を使わない理由：
   ・日本語の声が入っていない端末（Amazon の Fire タブレットなど）では、声が出ない
   ・iPhone・iPad のマナーモード（消音スイッチ）では、音声合成やアプリ内で作る音（Web Audio）は消える。
     audio 要素の再生（動画や音楽と同じ扱い）はマナーモードでも鳴る
   声：VOICEVOX:No.7（アナウンス）。通信：部品はこのサイトのファイル（1回の読み上げで10個ほど、各5〜10KB）。株価の通信は増えない。一度読んだ部品は覚えておく */

// 部品の版。部品を作り直したときだけ上げる（アプリの更新のたびに部品を読み直さず、ブラウザの保存分を使う）
const CLIP_VER = '6';
const SAY_VER = '2'; // お知らせの部品（日付 dt・曜日 dw・祝日や新年 g_）の版
const NY_VER = '1'; // 新年の声（g_hny・g_ny*）を作り直したら上げる
const verOf = (name) => (/^g_(hny|ny\d)/.test(name) ? `${CLIP_VER}.${SAY_VER}.${NY_VER}` : /^(dt|dw|g_)/.test(name) ? `${CLIP_VER}.${SAY_VER}` : CLIP_VER);
const SR = 24000;            // 部品・再生の標本化周波数（tools/gen-voice.py の SR と同じ）
const GAP = { s: 0.15, m: 0.25, l: 0.45 }; // 読点（「〜は、」のあと）・読点（金額と率の間）・句点の間（秒）
// 間を指定しない部品どうし（「ごまんいっせん」＋「じゅうよえん」、「〜パーセント」＋「上がりました」）は、続けて読んだ声から
// 切り出した部品なので、間を空けずに XF 秒だけ重ねてつなぐ（tools/gen-voice.py の XF と同じ。つなぎ目で声が途切れない）
const XF = 0.008;

/* ---------------- 読む部品の並びを作る ----------------
   数字は「ひと息で読むまとまり」ごとの部品（tools/gen-voice.py）：
   51,234円 → k5_1「ごまんいっせん」＋ yc234「にひゃくさんじゅうよえん」（続けて読む形）、0.62% → q0_62「れいてんろくにーパーセント」 */
// 0〜199,999円 → 部品（それより大きいときは null）
function yenTokens(n) {
  n = Math.round(Math.abs(n));
  const x = Math.floor(n / 10000), y = Math.floor((n % 10000) / 1000), z = n % 1000;
  if (x >= 20) return null;
  if (!x && !y) return [`y${z}`];
  if (!z) return [`ky${x}_${y}`];
  return [`k${x}_${y}`, `yc${z}`];
}
// パーセント → 部品（10未満は小数2桁、10以上は小数1桁、30以上は整数まで。末尾の0は読まない。100近く以上は null）
function pctToken(v) {
  v = Math.abs(v);
  let s = v.toFixed(2);
  if (Number(s) >= 10) s = v.toFixed(1);
  if (Number(s) >= 29.95) { const n = Math.round(v); return n <= 99 ? `q${n}` : null; }
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return `q${s.replace('.', '_')}`;
}

/* 指数の名前の部品（前日比率だけを読む指数。「トピックスは、」など） */
const IDX_HEAD = {
  1306: 'p_topix', 2516: 'p_g250',
  '^GSPC': 'p_us_sp', '^IXIC': 'p_us_nasdaq', '^NDX': 'p_us_ndx', '^SOX': 'p_us_sox', '^RUT': 'p_us_rut', '^VIX': 'p_us_vix',
};
// 前日比率だけの1文：「トピックスは、れいてんごパーセント上がりました。」。読めない値（100%近く以上）は読まない（[]）
function pctLine(head, q, now) {
  if (!head || !q || q.pct == null) return [];
  if (Math.abs(q.pct) < 0.005) return [head, GAP.s, now ? 'p_same_now' : 'p_same_past', GAP.l];
  const p = pctToken(q.pct);
  if (!p) return [];
  return [head, GAP.s, p, q.pct > 0 ? (now ? 'p_up_now' : 'p_up_past') : (now ? 'p_down_now' : 'p_down_past'), GAP.l];
}

/* which：'am'（前場の終了）／'pm'（大引け）／'now'（試聴・取引中）／'last'（試聴・取引時間外）
   n225：{ price, chg, pct } ／ idx：[{ code, q }]（TOPIX・グロース250 など。前日比率だけ読む）。日経平均の値が読めなければ null
   例：「本日の取引が終わりました。本日の日経平均終値は、ごまんいっせんにひゃくさんじゅうよえん。
        前日比プラス、さんびゃくじゅうえん、れいてんろくにーパーセント上がりました。トピックスは、れいてんぜろさんパーセント下がりました。」 */
export function voicePlan(which, { n225 = null, idx = [] } = {}) {
  const now = which === 'now';
  const up = (v) => (v > 0 ? (now ? 'p_up_now' : 'p_up_past') : (now ? 'p_down_now' : 'p_down_past'));
  const same = now ? 'p_same_now' : 'p_same_past';
  const out = [];
  if (which === 'am' || which === 'pm') out.push(`p_intro_${which}`, GAP.l);
  let body = false;
  if (n225 && n225.price != null) {
    const price = yenTokens(n225.price);
    if (!price) return null;
    out.push(`p_head_${which}`, GAP.s, ...price, GAP.l);
    if (n225.chg != null && n225.pct != null) {
      if (Math.round(Math.abs(n225.chg)) === 0 && Math.abs(n225.pct) < 0.005) out.push(same, GAP.l);
      else {
        const dir = n225.pct || n225.chg;
        const c = yenTokens(n225.chg), p = pctToken(n225.pct);
        if (!c || !p) return null;
        out.push(dir >= 0 ? 'p_zen_plus' : 'p_zen_minus', GAP.s, ...c, GAP.m, p, up(dir), GAP.l);
      }
    }
    body = true;
  }
  for (const { code, q } of idx) {
    const line = pctLine(IDX_HEAD[code], q, now);
    if (line.length) { out.push(...line); body = true; }
  }
  return body ? out : [];
}

/* ---------------- 米ドル ----------------
   100ドル以上は整数（143ドル、4万9千7百23ドル）、10〜100ドル未満は小数1桁（25.4ドル）、10ドル未満は小数2桁（0.22ドル）。
   部品：d{Z}「Zドル」（0〜999）、dc{Z}（X万Y千に続けて読む形）、kd{X}_{Y}「X万Y千ドル」、k{X}_{Y}「X万Y千」（続きあり。円と同じ部品）、dd{S}「Sドル」（小数） */
function dollarTokens(v, int = false) {
  v = Math.abs(v);
  if (int) v = Math.round(v);
  else if (v > 0 && v < 0.005) return null; // 1セント未満（一部の暗号資産）は読まない
  if (v < 99.95 && !int) {
    let s = v < 10 ? v.toFixed(2) : v.toFixed(1);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '0') return ['d0'];
    return [`dd${s.replace('.', '_')}`];
  }
  const n = Math.round(v);
  const x = Math.floor(n / 10000), y = Math.floor((n % 10000) / 1000), z = n % 1000;
  if (x >= 20) return null;
  if (!x && !y) return [`d${z}`];
  if (!z) return [`kd${x}_${y}`];
  return [`k${x}_${y}`, `dc${z}`];
}
// 値の動き（前日比・前日比率）：「前日比プラス、〇〇、〇〇パーセント上がりました」。money：金額の部品を作る関数
function movePlan(q, money, now) {
  const up = (v) => (v > 0 ? (now ? 'p_up_now' : 'p_up_past') : (now ? 'p_down_now' : 'p_down_past'));
  if (q.chg == null || q.pct == null) return [];
  if (Math.abs(q.pct) < 0.005) return [now ? 'p_same_now' : 'p_same_past'];
  const c = money(q.chg), p = pctToken(q.pct);
  if (!c || !p) return null;
  const dir = q.pct || q.chg;
  return [dir >= 0 ? 'p_zen_plus' : 'p_zen_minus', GAP.s, ...c, GAP.m, p, up(dir)];
}

/* 米国市場の指数（日本の取引日の朝に、前日の米国市場の結果を読む）
   dow：{ price, chg, pct }（NYダウ。ドルで読む）／ idx：[{ code, q }]（S&P500・ナスダック・SOX・VIX など。前日比率だけ読む。TOPIX と同じ）
   例：「前回のアメリカ市場は、ニューヨークダウは、よんまんきゅうせんななひゃくにじゅうさんドル。
        前日比プラス、ひゃくよんじゅうきゅうドル、れいてんさんパーセント上がりました。エスアンドピーゴヒャクは、…」 */
export function voicePlanUS({ dow = null, idx = [] } = {}) {
  const out = ['p_us_prev', GAP.s];
  let body = false;
  if (dow && dow.price != null) {
    const price = dollarTokens(dow.price, true);
    // ダウの前日比は整数のドルで読む（「ひゃくよんじゅうきゅうドル」）
    const mv = movePlan(dow, (v) => dollarTokens(v, true), false);
    if (!price || !mv) return null;
    out.push('p_us_dow', GAP.s, ...price, GAP.l, ...mv, ...(mv.length ? [GAP.l] : []));
    body = true;
  }
  for (const { code, q } of idx) {
    const line = pctLine(IDX_HEAD[code], q, false);
    if (line.length) { out.push(...line); body = true; }
  }
  return body ? out : [];
}

// 朝8:30の読み上げは、文の間の休みを少し短めにする（詰めすぎると機械的に聞こえる）
export const tighten = (plan) => plan.map((t) => (typeof t === 'number' ? t * 0.85 : t));
// 米国市場の前に読むもの（今日の日付・記念日のひとこと）とつなぐ。body が空なら、先に読むものだけ
export const morningPlan = (pre, body) => tighten([...pre.flatMap((x) => [...x, 0.4]), ...body]);

/* 個別株：銘柄名の部品のファイル名（tools/gen-voice.py の name_key と同じ決まり） */
export const nameClip = (code) => 'n_' + [...code].map((c) => (/[A-Za-z0-9-]/.test(c) ? c : `_${c.charCodeAt(0).toString(16).padStart(2, '0')}`)).join('');
/* 1銘柄の部品の並び。q：{ price, chg, pct } ／ now：取引中（「上がっています」と読む）
   unit：値の読み方。'yen'（円）・'usd'（ドル。100ドル未満は小数）・'usdInt'（ドル。整数）・
         'yenPct'（値は円・前日比は率だけ。為替）・'pct'（前日比率だけ。指数・先物など）
   例：「トヨタ自動車は、さんぜんよんひゃくえん。前日比マイナス、じゅうにえん、れいてんさんごパーセント下がりました。」
       「ソックス指数は、いってんにパーセント上がりました。」
   値が読めない（大きすぎる・小さすぎる）ときは前日比率だけ。それも読めなければ null */
export function voicePlanStock(code, q, { unit = 'yen', now = false } = {}) {
  if (!q || q.price == null) return null;
  const up = (v) => (v > 0 ? (now ? 'p_up_now' : 'p_up_past') : (now ? 'p_down_now' : 'p_down_past'));
  const pctOnly = (head) => {
    if (q.pct == null) return head.length ? [nameClip(code), GAP.s, ...head] : null;
    if (Math.abs(q.pct) < 0.005) return [nameClip(code), GAP.s, ...head, now ? 'p_same_now' : 'p_same_past', GAP.l];
    const p = pctToken(q.pct);
    return p ? [nameClip(code), GAP.s, ...head, p, up(q.pct), GAP.l] : null;
  };
  const money = unit === 'usd' ? dollarTokens : unit === 'usdInt' ? (v) => dollarTokens(v, true) : unit === 'pct' ? null : yenTokens;
  const price = money && money(q.price);
  if (unit === 'pct' || !price) return pctOnly([]);
  if (unit === 'yenPct') return pctOnly([...price, GAP.l]);
  const mv = movePlan(q, money, now);
  if (!mv) return pctOnly([...price, GAP.l]);
  return [nameClip(code), GAP.s, ...price, GAP.l, ...mv, GAP.l];
}
export const STOCK_INTRO = ['p_st_intro', GAP.l];

/* ---------------- 部品の読み込み ---------------- */
const cache = new Map(); // 部品名 -> { x: Float32Array, a, b }（a・b：声の始まり・終わりの位置）
let decoder = null;
function decodeCtx() {
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!decoder && C) decoder = new C(1, 1, SR);
  return decoder;
}
function decode(buf) {
  const ctx = decodeCtx();
  if (!ctx) return Promise.reject(new Error('no-audio'));
  return new Promise((res, rej) => {
    const p = ctx.decodeAudioData(buf, res, rej); // 古い Safari は結果を関数で受け取る形だけ
    if (p && p.then) p.then(res, rej);
  });
}
// MP3 の前後に付く無音を見つける（部品は作るときに削ってあるので、弱い子音を削らないよう控えめに）。
// 声の始まり・終わりの位置を返し、切り取りは使うときに（前後に間を置く所は少し余白を付け、重ねてつなぐ所は付けない）
function edges(x) {
  let max = 0;
  for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i]));
  const th = Math.max(max * 0.004, 0.0005);
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < th) a++;
  while (b > a && Math.abs(x[b]) < th) b--;
  return { x, a, b };
}
const PAD = Math.round(SR * 0.012);
const cut = (c, padA, padB) => c.x.subarray(Math.max(0, c.a - (padA ? PAD : 0)), Math.min(c.x.length, c.b + 1 + (padB ? PAD : 0)));
// 通信や端末の音の仕組みが応答しないまま止まることがあるので、待つ時間に上限を付ける（「読み上げ中」のまま画面が止まらないように）
const CLIP_WAIT_MS = 12e3;
const limit = (p, ms) => { let t; return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t)); };
async function clip(name) {
  if (cache.has(name)) return cache.get(name);
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const buf = await limit((async () => {
    const r = await fetch(`voice/${name}.mp3?v=${verOf(name)}`, ctrl ? { signal: ctrl.signal } : undefined);
    if (!r.ok) throw new Error(`voice ${name} ${r.status}`);
    return r.arrayBuffer();
  })(), CLIP_WAIT_MS).catch((e) => { ctrl?.abort(); throw e; });
  const ab = await limit(decode(buf), 8e3).catch((e) => { decoder = null; throw e; }); // 次は作り直す
  const c = edges(Float32Array.from(ab.getChannelData(0)));
  if (cache.size > 120) cache.delete(cache.keys().next().value);
  cache.set(name, c);
  return c;
}

// 時刻ちょうどに鳴らすもの（新年）の部品を、先に読んでおく
export const preloadVoice = (plan) => Promise.all(plan.filter((t) => typeof t === 'string').map(clip)).then(() => true, () => false);

/* ---------------- 読み上げの前の合図 ----------------
   チェレスタ（オルゴール）のような澄んだ音で、ド・ミ・ソ・ドと軽やかに上がる「ポロロン♪」。
   最後は4つの音が重なってやさしい和音になり、ふわっと響きながら消える（やまびこのような響きを少しだけ足す）。
   市場の開始・終了の音（下がる音・低い音）とは違う音にしている */
export function chimePcm() {
  const notes = [[523.25, 0, 0.85], [659.25, 0.13, 0.8], [783.99, 0.26, 0.75], [1046.5, 0.39, 0.62]];
  // [倍音, 大きさ, 消えるまでの秒数]：基音はゆっくり、高い倍音は早く消える（はじめだけきらっと）
  const partials = [[1, 1, 1.9], [1.0025, 0.22, 1.9], [2, 0.16, 0.45], [3, 0.04, 0.22]];
  const attack = 0.008, body = 0.39 + 1.9;
  const echoes = [[0.17, 0.22], [0.34, 0.1]];
  const len = Math.round(SR * (body + 0.34 + 0.1));
  const dry = new Float32Array(len);
  for (const [f, t0, amp] of notes) {
    const s0 = Math.round(t0 * SR);
    for (let i = 0; s0 + i < len && i < Math.round(1.9 * SR); i++) {
      const t = i / SR;
      const a = t < attack ? t / attack : 1;
      let v = 0;
      for (const [mul, vol, d] of partials) v += vol * Math.exp(-4.6 * t / d) * Math.sin(2 * Math.PI * f * mul * t);
      dry[s0 + i] += v * a * amp;
    }
  }
  const x = Float32Array.from(dry);
  for (const [dt, g] of echoes) {
    const o = Math.round(dt * SR);
    for (let i = o; i < len; i++) x[i] += dry[i - o] * g;
  }
  let max = 0;
  for (let i = 0; i < len; i++) max = Math.max(max, Math.abs(x[i]));
  const k = max > 0 ? 1 / max : 1;
  for (let i = 0; i < len; i++) x[i] *= k;
  return x; // 最大 1.0（声との音量のつり合いは playVoice で決める）
}

// 朝8:30用：いつもの合図の余韻に声を重ねて、間を空けずに読み始める
export const morningChime = () => ({ pcm: chimePcm(), lead: 1.25, gain: 0.5 });

/* 部品をつなぐ：チャイム → 少し間 → 部品。数字の間（GAP）は無音。間を指定しない部品どうしは XF 秒重ねてつなぐ
   chime：true＝いつもの合図 ／ { pcm, lead, gain, tail }＝合図の余韻に声を重ねる（lead 秒から声。tail は声のあとに重ねる音） */
function joinPlan(plan, parts, chime) {
  const xf = Math.round(SR * XF);
  const seq = []; // [音, 前と重ねる長さ]
  for (let i = 0; i < plan.length; i++) {
    const t = plan[i];
    if (typeof t === 'number') { seq.push([new Float32Array(Math.round(SR * t)), 0]); continue; }
    const joinPrev = i > 0 && typeof plan[i - 1] === 'string';
    const joinNext = i + 1 < plan.length && typeof plan[i + 1] === 'string';
    const x = cut(parts.get(t), !joinPrev, !joinNext);
    seq.push([x, joinPrev ? Math.min(xf, x.length, seq[seq.length - 1][0].length) : 0]);
  }
  seq.push([new Float32Array(Math.round(SR * 0.2)), 0]);
  // 声の大きさ：いちばん大きいところを 0.9 に。チャイムは声より控えめ（0.5）にする
  let vmax = 0;
  for (const [x] of seq) for (let i = 0; i < x.length; i++) vmax = Math.max(vmax, Math.abs(x[i]));
  const vk = vmax > 0 ? 0.9 / vmax : 1;
  const own = chime && chime !== true ? chime : null;
  const head = own ? own.pcm : chime ? chimePcm() : null;
  const gain = own ? own.gain : 0.5;
  let o = own ? Math.round(SR * own.lead) : head ? head.length + Math.round(SR * 0.3) : 0; // 声の始まり
  const end = o + seq.reduce((s, [x, ov]) => s + x.length - ov, 0);
  const tailAt = end - Math.round(SR * 0.25);
  const pcm = new Float32Array(Math.max(end, head ? head.length : 0, own?.tail ? tailAt + own.tail.length : 0));
  if (head) for (let i = 0; i < head.length; i++) pcm[i] = head[i] * gain * (own && plan.length && i > o ? Math.max(0.45, 1 - 0.55 * (i - o) / (SR * 0.25)) : 1); // 声が始まったら、余韻を下げて聞き取りやすく
  if (own?.tail) for (let i = 0; i < own.tail.length; i++) pcm[tailAt + i] += own.tail[i] * gain * 0.8;
  for (const [x, ov] of seq) {
    o -= ov;
    for (let i = 0; i < x.length; i++) pcm[o + i] += x[i] * vk;
    o += x.length;
  }
  return pcm;
}

/* ---------------- WAV にして audio 要素で再生 ---------------- */
function wav(x) {
  const n = x.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

let player = null;
function getPlayer() {
  if (!player) { player = new Audio(); player.preload = 'auto'; }
  return player;
}
// iPhone などは、画面に触れたときに一度再生しておいた audio 要素でないと、あとから自動で鳴らせない
let unlocked = false;
export function unlockVoice() {
  if (unlocked) return;
  unlocked = true;
  try {
    const a = getPlayer();
    a.src = URL.createObjectURL(wav(new Float32Array(Math.round(SR * 0.05)))); // 無音を少しだけ
    const p = a.play();
    if (p && p.catch) p.catch(() => { unlocked = false; });
  } catch { unlocked = false; }
}

let playing = null; // { stop }
export const isVoicePlaying = () => !!playing;
export function stopVoice() { playing?.stop(); }

/* 読み上げる。{ ok, error } を返す。
   error：'unavailable'（部品を読めない・この端末で再生の仕組みが使えない）／'not-allowed'（ブラウザが再生を止めた）／'stopped'（止めた） */
export async function playVoice(plan, { chime = true } = {}) {
  stopVoice();
  const own = chime && chime !== true;
  if (!plan || (!plan.length && !own)) return { ok: false, error: 'unavailable' }; // 自前の合図だけを鳴らすことはできる
  // 部品を読み込んでいる間に止めたとき（・次の読み上げが始まったとき）は、鳴らさない
  let stopped = false;
  const wait = { stop: () => { stopped = true; if (playing === wait) playing = null; } };
  playing = wait;
  let parts;
  try {
    const names = [...new Set(plan.filter((t) => typeof t === 'string'))];
    const loaded = await Promise.all(names.map(clip));
    parts = new Map(names.map((n, i) => [n, loaded[i]]));
  } catch { if (playing === wait) playing = null; return { ok: false, error: stopped ? 'stopped' : 'unavailable' }; }
  if (stopped) return { ok: false, error: 'stopped' };
  const pcm = joinPlan(plan, parts, chime);
  const total = pcm.length;

  const a = getPlayer();
  const url = URL.createObjectURL(wav(pcm));
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      a.onended = a.onerror = null;
      try { a.pause(); } catch { /* ignore */ }
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (playing === me) playing = null;
      resolve(r);
    };
    const me = { stop: () => finish({ ok: false, error: 'stopped' }) };
    playing = me;
    const guard = setTimeout(() => finish({ ok: true, error: null }), (total / SR) * 1000 + 8000);
    a.onended = () => finish({ ok: true, error: null });
    a.onerror = () => finish({ ok: false, error: 'unavailable' });
    a.src = url;
    a.volume = 1;
    a.muted = false;
    try {
      const p = a.play();
      if (p && p.catch) p.catch((e) => finish({ ok: false, error: e?.name === 'NotAllowedError' ? 'not-allowed' : 'unavailable' }));
    } catch { finish({ ok: false, error: 'unavailable' }); }
  });
}
