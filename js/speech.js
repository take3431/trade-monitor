/* 市場の終了時の読み上げ（ブラウザの音声合成 SpeechSynthesis を使う。端末の中だけで処理し、通信はしない）
   ・端末の中だけで読む日本語の声（localService）だけを使う。ネット経由で読む声（Microsoft の Online・Google など）は使わない
     （通信先を株価の Yahoo だけにするため）。その中で自然に聞こえるもの（Apple の Kyoko / O-Ren など）を優先して選ぶ
   ・文を短く区切って1文ずつ読み、文と文の間に少し間を空ける（一気に読むより、聞き取りやすく自然になる）
   ・数字は読みやすい形にしてから渡す（例：60,123.45 → 「60,123円」、1.20% → 「1.2パーセント」） */

export const speechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

// 自然に聞こえやすい声の名前（上にあるほど優先）
const PREFER = [/Nanami|Keita|Aoi|Daichi|Mayu|Naoki|Shiori/i, /Kyoko|O-?Ren|Otoya|Hattori|Sakura/i, /Haruka|Ayumi|Ichiro|Sayaka/i];
const ss = () => window.speechSynthesis;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const badVoices = new Set(); // 読もうとして失敗した声（通信が要る声が使えない など）。次からは選ばない
function pickVoice() {
  const all = ss().getVoices().filter((v) => /^ja(-|_|$)/i.test(v.lang) && v.localService && !badVoices.has(v.voiceURI || v.name));
  if (!all.length) return null;
  const rank = (v) => { const i = PREFER.findIndex((re) => re.test(v.name)); return i < 0 ? PREFER.length : i; };
  return all.sort((a, b) => rank(a) - rank(b))[0];
}
// 声の一覧は、ページを開いてすぐには空のことがある（Android の Chrome など）。届くまで少し待つ
async function voicesReady(timeout = 1500) {
  if (ss().getVoices().length) return;
  await new Promise((r) => {
    const t = setTimeout(r, timeout);
    ss().addEventListener?.('voiceschanged', () => { clearTimeout(t); r(); }, { once: true });
  });
}

// iPhone などでは、画面に触れたときに一度読み上げを呼んでおかないと、あとで声が出ない。
// そのため、画面に触れたとき（と試聴を押したとき）に、空の読み上げを1回呼んでおく
let primed = false;
export function primeSpeech(force = false) {
  if ((primed && !force) || !speechSupported()) return;
  primed = true;
  try {
    ss().resume?.();
    if (ss().speaking || ss().pending) return;
    const u = new SpeechSynthesisUtterance('');
    u.volume = 0;
    u.lang = 'ja-JP';
    ss().speak(u);
  } catch { /* ignore */ }
}

let speaking = false;
let run = 0; // 読み上げの回の番号（止めた・読み直した後に、前の回の続きが読まれないように）
export const isSpeaking = () => speaking;
export function stopSpeech() {
  speaking = false;
  run++;
  try { if (ss().speaking || ss().pending) ss().cancel(); } catch { /* ignore */ }
}

const alive = new Set(); // 読み終わるまで読み上げの部品を持っておく（Chrome では手放すと終わりの知らせが来ないことがある）
// 1文を読む。{ error：失敗の種類（成功なら null）, voice：指定した声 }
function sayOne(text, voice, rate, pitch) {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang || 'ja-JP';
    if (voice) u.voice = voice;
    u.rate = rate;
    u.pitch = pitch;
    u.volume = 1;
    alive.add(u);
    let started = false, done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(noStart); clearTimeout(guard);
      alive.delete(u);
      resolve({ error, voice });
    };
    u.onstart = () => { started = true; clearTimeout(guard); guard = setTimeout(() => finish(null), 20000); };
    u.onend = () => finish(null);
    u.onerror = (e) => finish(e?.error || 'error');
    // 3秒たっても読み始めなければ、止まっている読み上げを動かし直す。8秒で諦める
    const noStart = setTimeout(() => { if (!started) { try { ss().resume(); } catch { /* ignore */ } } }, 3000);
    let guard = setTimeout(() => finish(started ? null : 'timeout'), 8000);
    try { ss().speak(u); } catch (e) { finish(e?.name || 'error'); }
    try { ss().resume(); } catch { /* ignore */ } // Android の Chrome で、読み上げが一時停止のまま止まっていることがある
  });
}

