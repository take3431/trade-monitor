/* 市場の終了時の読み上げ：あらかじめ用意した声の部品（voice/*.mp3、tools/gen-voice.py で作る）をつなぎ、
   チャイムと一緒に1つの音声（WAV）にして、audio 要素で再生する。

   端末の音声合成（speechSynthesis）を使わない理由：
   ・日本語の声が入っていない端末（Amazon の Fire タブレットなど）では、声が出ない
   ・iPhone・iPad のマナーモード（消音スイッチ）では、音声合成やアプリ内で作る音（Web Audio）は消える。
     audio 要素の再生（動画や音楽と同じ扱い）はマナーモードでも鳴る
   声：VOICEVOX:No.7（アナウンス）。通信：部品はこのサイトのファイル（1回の読み上げで10個ほど、各5〜10KB）。株価の通信は増えない。一度読んだ部品は覚えておく */

// 部品の版。部品を作り直したときだけ上げる（アプリの更新のたびに部品を読み直さず、ブラウザの保存分を使う）
const CLIP_VER = '4';
const SR = 24000;            // 部品・再生の標本化周波数（tools/gen-voice.py の SR と同じ）
const GAP = { s: 0.06, m: 0.2, l: 0.45 }; // 句の間・読点・句点の間（秒）。部品どうしは、間を指定しなければ0.02秒でつなぐ

/* ---------------- 読む部品の並びを作る ----------------
   数字は「ひと息で読むまとまり」ごとの部品（tools/gen-voice.py）：
   51,234円 → k5_1「ごまんいっせん」＋ y234「にひゃくさんじゅうよえん」、0.62% → q0_62「れいてんろくにーパーセント」 */
// 0〜199,999円 → 部品（それより大きいときは null）
function yenTokens(n) {
  n = Math.round(Math.abs(n));
  const x = Math.floor(n / 10000), y = Math.floor((n % 10000) / 1000), z = n % 1000;
  if (x >= 20) return null;
  if (!x && !y) return [`y${z}`];
  if (!z) return [`ky${x}_${y}`];
  return [`k${x}_${y}`, `y${z}`];
}
// パーセント → 部品（10未満は小数2桁、10以上は小数1桁まで。末尾の0は読まない。30以上は null）
function pctToken(v) {
  v = Math.abs(v);
  let s = v.toFixed(2);
  if (Number(s) >= 10) { s = v.toFixed(1); if (Number(s) >= 30) return null; }
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return `q${s.replace('.', '_')}`;
}

/* which：'am'（前場の終了）／'pm'（大引け）／'now'（試聴・取引中）／'last'（試聴・取引時間外）
   n225：{ price, chg, pct } ／ topix：{ pct }。読めない値（大きすぎる など）があれば null
   例：「本日の取引が終わりました。本日の日経平均終値は、ごまんいっせんにひゃくさんじゅうよえん。
        前日比プラス、さんびゃくじゅうえん、れいてんろくにーパーセント上がりました。トピックスは、れいてんぜろさんパーセント下がりました。」 */
export function voicePlan(which, { n225 = null, topix = null } = {}) {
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
  if (topix && topix.pct != null) {
    if (Math.abs(topix.pct) < 0.005) out.push('p_topix', GAP.s, same, GAP.l);
    else {
      const p = pctToken(topix.pct);
      if (!p) return null;
      out.push('p_topix', GAP.s, p, up(topix.pct), GAP.l);
    }
    body = true;
  }
  return body ? out : [];
}

/* ---------------- 部品の読み込み ---------------- */
const cache = new Map(); // 部品名 -> Float32Array（前後の無音を削ったもの）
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
// MP3 の前後に付く無音だけを削る（部品は作るときに削ってあるので、弱い子音を削らないよう控えめに）
function trim(x) {
  let max = 0;
  for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i]));
  const th = Math.max(max * 0.004, 0.0005);
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < th) a++;
  while (b > a && Math.abs(x[b]) < th) b--;
  const pad = Math.round(SR * 0.012);
  return x.slice(Math.max(0, a - pad), Math.min(x.length, b + pad));
}
async function clip(name) {
  if (cache.has(name)) return cache.get(name);
  const r = await fetch(`voice/${name}.mp3?v=${CLIP_VER}`);
  if (!r.ok) throw new Error(`voice ${name} ${r.status}`);
  const ab = await decode(await r.arrayBuffer());
  const x = trim(ab.getChannelData(0));
  if (cache.size > 120) cache.delete(cache.keys().next().value);
  cache.set(name, x);
  return x;
}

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
  if (!plan || !plan.length) return { ok: false, error: 'unavailable' };
  let parts;
  try {
    const names = [...new Set(plan.filter((t) => typeof t === 'string'))];
    const loaded = await Promise.all(names.map(clip));
    parts = new Map(names.map((n, i) => [n, loaded[i]]));
  } catch { return { ok: false, error: 'unavailable' }; }
  // つなぐ：チャイム → 少し間 → 部品（部品の間は短く、読点・句点では長く）
  const seq = [];
  let prevClip = false;
  for (const t of plan) {
    if (typeof t === 'number') { seq.push(new Float32Array(Math.round(SR * t))); prevClip = false; continue; }
    if (prevClip) seq.push(new Float32Array(Math.round(SR * 0.02)));
    seq.push(parts.get(t));
    prevClip = true;
  }
  seq.push(new Float32Array(Math.round(SR * 0.2)));
  // 声の大きさ：いちばん大きいところを 0.9 に。チャイムは声より控えめ（0.5）にする
  let vmax = 0;
  for (const x of seq) for (let i = 0; i < x.length; i++) vmax = Math.max(vmax, Math.abs(x[i]));
  const vk = vmax > 0 ? 0.9 / vmax : 1;
  const head = chime ? [chimePcm().map((v) => v * 0.5), new Float32Array(Math.round(SR * 0.3))] : [];
  const all = [...head, ...seq.map((x) => x.map((v) => v * vk))];
  const total = all.reduce((s, x) => s + x.length, 0);
  const pcm = new Float32Array(total);
  let o = 0;
  for (const x of all) { pcm.set(x, o); o += x.length; }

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
