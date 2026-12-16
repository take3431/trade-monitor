/* 市場の終了時の読み上げ：あらかじめ用意した声の部品（voice/*.mp3、tools/gen-voice.py で作る）をつなぎ、
   チャイムと一緒に1つの音声（WAV）にして、audio 要素で再生する。

   端末の音声合成（speechSynthesis）を使わない理由：
   ・日本語の声が入っていない端末（Amazon の Fire タブレットなど）では、声が出ない
   ・iPhone・iPad のマナーモード（消音スイッチ）では、音声合成やアプリ内で作る音（Web Audio）は消える。
     audio 要素の再生（動画や音楽と同じ扱い）はマナーモードでも鳴る
   通信：部品はこのサイトのファイル（1回の読み上げで十数個、各2〜3KB）。株価の通信は増えない。一度読んだ部品は覚えておく */

// 部品の版。部品を作り直したときだけ上げる（アプリの更新のたびに部品を読み直さず、ブラウザの保存分を使う）
const CLIP_VER = '1';
const SR = 24000;            // 部品の標本化周波数
const GAP = { s: 0.05, m: 0.18, l: 0.42 }; // 部品の間・読点・句点の間（秒）

/* ---------------- 読む部品の並びを作る ---------------- */
// 0以上の整数 → 部品（199万9999まで。それより大きいときは null）
function numTokens(n) {
  n = Math.round(Math.abs(n));
  if (n === 0) return ['p_zero'];
  const man = Math.floor(n / 10000), rest = n % 10000, h = Math.floor(rest / 100), t = rest % 100;
  if (man >= 200) return null;
  const out = [];
  if (man) out.push(`m${man}`);
  if (h) out.push(`h${h}`);
  if (t) out.push(`t${t}`);
  return out;
}
// パーセント（小数2桁まで、末尾の0は読まない）
function pctTokens(v) {
  const s = String(Number(Math.abs(v).toFixed(2)));
  const [i, d] = s.split('.');
  const n = Number(i);
  if (!d) return numTokens(n);
  if (n <= 30) return [`pi${n}`, `pd${d}`];
  const head = numTokens(n);
  return head && [...head, 'p_ten', `pd${d}`];
}

/* which：'am'（前場の終了）／'pm'（大引け）／'now'（試聴・取引中）／'last'（試聴・取引時間外）
   n225：{ price, chg, pct } ／ topix：{ pct }。読めない値（大きすぎる など）があれば null */
export function voicePlan(which, { n225 = null, topix = null } = {}) {
  const now = which === 'now';
  const up = (v) => (v > 0 ? (now ? 'p_up_now' : 'p_up_past') : (now ? 'p_down_now' : 'p_down_past'));
  const same = now ? 'p_same_now' : 'p_same_past';
  const out = [];
  if (which === 'am' || which === 'pm') out.push(`p_intro_${which}`, GAP.l);
  let body = false;
  if (n225 && n225.price != null) {
    const price = numTokens(n225.price);
    if (!price) return null;
    out.push(`p_head_${which}`, GAP.m, ...price, 'p_yen', GAP.l);
    const chg = n225.chg == null ? null : Math.sign(n225.chg) * Math.round(Math.abs(n225.chg));
    if (chg != null && n225.pct != null) {
      if (chg === 0 && Math.abs(n225.pct) < 0.005) out.push(same, GAP.l);
      else {
        const c = numTokens(chg), p = pctTokens(n225.pct);
        if (!c || !p) return null;
        out.push('p_zen', (n225.chg || n225.pct) >= 0 ? 'p_plus' : 'p_minus', ...c, 'p_yen', GAP.m, ...p, 'p_pct', up(n225.pct || chg), GAP.l);
      }
    }
    body = true;
  }
  if (topix && topix.pct != null) {
    if (Math.abs(topix.pct) < 0.005) out.push('p_topix', GAP.s, same, GAP.l);
    else {
      const p = pctTokens(topix.pct);
      if (!p) return null;
      out.push('p_topix', GAP.s, 'p_zen', topix.pct > 0 ? 'p_plus' : 'p_minus', ...p, 'p_pct_de', GAP.s, up(topix.pct), GAP.l);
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
function trim(x) {
  let max = 0;
  for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i]));
  const th = Math.max(max * 0.02, 0.002);
  let a = 0, b = x.length - 1;
  while (a < b && Math.abs(x[a]) < th) a++;
  while (b > a && Math.abs(x[b]) < th) b--;
  const pad = Math.round(SR * 0.01);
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

/* ---------------- チャイム（アプリ内の「ピン・ポーン」と同じ音）を波形で作る ---------------- */
function chimePcm() {
  const notes = [[659.3, 0], [523.3, 0.42]], partials = [[1, 0.6], [2, 0.05], [1.002, 0.12]];
  const decay = 1.3, attack = 0.02, len = Math.round(SR * (0.42 + decay + 0.05));
  const x = new Float32Array(len);
  for (const [f, dt] of notes) {
    const s0 = Math.round(dt * SR);
    for (let i = 0; i < Math.round(decay * SR) && s0 + i < len; i++) {
      const t = i / SR;
      // 指数で立ち上がり、指数で消える（Web Audio の exponentialRamp と同じ形）
      const env = t < attack ? 0.0001 * Math.pow(1 / 0.0001, t / attack) : Math.pow(0.0001, (t - attack) / (decay - attack));
      let v = 0;
      for (const [mul, vol] of partials) v += vol * Math.sin(2 * Math.PI * f * mul * t);
      x[s0 + i] += v * env * 0.32;
    }
  }
  return x;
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
  if (chime) seq.push(chimePcm(), new Float32Array(Math.round(SR * 0.25)));
  let prevClip = false;
  for (const t of plan) {
    if (typeof t === 'number') { seq.push(new Float32Array(Math.round(SR * t))); prevClip = false; continue; }
    if (prevClip) seq.push(new Float32Array(Math.round(SR * GAP.s * 0.4)));
    seq.push(parts.get(t));
    prevClip = true;
  }
  seq.push(new Float32Array(Math.round(SR * 0.2)));
  const total = seq.reduce((s, x) => s + x.length, 0);
  const pcm = new Float32Array(total);
  let o = 0;
  for (const x of seq) { pcm.set(x, o); o += x.length; }
  // 声の大きさをそろえる（いちばん大きいところを 0.9 に）
  let max = 0;
  for (let i = 0; i < pcm.length; i++) max = Math.max(max, Math.abs(pcm[i]));
  if (max > 0) { const k = 0.9 / max; for (let i = 0; i < pcm.length; i++) pcm[i] *= k; }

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