/* 文の配列を順に読む。{ ok：1文でも読めたか, error：1文も読めなかったときの失敗の種類 } を返す
   ・選んだ声で失敗したら、端末の中の別の日本語の声で1回だけ読み直す。端末の中に日本語の声が無ければ読まない */
export async function speak(sentences, { rate = 0.98, pitch = 1, gap = 280 } = {}) {
  if (!speechSupported()) return { ok: false, error: 'unsupported' };
  if (!sentences.length) return { ok: false, error: 'empty' };
  stopSpeech();
  const me = ++run;
  speaking = true;
  await sleep(120); // 止めた直後に読み始めると、読み上げが落とされることがある（Chrome）
  await voicesReady();
  let spoke = 0, lastErr = null;
  for (const text of sentences) {
    if (me !== run) return { ok: spoke > 0, error: 'stopped' };
    const voice = pickVoice();
    if (!voice) { lastErr = 'voice-unavailable'; break; }
    let r = await sayOne(text, voice, rate, pitch);
    if (me !== run) return { ok: spoke > 0, error: 'stopped' };
    if (r.error) {
      badVoices.add(voice.voiceURI || voice.name);
      const other = pickVoice();
      if (other) r = await sayOne(text, other, rate, pitch);
    }
    if (r.error) lastErr = r.error; else spoke++;
    if (me !== run) return { ok: spoke > 0, error: 'stopped' };
    await sleep(gap);
  }
  if (me === run) speaking = false;
  return { ok: spoke > 0, error: spoke > 0 ? null : lastErr };
}

