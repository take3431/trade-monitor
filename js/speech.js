/* 市場の終了時の読み上げ（ブラウザの音声合成 SpeechSynthesis を使う。端末の中だけで処理し、通信はしない）
   ・日本語の声のうち、自然に聞こえるもの（Microsoft の「Natural」・Google・Apple の Kyoko / O-Ren など）を優先して選ぶ
   ・文を短く区切って1文ずつ読み、文と文の間に少し間を空ける（一気に読むより、聞き取りやすく自然になる）
   ・数字は読みやすい形にしてから渡す（例：60,123.45 → 「60,123円」、1.20% → 「1.2パーセント」） */

export const speechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

// 自然に聞こえやすい声の名前（上にあるほど優先）
const PREFER = [/Natural/i, /Online/i, /Google/i, /Nanami|Keita|Aoi|Daichi|Mayu|Naoki|Shiori/i, /Kyoko|O-?Ren|Otoya|Hattori|Sakura/i, /Haruka|Ayumi|Ichiro|Sayaka/i];
let voiceCache = null;
function pickVoice() {
  const all = window.speechSynthesis.getVoices().filter((v) => /^ja(-|_|$)/i.test(v.lang));
  if (!all.length) return null;
  const rank = (v) => { const i = PREFER.findIndex((re) => re.test(v.name)); return i < 0 ? PREFER.length : i; };
  return all.sort((a, b) => rank(a) - rank(b) || Number(b.localService) - Number(a.localService))[0];
}
// 声の一覧は、ページを開いてすぐには空のことがある（読み込みが終わると voiceschanged が届く）
if (speechSupported()) {
  window.speechSynthesis.addEventListener?.('voiceschanged', () => { voiceCache = null; });
}

// iPhone などでは、最初の1回は画面に触れたときに声を出さないと、あとで自動で読めない。
// そのため、最初に触れたときに無音の短い読み上げを1回だけしておく
let primed = false;
export function primeSpeech() {
  if (primed || !speechSupported()) return;
  primed = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.lang = 'ja-JP';
    window.speechSynthesis.speak(u);
  } catch { /* ignore */ }
}

let speaking = false;
let run = 0; // 読み上げの回の番号（止めた・読み直した後に、前の回の続きが読まれないように）
export const isSpeaking = () => speaking;
export function stopSpeech() {
  speaking = false;
  run++;
  try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
}

// 文の配列を順に読む。読み終わったら（または止めたら）解決する
export function speak(sentences, { rate = 0.98, pitch = 1, gap = 280 } = {}) {
  if (!speechSupported() || !sentences.length) return Promise.resolve(false);
  stopSpeech();
  if (!voiceCache) voiceCache = pickVoice();
  speaking = true;
  const me = ++run;
  return new Promise((resolve) => {
    let i = 0;
    const next = () => {
      if (me !== run) { resolve(false); return; } // 途中で止めた
      if (i >= sentences.length) { speaking = false; resolve(true); return; }
      const u = new SpeechSynthesisUtterance(sentences[i++]);
      u.lang = 'ja-JP';
      if (voiceCache) u.voice = voiceCache;
      u.rate = rate;
      u.pitch = pitch;
      let done = false;
      const after = () => { if (done) return; done = true; clearTimeout(guard); setTimeout(next, gap); };
      u.onend = after;
      u.onerror = after;
      // 端末によっては終わりの知らせが来ないことがあるので、長くても20秒で次へ
      const guard = setTimeout(after, 20000);
      window.speechSynthesis.speak(u);
    };
    next();
  });
}

/* ---------------- 読み上げる文を作る ---------------- */
// 円：小数は四捨五入（指数の小数まで読むと長く聞き取りにくい）。3桁ごとの区切りは付けたまま（「6万123」と読まれる）
const yen = (v) => `${Math.round(Math.abs(v)).toLocaleString('ja-JP')}円`;
// パーセント：小数2桁まで。末尾の0は読まない（1.20 → 1.2、2.00 → 2）
const pctText = (v) => `${Number(Math.abs(v).toFixed(2))}パーセント`;
const moved = (v) => (v > 0 ? '上がりました' : '下がりました');

/* which：'am'（前場の終了）／'pm'（大引け）／'now'（試聴：今の値）
   n225：日経平均の { price, chg, pct } ／ topix：TOPIX（連動ETF）の { pct }（どちらも null なら読まない） */
export function closeSentences(which, { n225 = null, topix = null } = {}) {
  const now = which === 'now';
  const out = [now ? '' : which === 'am' ? '前場の取引が終わりました。' : '本日の取引が終わりました。'];
  const verb = (v) => (now ? (v > 0 ? '上がっています' : '下がっています') : moved(v));
  const same = now ? '前日と変わらずです。' : '前日と変わりませんでした。';
  if (n225 && n225.price != null) {
    out.push(`${now ? 'ただいまの日経平均は' : which === 'am' ? '日経平均の前場終値は' : '本日の日経平均終値は'}、${yen(n225.price)}。`);
    const chg = n225.chg == null ? null : Math.sign(n225.chg) * Math.round(Math.abs(n225.chg)); // 0.5 はどちらの向きも切り上げ
    if (chg == null || n225.pct == null) { /* 前日比が分からないときは値だけ */ }
    else if (chg === 0 && Math.abs(n225.pct) < 0.005) out.push(same);
    else out.push(`前日比${chg >= 0 ? 'プラス' : 'マイナス'}${yen(chg)}、${pctText(n225.pct)}${verb(n225.pct || chg)}。`);
  }
  if (topix && topix.pct != null) {
    if (Math.abs(topix.pct) < 0.005) out.push(`TOPIXは、${same}`);
    else out.push(`TOPIXは、前日比${topix.pct > 0 ? 'プラス' : 'マイナス'}${pctText(topix.pct)}で、${verb(topix.pct)}。`);
  }
  return out.length > 1 ? out.filter(Boolean) : [];
}