// 失敗の種類を、利用者に伝える文に
export function speechErrorText(err) {
  if (err === 'not-allowed') return 'ブラウザが音声の再生を許可していません。画面に一度触れてから、もう一度お試しください';
  if (err === 'unsupported') return 'このブラウザは音声の読み上げに対応していません';
  if (['synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'language-unavailable', 'timeout'].includes(err)) {
    return '日本語の音声を出せませんでした。端末の設定（テキスト読み上げ・音声出力）で日本語の音声データが入っているか確認してください';
  }
  return `日本語の音声を出せませんでした（${err}）`;
}

/* ---------------- 読み上げる文を作る ---------------- */
// 円：小数は四捨五入（指数の小数まで読むと長く聞き取りにくい）。3桁ごとの区切りは付けたまま（「6万123」と読まれる）
const yen = (v) => `${Math.round(Math.abs(v)).toLocaleString('ja-JP')}円`;
// パーセント：小数2桁まで。末尾の0は読まない（1.20 → 1.2、2.00 → 2）
// （30以上は整数。用意した声と同じ）
const pctText = (v) => (Math.abs(v) >= 29.95 ? `${Math.round(Math.abs(v))}パーセント` : `${Number(Math.abs(v).toFixed(2))}パーセント`);
// 前日比率だけを読む指数の名前（voice.js の IDX_HEAD と同じ）
const IDX_NAME = {
  1306: 'TOPIX', 2516: 'グロース250',
  '^GSPC': 'S&P500', '^IXIC': 'ナスダック総合指数', '^NDX': 'ナスダック100', '^SOX': 'SOX指数', '^RUT': 'ラッセル2000', '^VIX': 'VIX指数',
};
const moved = (v) => (v > 0 ? '上がりました' : '下がりました');

/* which：'am'（前場の終了）／'pm'（大引け）／'now'（試聴・取引中：今の値）／'last'（試聴・取引時間外：直近の終値）
   n225：日経平均の { price, chg, pct } ／ idx：[{ code, q }]（TOPIX（連動ETF）など。前日比率だけ） */
export function closeSentences(which, { n225 = null, idx = [] } = {}) {
  const now = which === 'now';
  const out = [now || which === 'last' ? '' : which === 'am' ? '前場の取引が終わりました。' : '本日の取引が終わりました。'];
  const verb = (v) => (now ? (v > 0 ? '上がっています' : '下がっています') : moved(v));
  const same = now ? '前日と変わらずです。' : '前日と変わりませんでした。';
  if (n225 && n225.price != null) {
    const head = { now: '本日の日経平均は、ただいま', last: '日経平均の終値は、', am: '日経平均の前場終値は、' }[which] ?? '本日の日経平均終値は、';
    out.push(`${head}${yen(n225.price)}。`);
    const chg = n225.chg == null ? null : Math.sign(n225.chg) * Math.round(Math.abs(n225.chg)); // 0.5 はどちらの向きも切り上げ
    if (chg == null || n225.pct == null) { /* 前日比が分からないときは値だけ */ }
    else if (chg === 0 && Math.abs(n225.pct) < 0.005) out.push(same);
    else out.push(`前日比${chg >= 0 ? 'プラス' : 'マイナス'}${yen(chg)}、${pctText(n225.pct)}${verb(n225.pct || chg)}。`);
  }
  for (const { code, q } of idx) {
    const name = IDX_NAME[code];
    if (!name || !q || q.pct == null) continue;
    if (Math.abs(q.pct) < 0.005) out.push(`${name}は、${same}`);
    else out.push(`${name}は、${pctText(q.pct)}${verb(q.pct)}。`); // 用意した声（voice.js）と同じ言い方
  }
  return out.length > 1 ? out.filter(Boolean) : [];
}

// 米ドル：100ドル以上は整数、10ドル以上は小数1桁、10ドル未満は小数2桁（末尾の0は読まない）
const usd = (v, int = false) => {
  v = Math.abs(v);
  if (int || v >= 99.95) return `${Math.round(v).toLocaleString('ja-JP')}ドル`;
  return `${Number(v.toFixed(v < 10 ? 2 : 1))}ドル`;
};
const moveText = (q, money, now) => {
  if (q.chg == null || q.pct == null) return '';
  if (Math.abs(q.pct) < 0.005) return now ? '前日と変わらずです。' : '前日と変わりませんでした。';
  const d = q.pct || q.chg;
  return `前日比${d >= 0 ? 'プラス' : 'マイナス'}${money(q.chg)}、${pctText(q.pct)}${now ? (d > 0 ? '上がっています' : '下がっています') : moved(d)}。`;
};
/* 米国市場の指数（用意した声が使えないときに、端末の音声合成で読む文）。dow：{ price, chg, pct } ／ idx：[{ code, q }]（前日比率だけ） */
export function usSentences({ dow = null, idx = [] } = {}) {
  const out = [];
  if (dow && dow.price != null) out.push(`ニューヨークダウは、${usd(dow.price, true)}。`, moveText(dow, (v) => usd(v, true), false));
  for (const { code, q } of idx) {
    const head = IDX_NAME[code] && `${IDX_NAME[code]}は、`;
    if (!head || !q || q.pct == null) continue;
    out.push(Math.abs(q.pct) < 0.005 ? `${head}前日と変わりませんでした。` : `${head}${pctText(q.pct)}${moved(q.pct)}。`);
  }
  const body = out.filter(Boolean);
  if (body.length) body[0] = `前回のアメリカ市場は、${body[0]}`;
  return body;
}
/* 1銘柄の文。unit：voice.js の voicePlanStock と同じ（'yen'・'usd'・'usdInt'・'yenPct'・'pct'） ／ now：取引中 */
export function stockSentences(name, q, { unit = 'yen', now = false } = {}) {
  if (!q || q.price == null) return [];
  const verb = (v) => (now ? (v > 0 ? '上がっています' : '下がっています') : moved(v));
  const pctLine = () => (q.pct == null ? '' : Math.abs(q.pct) < 0.005 ? (now ? '前日と変わらずです。' : '前日と変わりませんでした。') : `${pctText(q.pct)}${verb(q.pct)}。`);
  if (unit === 'pct') return [`${name}は、${pctLine()}`];
  if (unit === 'usd' && Math.abs(q.price) < 0.005) return [`${name}は、${pctLine()}`];
  const money = unit === 'usd' ? usd : unit === 'usdInt' ? (v) => usd(v, true) : yen;
  if (unit === 'yenPct') return [`${name}は、${money(q.price)}。`, pctLine()].filter(Boolean);
  return [`${name}は、${money(q.price)}。`, moveText(q, money, now)].filter(Boolean);
}
