import * as M from './market.js?v=20261231231612';
import * as D from './data.js?v=20261231231612';
import { Stage, themeColors, miniChart, TA_DEFAULT } from './chart.js?v=20261231231612';
import { parsePrice, fmtNum, crossed, unlockAudio, playAlarm, stopAlarm, alarmPlaying, alarmKind, showAlertCard, initAlertCards } from './alerts.js?v=20261231231612';
import { Rotator } from './ticker.js?v=20261231231612';
import { greetingOf, datePlan, dateText } from './greeting.js?v=20261231231612';
import { voicePlan, voicePlanUS, voicePlanStock, STOCK_INTRO, morningPlan, morningChime, preloadVoice, playVoice, unlockVoice, isVoicePlaying, stopVoice } from './voice.js?v=20261231231612';
import { speak, isSpeaking, stopSpeech, primeSpeech, closeSentences, usSentences, stockSentences, speechErrorText } from './speech.js?v=20261231231612';
import { lookupName, searchLocal, loadDict, dictReady, loadUSDict, usDictReady, cleanQuery, isUS, isIndex, marketOfCode, JP_RE, US_RE, categoryOf, CATEGORY_ORDER, readingOf } from './names.js?v=20261231231612';

const MAX_SYMBOLS = 999;
const KEY = { list: 'tm.list.v1', settings: 'tm.settings.v1', state: 'tm.state.v1' };
const TOUCH_HOLD_MS = 10000;   // 画面操作後、自動巡回を止めておく時間
const NAV_FETCH_DELAY = 350;   // 前/次の連打対策：表示が落ち着いてから通信する

/* ---------------- 上部ティッカー（主要指数などを縦スライドで順に表示） ----------------
   表示する銘柄は「表示パターン1〜3」で選ぶ（銘柄表示設定）。指数（主要指数・先物・為替など）は登録銘柄とは別枠で、
   登録銘柄で表示対象OFF・削除にしても表示・更新を続け、登録数にも数えない。それ以外の銘柄で登録銘柄に無いものを選ぶと、
   表示対象OFF・「ティッカー用」の印付きで登録銘柄に加える（登録数に数える。メイン画面の自動切替には出さない）。
   TOPIX は Yahoo に指数のデータが無いため、TOPIX に連動する ETF（1306）で代用する。 */
const TK_DEFAULT = ['^N225', 'NIY=F', '1306', '^DJI', '^GSPC', '^IXIC'];
// 設定画面で先頭に並べる候補（今後の追加候補の先物も）
const TK_CHOICES = ['^N225', 'NIY=F', '1306', '^DJI', '^GSPC', '^IXIC', '^SOX', 'YM=F', 'ES=F', 'NQ=F'];
// ティッカーでの短い名前（無い銘柄は登録名）
const TK_LABEL = { '^N225': '日経平均', 'NIY=F': '日経先物', '1306': 'TOPIX(ETF)', '^DJI': 'NYダウ', '^GSPC': 'S&P500', '^IXIC': 'NASDAQ', '^SOX': 'SOX指数',
  'YM=F': 'NYダウ先物', 'ES=F': 'S&P500先物', 'NQ=F': 'NASDAQ先物' };
const TK_MAX = 20; // 1パターンの銘柄数の上限（1回のまとめて取得に収まる数）
/* 指数ボード：株価・チャートを N-1 枚表示するごとに、N 枚目に主要指数の現在値・前日比を大きく表示する（チャートは出さない）。
   銘柄の選び方・データの取り方はティッカーと同じ（指数は別枠。まとめて取得に相乗りさせる） */
const BOARD_DEFAULT = ['^N225', '1306', '^DJI', '^GSPC', '^IXIC', '^SOX'];
const BOARD_MAX = 8; // 遠くからでも読める大きさで1画面に収まる数
const SCR_MINS = [1, 2, 3, 5, 10, 15, 30]; // 画面オフ：最後に触ってから暗くするまで（分）の選択肢
const BOARD_SEC_MIN = 3; // 指数ボードを出しておく秒数の下限
const TK_SECS = [1, 2, 3, 5, 10, 15, 20, 25, 30]; // 切り替え間隔の選択肢（秒）。ほかの秒数（1〜300秒）はカスタムで入力
const TK_POS = ['top', 'bottom', 'off']; // ティッカーの表示位置：上部（上のバー）／下部（チャートの下）／非表示
const TK_ALIGNS = ['left', 'center', 'right']; // 下部に表示するときの位置：左端／真ん中／右端
// 騰落カラー（メイン画面の上昇・下落の色）：日本式・米国式と、ティッカーと同じ4種類
const COLOR_MODES = ['jp', 'us', 'sky', 'gold', 'emerald', 'navy'];
const TK_TONES = ['white', 'main', 'sky', 'gold', 'emerald', 'navy']; // 配色（前日比の色）：上昇=黄・下落=紫（標準）／白／騰落カラーと同じ／ほか3種。色は CSS の --tone-*

const DEFAULTS = {
  interval: 30, offHours: 'continue', showCountdown: true,
  leftTf: '1d', rightTf: '1mo', leftBars: 126, rightBars: 120,
  ind: { ma: true, bb: false, vol: true },
  theme: 'dark', colorMode: 'jp', font: 'm', wakeLock: true,
  scr: { on: false, from: '22:00', to: '08:00', min: 3, mute: false }, // 画面オフの時間帯と、最後に触ってから暗くするまでの分、暗い間は音・通知も止めるか
  alertPopup: true, alertSound: true, alertSec: 10,
  chimeJP: true, chimeUS: true, chimeSec: 5,
  viewMode: 'all', favs: Array.from({ length: 9 }, () => []),
  order: 'manual', shuffleSeed: 1,
  ovBars: { '1d': 490, '1wk': 260, '1mo': 0 }, // チャート一覧の表示期間（日足2年・週足5年・月足10年）
  ta: JSON.parse(JSON.stringify(TA_DEFAULT)),
  closeJP: true, closeUS: true, closeSec: 5,
  // 市場終了時の読み上げ：全体・前場終了・後場終了・読む指数（日本市場）
  voiceOn: true, voiceAM: true, voicePM: true, voiceJPIdx: ['^N225', '1306'],
  voiceHoli: true, // 祝日・記念日（朝 8:30）と新年（1月1日 0:00）のお知らせ
  voiceUS: true, voiceUSIdx: ['^DJI', '^GSPC', '^IXIC'], // 今日の日付と米国市場の結果（日本の取引日の朝 8:30）・読む指数
  // 個別株の読み上げ：ON/OFF・読む銘柄（最大50）・1日の回数・時刻・読む日（日本市場が開いている日／毎日／曜日を指定）
  spk: { on: true, codes: [], n: 1, times: ['16:00', '12:00', '23:45'], days: 'trade', dow: [1, 2, 3, 4, 5] },
  // 上部ティッカー：表示パターン1〜3（銘柄コードの並び）・使うパターン・切り替え間隔（秒）・メイン画面の切り替えと同時に切り替えるか
  tk: { pos: 'top', align: 'left', pats: [TK_DEFAULT.slice(), [], []], pat: 1, sec: 5, sync: false, tone: 'gold', toneV: 2 },
  // 指数ボード：表示する・何枚ごと（2〜99）・表示する銘柄
  board: { on: true, every: 10, sec: 10, codes: BOARD_DEFAULT.slice() },
};
const VOICE_KEYS = ['voiceOn', 'voiceAM', 'voicePM', 'voiceUS', 'voiceHoli'];
const VOICE_CHK = { voiceOn: 'chkVoiceOn', voiceAM: 'chkVoiceAM', voicePM: 'chkVoicePM', voiceUS: 'chkVoiceUS', voiceHoli: 'chkVoiceHoli' };
// 読み上げで選べる指数（この順に読む）。登録していない指数も読める（データは読み上げの前に取る。TOPIX・グロース250 は連動ETFの前日比率）
const VOICE_JP_IDX = [['^N225', '日経平均'], ['1306', 'TOPIX'], ['2516', 'グロース250']];
const VOICE_US_IDX = [['^DJI', 'NYダウ'], ['^GSPC', 'S&P500'], ['^IXIC', 'ナスダック総合'], ['^NDX', 'ナスダック100'], ['^SOX', 'SOX指数'], ['^RUT', 'ラッセル2000'], ['^VIX', 'VIX指数']];
const idxPick = (v, all) => (Array.isArray(v) ? all.map(([c]) => c).filter((c) => v.includes(c)) : null);
const SPK_MAX = 50; // 個別株の読み上げの銘柄数の上限（読む前の取得は、まとめて取得で最大3回）
const SPK_DAYS = ['trade', 'daily', 'dow'];
// 画面に出さない固定値
const CACHE_MIN = 2;      // 場中のキャッシュ有効時間（分）の基本。銘柄数・切り替え間隔に応じて自動で延ばす（dataPlan）
const PREFETCH_SEC = 30;  // 次の銘柄を何秒前に取得するか
const DEMO = new URLSearchParams(location.search).has('demo'); // 動作確認用（URL に ?demo を付けたときだけ）
const DEFAULT_LIST = [
  ['7203', 'トヨタ自動車', true], ['9984', 'ソフトバンクグループ', true], ['6758', 'ソニーグループ', true],
  ['8306', '三菱UFJフィナンシャル・グループ', true], ['6861', 'キーエンス', true], ['8035', '東京エレクトロン', true],
  ['9983', 'ファーストリテイリング', false], ['7974', '任天堂', false],
].map(([code, name, enabled]) => ({ code, name, enabled }));

const $ = (id) => document.getElementById(id);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let resetting = false; // データのリセット中（消したデータを書き戻さない）
const save = (k, v) => { if (resetting) return; try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
const frames = (n = 2) => Promise.race([
  new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }),
  new Promise((r) => setTimeout(r, 250)),
]);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------------- 保存データの検査 ----------------
   保存データが壊れていたり、貼り付けで読み込んだデータに想定外の値が入っていても、
   決められた項目・形式だけを取り出して使う（不具合や不正な値の混入を防ぐ）。 */
const TF_KEYS = ['5m', '1d', '1wk', '1mo'];
// 指数の種類の印（一覧の「指数」「先物」「商品」など）
const KIND_TAG = { idx: '指数', fut: '先物', cmd: '商品', fx: '為替', crypto: '暗号資産' };
const kindTag = (code) => KIND_TAG[categoryOf(code)] || '指数';
const ORDER_KEYS = ['manual', 'type', 'name', 'code', 'shuffle', 'up', 'down', 'alert'];
function cleanSettings(raw) {
  const s = { ...DEFAULTS, ind: { ...DEFAULTS.ind }, ta: cleanTa(null), spk: { ...DEFAULTS.spk, codes: [], times: DEFAULTS.spk.times.slice(), dow: DEFAULTS.spk.dow.slice() } };
  if (!raw || typeof raw !== 'object') return s;
  const int = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  s.interval = int(raw.interval, 5, 300, DEFAULTS.interval);
  s.offHours = ['stop', 'off'].includes(raw.offHours) ? raw.offHours : 'continue'; // 自動切替：全日／市場時間だけ／停止
  s.ovOff = raw.ovOff !== false; // 全銘柄一覧に、表示対象OFFの銘柄も出すか
  s.showCountdown = raw.showCountdown !== false;
  s.leftTf = TF_KEYS.includes(raw.leftTf) ? raw.leftTf : DEFAULTS.leftTf;
  s.rightTf = TF_KEYS.includes(raw.rightTf) ? raw.rightTf : DEFAULTS.rightTf;
  s.leftBars = int(raw.leftBars, 0, 5000, DEFAULTS.leftBars);
  s.rightBars = int(raw.rightBars, 0, 5000, DEFAULTS.rightBars);
  const ind = raw.ind && typeof raw.ind === 'object' ? raw.ind : {};
  s.ind = { ma: ind.ma !== undefined ? !!ind.ma : DEFAULTS.ind.ma, bb: !!ind.bb, vol: ind.vol !== undefined ? !!ind.vol : DEFAULTS.ind.vol };
  s.theme = raw.theme === 'light' ? 'light' : 'dark';
  s.colorMode = COLOR_MODES.includes(raw.colorMode) ? raw.colorMode : 'jp';
  s.font = ['s', 'm', 'l'].includes(raw.font) ? raw.font : 'm';
  s.wakeLock = raw.wakeLock !== undefined ? !!raw.wakeLock : DEFAULTS.wakeLock;
  s.scr = cleanScr(raw.scr);
  s.alertPopup = raw.alertPopup !== undefined ? !!raw.alertPopup : DEFAULTS.alertPopup;
  s.alertSound = raw.alertSound !== undefined ? !!raw.alertSound : DEFAULTS.alertSound;
  s.alertSec = int(raw.alertSec, 3, 120, DEFAULTS.alertSec);
  s.chimeJP = raw.chimeJP !== undefined ? !!raw.chimeJP : DEFAULTS.chimeJP;
  s.chimeUS = raw.chimeUS !== undefined ? !!raw.chimeUS : DEFAULTS.chimeUS;
  s.chimeSec = int(raw.chimeSec, 3, 30, DEFAULTS.chimeSec);
  s.closeJP = raw.closeJP !== undefined ? !!raw.closeJP : DEFAULTS.closeJP;
  s.closeUS = raw.closeUS !== undefined ? !!raw.closeUS : DEFAULTS.closeUS;
  s.closeSec = int(raw.closeSec, 3, 30, DEFAULTS.closeSec);
  for (const k of VOICE_KEYS) s[k] = raw[k] !== undefined ? !!raw[k] : DEFAULTS[k];
  // 旧版の「日経平均を読む」「TOPIX を読む」の設定は、読む指数に引き継ぐ
  s.voiceJPIdx = idxPick(raw.voiceJPIdx, VOICE_JP_IDX) ?? [raw.voiceN225 !== false && '^N225', raw.voiceTopix !== false && '1306'].filter(Boolean);
  s.voiceUSIdx = idxPick(raw.voiceUSIdx, VOICE_US_IDX) ?? DEFAULTS.voiceUSIdx.slice();
  {
    const k = raw.spk && typeof raw.spk === 'object' ? raw.spk : {};
    const d = DEFAULTS.spk;
    const tm = (v, def) => (typeof v === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v) ? v.padStart(5, '0') : def);
    s.spk = {
      on: k.on !== undefined ? !!k.on : d.on,
      codes: [...new Set((Array.isArray(k.codes) ? k.codes : []).filter((c) => typeof c === 'string' && c.length <= 16))].slice(0, SPK_MAX),
      n: [1, 2, 3].includes(k.n) ? k.n : d.n,
      times: [0, 1, 2].map((i) => tm(k.times?.[i], d.times[i])),
      days: SPK_DAYS.includes(k.days) ? k.days : d.days,
      dow: Array.isArray(k.dow) ? [...new Set(k.dow.filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort() : d.dow.slice(),
    };
  }
  // 銘柄表示設定（全銘柄・ランダム・日本株・米国株・指数・お気に入り1〜12）とお気に入りの中身
  s.viewMode = /^(all|random|jp|us|idx|fav[1-9])$/.test(raw.viewMode || '') ? raw.viewMode : 'all';
  s.favs = Array.from({ length: 9 }, (_, i) => (Array.isArray(raw.favs?.[i]) ? raw.favs[i].filter((c) => typeof c === 'string').slice(0, 999) : []));
  {
    const t = raw.tk && typeof raw.tk === 'object' ? raw.tk : null;
    const codes = (a) => [...new Set((Array.isArray(a) ? a : []).filter((c) => typeof c === 'string' && c.length <= 16))].slice(0, TK_MAX);
    s.tk = {
      pos: TK_POS.includes(t?.pos) ? t.pos : t?.on === false ? 'off' : 'top', // 以前の ON/OFF の設定も引き継ぐ
      align: TK_ALIGNS.includes(t?.align) ? t.align : 'left',
      // 標準は「上昇=黄・下落=紫」。以前の標準（白）のまま保存されているものは、一度だけ新しい標準にする（toneV：そのあとに選んだ白はそのまま）
      tone: TK_TONES.includes(t?.tone) && (t.tone !== 'white' || t.toneV === 2) ? t.tone : 'gold',
      toneV: 2,
      pats: Array.isArray(t?.pats) ? [0, 1, 2].map((i) => codes(t.pats[i])) : [TK_DEFAULT.slice(), [], []], // 表示パターンが無い・壊れているときは初期のまま
      pat: [1, 2, 3].includes(t?.pat) ? t.pat : 1,
      sec: Number.isInteger(t?.sec) && t.sec >= 1 && t.sec <= 300 ? t.sec : 5,
      sync: t?.sync === true,
    };
    const b = raw.board && typeof raw.board === 'object' ? raw.board : null;
    s.board = {
      on: b?.on !== undefined ? !!b.on : true,
      every: Number.isInteger(b?.every) && b.every >= 2 && b.every <= 99 ? b.every : 10,
      sec: Number.isInteger(b?.sec) && b.sec >= BOARD_SEC_MIN && b.sec <= 300 ? b.sec : 10, // 指数ボードを出しておく秒数（ふだんの切り替え間隔とは別）
      codes: Array.isArray(b?.codes) ? codes(b.codes).slice(0, BOARD_MAX) : BOARD_DEFAULT.slice(),
    };
  }
  s.order = ORDER_KEYS.includes(raw.order) ? raw.order : 'manual';
  s.shuffleSeed = int(raw.shuffleSeed, 1, 2 ** 31 - 1, 1);
  s.ta = cleanTa(raw.ta);
  s.ovBars = Object.fromEntries(['1d', '1wk', '1mo'].map((tf) => {
    const v = Number(raw.ovBars?.[tf]);
    return [tf, D.TF[tf].periods.some(([n]) => n === v) ? v : DEFAULTS.ovBars[tf]];
  }));
  return s;
}
// テクニカルの設定：移動平均の期間（足種ごとに短期・長期）、ボリンジャーの期間とσ
function cleanTa(raw) {
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const ma = {};
  for (const tf of TF_KEYS) {
    const d = TA_DEFAULT.ma[tf];
    const r = Array.isArray(raw?.ma?.[tf]) ? raw.ma[tf] : d; // 旧版（短期・長期の2本）は、その2本を短期・中期として引き継ぐ
    ma[tf] = [0, 1, 2].map((i) => Math.round(num(r[i], 2, 300, d[i])));
    if (r.length === 2 && ma[tf][2] <= ma[tf][1]) ma[tf][2] = Math.min(300, ma[tf][1] * 2); // 長期は中期より長く
  }
  const maOn = [0, 1, 2].map((i) => (typeof raw?.maOn?.[i] === 'boolean' ? raw.maOn[i] : TA_DEFAULT.maOn[i]));
  const bb = { n: Math.round(num(raw?.bb?.n, 2, 200, TA_DEFAULT.bb.n)), k: Math.round(num(raw?.bb?.k, 0.5, 5, TA_DEFAULT.bb.k) * 10) / 10 };
  return { ma, maOn, bb };
}
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function cleanScr(raw) {
  const d = { on: false, from: '22:00', to: '08:00', min: 3 }, x = raw && typeof raw === 'object' ? raw : {};
  return { on: x.on === true, from: HM_RE.test(x.from) ? x.from : d.from, to: HM_RE.test(x.to) ? x.to : d.to, min: SCR_MINS.includes(Number(x.min)) ? Number(x.min) : d.min, mute: x.mute === true };
}
// 登録銘柄とは別枠で、ティッカー・指数ボードに出す銘柄：指数（先物・為替なども）と、主要指数の候補（TOPIX の代わりの 1306 を含む）
const freeIdx = (code) => isIndex(code) || TK_CHOICES.includes(code);
// 登録数（上限999）に数える銘柄の数。ティッカー・指数ボードのためだけに入っている指数は数えない
const regCount = (l = list) => l.reduce((n, x) => n + (x.tk && freeIdx(x.code) ? 0 : 1), 0);
function cleanList(raw) {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  const out = [];
  let cnt = 0;
  for (const x of raw) {
    if (!x || typeof x !== 'object' || typeof x.code !== 'string') continue;
    const code = x.code.trim().toUpperCase().slice(0, 16);
    if (!(JP_RE.test(code) || US_RE.test(code) || isIndex(code)) || seen.has(code)) continue;
    seen.add(code);
    const item = { code, name: typeof x.name === 'string' ? x.name.slice(0, 120) : '', enabled: x.enabled !== false };
    if (x.tk === true && !item.enabled) item.tk = true; // 上部ティッカーのためだけに加えた銘柄（自動切替には出さない）
    // アラート：ON/OFF と設定株価（設定株価が無い銘柄は項目ごと持たない）
    const ap = Number(x.alertPrice);
    if (Number.isFinite(ap) && ap > 0) item.alertPrice = ap;
    if (x.alertOn && item.alertPrice) item.alertOn = true;
    if (!(item.tk && freeIdx(code)) && ++cnt > MAX_SYMBOLS) { cnt--; continue; }
    out.push(item);
  }
  return out;
}

/* ---------------- 状態 ---------------- */
const settings = cleanSettings(load(KEY.settings, {}));
let list = cleanList(load(KEY.list, null)) || DEFAULT_LIST;
const okCode = (c) => JP_RE.test(c) || US_RE.test(c) || isIndex(c);
const tkPattern = (n = settings.tk.pat) => settings.tk.pats[n - 1] || [];
// ティッカー・指数ボードで選んでいる銘柄（ティッカーの表示パターン全部と、指数ボードの銘柄）
const auxCodes = () => new Set([...settings.tk.pats.flat(), ...settings.board.codes]);
// 表示パターン・指数ボードにあるのに登録銘柄に無い銘柄（指数以外）を、ティッカー用（表示対象OFF）として加える。上限999銘柄を超える分は加えない。
// 指数は別枠なので加えない（登録銘柄から消しても、ティッカー・指数ボードにはそのまま出る）
function ensureTickerItems() {
  const have = new Set(list.map((x) => x.code));
  let added = 0;
  for (const c of auxCodes()) {
    if (have.has(c) || !okCode(c) || freeIdx(c) || regCount() >= MAX_SYMBOLS) continue;
    list.push({ code: c, name: lookupName(c) || '', enabled: false, tk: true });
    have.add(c);
    added++;
  }
  return added;
}
// 登録銘柄一覧の印（ティッカー・指数ボードのためだけに加えた銘柄）
function auxTag(code) {
  const tk = settings.tk.pats.some((p) => p.includes(code));
  const what = tk ? 'ティッカー' : '指数ボード';
  return `<span class="tag tk" title="${what}のために加えた銘柄（表示対象をONにすると、ふつうの登録銘柄になります）">${what}</span>`;
}
// どの表示パターンにも指数ボードにも無くなったティッカー用の銘柄は、登録銘柄から外す
function pruneTickerItems() {
  const used = auxCodes();
  const before = list.length;
  list = list.filter((x) => !x.tk || used.has(x.code));
  return before - list.length;
}
ensureTickerItems();
if (JSON.stringify(list) !== JSON.stringify(load(KEY.list, null))) save(KEY.list, list); // 検査済みの形で保存し直す
// 使わなくなった旧版の保存項目を消す
['tm.quotes.v1', 'tm.hint.home.v1', 'tm.hint.home.v2'].forEach((k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
const saved = load(KEY.state, {});
const st = {
  code: saved.code || null, paused: !!saved.paused, remaining: settings.interval,
  touchUntil: 0, settingsOpen: false, lastError: null, seq: 0, prefetching: null,
  randomSeed: 1 + Math.floor(Math.random() * 2 ** 30), openSig: '',
  // 順番ランダム：次の一巡の並び（先に決めておき、一巡の終わりに先読みできるようにする）・前の一巡の最後の銘柄（続けて同じ銘柄にしない）
  randomNext: 1 + Math.floor(Math.random() * 2 ** 30), randomAvoid: null,
};
const stages = [new Stage($('stageA')), new Stage($('stageB'))];
let front = 0;

const persistState = () => save(KEY.state, { code: st.code, paused: st.paused });
let listVer = 0; // 登録銘柄・表示設定が変わるたびに増やす（表示する銘柄の一覧を作り直す目印）
const saveList = () => { listVer++; save(KEY.list, list); if (st.settingsOpen) setTimeout(updateDirty, 0); };
const neededTfs = () => [...new Set([settings.leftTf, settings.rightTf])];

// 画面オフ（scrTick）：off＝暗くしている間、touchAt＝最後に触った時刻
const scr = { off: false, touchAt: Date.now(), swallow: false, x: null, y: 0, alertAt: 0, now: null }; // now：「今すぐ消す」で暗くしている間 { mute：音も止めるか, sched：決めた時間帯に入ったか }
// 画面を見ていない間（裏に回っている・画面オフ）：切り替え・表示のための通信をしない
const resting = () => document.hidden || scr.off;
// 画面オフの間、音・通知も止めるか（チャイム・読み上げ・株価アラートのすべて）
const muted = () => scr.off && (scr.now ? scr.now.mute : settings.scr.mute);
/* 音が重ならないようにする（このタブの中でも、ほかのタブとも）。鳴らし始めるときに呼ぶ。
   ・voice（読み上げ）：鳴っている市場のチャイムを止める ／ bell（市場のチャイム）・alert（株価アラート）：読み上げを止める
   ・ほかのタブで鳴っている音も止める（あとから鳴ったほうだけを残す。株価アラートの音は、株価アラート以外では止めない） */
const soundTabs = 'BroadcastChannel' in window ? new BroadcastChannel(DEMO ? 'tm.sound.demo' : 'tm.sound') : null;
const bellPlaying = () => alarmPlaying() && alarmKind() !== 'alert';
const hush = () => { spkStop = true; stopVoice(); stopSpeech(); };
function takeSound(kind) {
  if (kind === 'voice') { stopSpeech(); if (bellPlaying()) stopAlarm(); } else hush();
  try { soundTabs?.postMessage(kind); } catch { /* ignore */ }
}
if (soundTabs) soundTabs.onmessage = (e) => { hush(); if (bellPlaying() || (e.data === 'alert' && alarmPlaying())) stopAlarm(); };
const skipVoice = (id) => save(VOICE_KEY, [...(load(VOICE_KEY, []) || []), id].slice(-20)); // 読まずに終わったことにする（触って明るくしたときに、遅れて読み始めないように）
/* ---------------- 設定の反映 ---------------- */
function applyLook() {
  const r = document.documentElement;
  r.dataset.theme = settings.theme;
  r.dataset.font = settings.font;
  r.dataset.color = settings.colorMode;
  r.dataset.tone = settings.tk.tone;
  document.querySelector('meta[name=theme-color]').content = scr.off ? '#000000' : settings.theme === 'dark' ? '#0d1117' : '#f4f6f9';
  $('demoBadge').hidden = !DEMO;
}
// 表示対象がこの数を超えたら、当日の始値を近似にして通信回数を抑える（1日の上限に収めるため）
const EXACT_OPEN_MAX = 50; // 1銘柄ずつ始値を取ると、それだけで1日の通信が銘柄数ぶん増えるため

/* ---------------- データ取得の計画（通信量を1日約3.5MB以内に収める） ----------------
   表示対象の銘柄数と切り替え間隔から、取引時間中の更新間隔・始値の取り方・定期の取り直し間隔を決める。
   200銘柄までは今までどおり（2分ごと・始値は1分の値）。それを超えると段階的に粗くする。
   切り替えが速い（10秒など）ときも、通信量が増えすぎないよう更新間隔を延ばす（切り替えと通信は切り離す）。
   通信量の見積もり（実測値。応答＋要求の見出し込み）：
     まとめて更新 1銘柄あたり1.23KB ＋ 1回あたり1.4KB ／ 1銘柄ずつの始値 2.4KB
     始値のまとめて取得 1銘柄あたり 1分足6.6KB・5分足2.4KB・15分足1.7KB ／ 10年分 158KB */
const DATA_TARGET_KB = 3500; // 始値の取り方を選ぶときの目標（200銘柄までは4,000KB）
const DATA_LIMIT_KB = 4000;  // これを超えるときだけ、取引時間中の更新間隔を延ばす
const LIVE_MIN = 330; // 東証のデータが動く時間（9:20〜11:50・12:50〜15:50）
const TIERS = [ // [銘柄数まで, 更新間隔（分）, 始値の取り方の候補（良い順）]
  [50, 2, ['exact']],
  [200, 2, ['1m', '5m', '15m', 'prev']],
  [400, 3, ['5m', '15m', 'prev']],
  [700, 4, ['15m', 'prev']],
  [Infinity, 5, ['15m', 'prev']],
];
const OPEN_KB = { exact: 2.4, '1m': 6.6, '5m': 2.4, '15m': 1.7, prev: 0 };
const FULL_DAYS = 730;   // 10年分の定期の取り直し（約2年ごと。始値の補正は約1か月ごとに別に行う）
const INTRADAY_KB = 20.3; // 5分足（5日分）1回
const REQ_LIMIT = 260;    // 1日360回の上限に、検索・再試行・読み上げなどの分の余裕（約100回）を残す
const uses5m = () => settings.leftTf === '5m' || settings.rightTf === '5m';
/* 銘柄の種類ごとの「データが動く時間」（1日あたりの分）
   core：東証（330分）・米国（390分）。両方あれば 720分（時間帯は重ならない）
   all ：そのうえで夜間も動くもの（暗号資産は1440分、為替・先物・商品は約1380分、各国の指数は1つ約300分）を足した時間
   nOff：東証・米国以外の銘柄の数（東証・米国の取引時間外に更新が要る銘柄） */
const LIVE_US = 390;
// 同じ一覧（activeCodes が返す同じ配列）なら結果を覚えておく（毎秒の表示更新で、999銘柄を数え直さない）
const mixMemo = new WeakMap();
const mixOf = (codes) => {
  if (mixMemo.has(codes)) return mixMemo.get(codes);
  const r = mixOfRaw(codes);
  mixMemo.set(codes, r);
  return r;
};
const mixOfRaw = (codes) => {
  const ms = new Set(codes.map((c) => marketOf(c)));
  const core = (ms.has('JP') ? LIVE_MIN : 0) + (ms.has('US') ? LIVE_US : 0);
  let all = core;
  if (ms.has('C')) all = 1440;
  else if ([...ms].some((m) => m === 'FX' || m === 'FUT' || M.SESSIONS[m]?.windows)) all = 1380;
  const others = [...ms].filter((m) => M.SESSIONS[m] && !M.SESSIONS[m].windows).length;
  all = Math.min(1440, Math.max(all, core + others * 300));
  const nOff = codes.filter((c) => { const m = marketOf(c); return m !== 'JP' && m !== 'US'; }).length;
  return { core, all, nOff, key: `${core}|${all}|${nOff}` };
};
const JP_ONLY = { core: LIVE_MIN, all: LIVE_MIN, nOff: 0 };
/* 通信の計画。東証・米国の取引時間（core）は ttl ごと、それ以外の時間（夜間・早朝。暗号資産・為替・先物などだけが動く）は ttlOff ごとに更新する。
   1日の通信回数（REQ_LIMIT）と通信量（DATA_LIMIT_KB）に、両方の時間帯を合わせて収まるようにする。 */
function dataPlan(n = planCodes().length, interval = settings.interval, use5m = uses5m(), mix = mixOf(planCodes()), tkOff = tickerOff()) {
  const LIVE = mix.core || mix.all;                   // 「取引時間中」として計画する時間
  const off = mix.core ? mix.all - mix.core : 0;      // それ以外に動く時間
  const [, tierMin, modes] = TIERS.find(([max]) => n <= max);
  const displays = (LIVE * 60) / interval;        // 取引時間中に表示する回数
  const shown = Math.min(n, displays);                // 取引時間中に1回以上表示する銘柄の数
  const upkeep = n * 1.3 + (n / FULL_DAYS) * 158 + (n / 27) * 3.8; // 引け後の更新＋定期の取り直し＋始値の補正
  const openKB = (mode) => (mode === 'exact' ? n * OPEN_KB.exact : shown * OPEN_KB[mode] + (shown / 20) * 1.4);
  const openReq = (mode) => (mode === 'exact' ? n : mode === 'prev' ? 0 : shown / 20);
  const liveR = (ttl) => Math.min(displays, (n * LIVE) / ttl);
  const liveReq = (ttl) => Math.max(LIVE / ttl, liveR(ttl) / 20);
  const liveKB = (ttl) => liveR(ttl) * 1.23 + liveReq(ttl) * 1.4;
  const kb = (mode, ttl) => openKB(mode) + upkeep + liveKB(ttl);
  // 始値はなるべく良い取り方で。目標に収まらなければ粗くし、上限も超えるときだけ更新間隔を延ばす
  const target = n <= 200 ? DATA_LIMIT_KB : DATA_TARGET_KB;
  // 切り替えが20秒より速いときは、同じ銘柄を表示するたびには更新しない（k回の表示に1回。5秒なら4回に1回）。
  // 銘柄が少なくても、切り替えを速くしただけで通信が増えないようにする
  const skip = interval < 20 ? Math.ceil(20 / interval) : 1;
  const baseTtl = Math.max(tierMin, skip > 1 ? ((skip - 0.5) * n * interval) / 60 : 0);
  let mode = modes[modes.length - 1];
  for (const m of modes) if (kb(m, baseTtl) <= target) { mode = m; break; }
  let ttl = baseTtl;
  while (kb(mode, ttl) > DATA_LIMIT_KB && ttl < LIVE) ttl = Math.ceil(ttl * 1.25);
  // 1日の通信回数にも収める（夜間に動く銘柄があれば、その分を少し残す）
  const reqAt = (t) => openReq(mode) + liveReq(t) + n / 20;
  const reserve = off > 0 ? Math.min(60, off / 20) : 0;
  while (reqAt(ttl) > REQ_LIMIT - reserve && ttl < LIVE) ttl = Math.ceil(ttl * 1.25);
  // 東証・米国の取引時間外（夜間など）：残りの回数・通信量に収まる間隔で、暗号資産・為替・先物などだけを更新する
  const dispOff = (off * 60) / interval;
  const shareOff = n ? mix.nOff / n : 0;
  const rOff = (t) => (off ? Math.min(dispOff * shareOff, (mix.nOff * off) / t) : 0);
  // 上部ティッカーに夜間も動く銘柄（先物など）があれば、表示の回数に関係なく ttlOff ごとに1回は更新する
  const reqOff = (t) => (off ? Math.max(tkOff ? off / t : Math.min(dispOff * shareOff, off / t), rOff(t) / 20) : 0);
  const kbOff = (t) => rOff(t) * 1.23 + reqOff(t) * 1.4;
  let ttlOff = ttl;
  while (off && (reqAt(ttl) + reqOff(ttlOff) > REQ_LIMIT || kb(mode, ttl) + kbOff(ttlOff) > DATA_LIMIT_KB) && ttlOff < 240) ttlOff = Math.ceil(ttlOff * 1.25);
  // 5分足はまとめて取れない（1銘柄ずつ約20KB）。使うときは、通信量の上限と1日の回数の上限に収まるまで更新間隔を延ばす
  let ttl5 = Math.max(5, ttl);
  const r5 = (t) => (use5m ? Math.min(displays, (n * LIVE) / t) : 0);
  const reqs = reqAt(ttl) + reqOff(ttlOff);
  while (use5m && (kb(mode, ttl) + r5(ttl5) * INTRADAY_KB > DATA_LIMIT_KB || reqs + r5(ttl5) > REQ_LIMIT) && ttl5 < LIVE) ttl5 = Math.ceil(ttl5 * 1.25);
  // それでも収まらない（銘柄が多い）ときは、5分足を取る回数に1日の上限を設ける（超えたら保存済みの5分足で表示）
  const cap5 = use5m ? Math.max(0, Math.floor(Math.min((DATA_LIMIT_KB - kb(mode, ttl) - kbOff(ttlOff)) / INTRADAY_KB, REQ_LIMIT - reqs))) : 0;
  const n5 = Math.min(r5(ttl5), cap5);
  return { ttlMin: ttl, ttlOffMin: ttlOff, off, ttl5Min: ttl5, cap5, use5m, skip, openMode: mode, fullDays: FULL_DAYS, estKB: Math.round(kb(mode, ttl) + kbOff(ttlOff) + n5 * INTRADAY_KB) };
}
let planMemo = null;
function currentPlan() {
  const key = `${planCodes().length}|${settings.interval}|${uses5m()}|${mixOf(planCodes()).key}|${tickerOff()}`;
  if (!planMemo || planMemo.key !== key) planMemo = { key, plan: dataPlan() };
  return planMemo.plan;
}
const OPEN_LABEL = { exact: '正確（1銘柄ずつ）', '1m': '最初の1分の値', '5m': '最初の5分の値', '15m': '最初の15分の値', prev: '前日の終値で代用' };
function applyData() {
  const plan = currentPlan();
  renderPlan(plan);
  D.configure({
    demo: DEMO, ttlMs: plan.ttlMin * 60e3,
    ttlOffMs: plan.ttlOffMin * 60e3,
    // 東証・米国の取引時間（データが動いている時間）か。そうでなければ、夜間も動く銘柄は ttlOff ごとに更新する
    coreLive: (now) => { const ms = planMarkets(); return (ms.includes('JP') && M.dataLive(now, 'JP')) || (ms.includes('US') && M.dataLive(now, 'US')); },
    approxOpen: plan.openMode !== 'exact',
    openMode: plan.openMode,
    fullDays: plan.fullDays,
    keepDaily: 490 + Math.max(0, ...settings.ta.ma['1d'].filter((_, i) => settings.ta.maOn[i])), // 「2年」（490本）＋表示している移動平均の期間
    ttl5Ms: plan.ttl5Min * 60e3,
    cap5: plan.cap5,
    // 取引時間中にまとめて取得する範囲：2分（データの有効時間）以内に表示する銘柄の数＋1
    liveAhead: Math.min(20, Math.ceil((plan.ttlMin * 60) / settings.interval) + 1),
    // まとめて取得の対象：この先表示される20銘柄（表示中の銘柄を含む）
    // 自動切替を「停止」にしているときは、表示中の銘柄だけ（次の銘柄は出さないので先に取らない）
    upcoming: () => [st.code, ...(settings.offHours === 'off' ? [] : upcomingFrom(20))].filter(Boolean),
    tickerCodes: feedCodes,
    alertCodes: () => list.filter((x) => x.alertOn && x.alertPrice).map((x) => x.code),
  });
  updateTicker();
}
// 通信状況画面の「決まり」に、今の計画を表示する
function renderPlan(plan) {
  const set = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
  const t = plan.ttlMin < 10 ? Math.round(plan.ttlMin * 10) / 10 : Math.round(plan.ttlMin);
  set('specLive', `取引時間中、同じ銘柄は約${t}分ごとに最新化${plan.off ? `（夜間など、日本・米国の取引時間外は約${Math.round(plan.ttlOffMin)}分ごと）` : ''}。ティッカーの銘柄も同じ間隔`);
  const n = planCodes().length;
  set('specOpen', plan.openMode === 'exact'
    ? `通信する銘柄が${n}銘柄（${EXACT_OPEN_MAX}銘柄以下）なので、当日の始値は1銘柄ずつ正確な値を取得します（1日10銘柄まで。取引開始直後と、それを超えた分は最初の1分の値で近似し、約1か月後に正確な値に直します）`
    : `通信する銘柄が${n}銘柄で${EXACT_OPEN_MAX}銘柄を超えているので、通信量を抑えるため、当日の始値は「${OPEN_LABEL[plan.openMode]}」で近似しています（約1か月後に正確な値に直します）`);
}
function rebuildCharts() {
  const c = themeColors();
  stages.forEach((s) => s.build(settings.ind, c));
}

/* ---------------- 巡回 ----------------
   自動切替で表示する銘柄（activeCodes）は「銘柄表示設定」で決まる：
   全銘柄表示・順番ランダム・日本株のみ・米国株のみ・指数のみ（どれも表示対象ONの銘柄から）、
   お気に入り1〜12（お気に入りに登録した銘柄。表示対象のON/OFFに関係なく表示）。
   並ぶ順番は「順番設定」で決まる（orderCodes）。
   通信の計画・裏での取り込みも、この銘柄だけを対象にする（表示しない銘柄のために通信しない）。 */
const VIEW_LABEL = { all: '全銘柄表示', random: '順番ランダム', jp: '日本株のみ', us: '米国株のみ', idx: '指数のみ' };
const viewLabel = (m) => VIEW_LABEL[m] || `お気に入り${m.slice(3)}`;
const favCodes = (n) => { const set = new Set(settings.favs[n - 1] || []); return list.filter((x) => set.has(x.code)).map((x) => x.code); };
let activeCache = { ver: -1, codes: [], pos: new Map() };
function activeCodes() {
  if (activeCache.ver === listVer) return activeCache.codes;
  const mode = settings.viewMode;
  let codes;
  if (mode.startsWith('fav')) codes = favCodes(Number(mode.slice(3)));
  else {
    let en = list.filter((x) => x.enabled);
    if (mode === 'jp') en = en.filter((x) => !isUS(x.code) && !isIndex(x.code));
    else if (mode === 'us') en = en.filter((x) => isUS(x.code));
    else if (mode === 'idx') en = en.filter((x) => isIndex(x.code));
    codes = en.map((x) => x.code);
  }
  const base = codes;
  // 順番ランダム：一巡の間は同じ並び（設定画面を閉じるたびに混ぜ直さない）。一巡したら混ぜ直す（go）
  codes = mode === 'random' ? randomOrder(codes, st.randomSeed, st.randomAvoid) : orderCodes(codes);
  activeCache = { ver: listVer, codes, base, pos: new Map(codes.map((c, i) => [c, i])) };
  return codes;
}
// 上部ティッカーに出す銘柄（選んでいる表示パターンのうち、指数と、登録銘柄にあるもの）
let tkCache = { key: '', codes: [] };
function tickerCodes() {
  const pat = settings.tk.pos !== 'off' ? tkPattern() : []; // 非表示のときは表示も通信もしない
  const key = `${listVer}|${settings.tk.pos !== 'off'}|${settings.tk.pat}|${pat.join(',')}`;
  if (tkCache.key !== key) {
    const have = new Set(list.map((x) => x.code));
    tkCache = { key, codes: pat.filter((c) => freeIdx(c) || have.has(c)) };
  }
  return tkCache.codes;
}
// 指数ボードに出す銘柄（指数と、登録銘柄にあるもの）。OFF のときは表示も通信もしない
let bdCache = { key: '', codes: [] };
function boardCodes() {
  const b = settings.board;
  const key = `${listVer}|${b.on}|${b.codes.join(',')}`;
  if (bdCache.key !== key) {
    const have = new Set(list.map((x) => x.code));
    bdCache = { key, codes: b.on ? b.codes.filter((c) => freeIdx(c) || have.has(c)) : [] };
  }
  return bdCache.codes;
}
// まとめて取得に相乗りさせる銘柄：上部ティッカー＋指数ボード（重なる銘柄は1回だけ）
let feedCache = { key: '', codes: [] };
function feedCodes() {
  const t = tickerCodes(), b = boardCodes();
  const key = `${tkCache.key}|${bdCache.key}`;
  if (feedCache.key !== key) feedCache = { key, codes: [...new Set([...t, ...b])] };
  return feedCache.codes;
}
// 通信の計画を立てる銘柄：自動切替の銘柄＋上部ティッカー・指数ボードの銘柄（同じ配列を返すので、計算結果を覚えておける）
let planCache = { key: '', codes: [] };
function planCodes() {
  const a = activeCodes(), t = feedCodes();
  const key = `${listVer}|${feedCache.key}`;
  if (planCache.key !== key || planCache.a !== a) {
    const set = new Set(a);
    planCache = { key, a, codes: t.some((c) => !set.has(c)) ? [...a, ...t.filter((c) => !set.has(c))] : a };
  }
  return planCache.codes;
}
const tickerOff = () => feedCodes().some((c) => { const m = marketOf(c); return m !== 'JP' && m !== 'US'; });
const planMarketsMemo = new WeakMap();
function planMarkets() {
  const codes = planCodes();
  if (!planMarketsMemo.has(codes)) planMarketsMemo.set(codes, [...new Set(codes.map((c) => marketOf(c)))]);
  return planMarketsMemo.get(codes);
}

/* ---------------- 順番設定（自動切替の順番） ----------------
   登録順・種類別・名前順・コード順・全銘柄シャッフル・値上がり率順・値下がり率順・アラート優先。
   登録銘柄一覧の並びそのものは変えない。 */
// ボタンの下に出す短い名前（ボタンの幅を広げない）
const ORDER_SHORT = { shuffle: 'シャッフル', up: '値上がり順', down: '値下がり順' };
const ORDER_LABEL = { manual: '登録順', type: '種類別', name: '名前順', code: 'コード順', shuffle: '全銘柄シャッフル', up: '値上がり率順', down: '値下がり率順', alert: 'アラート優先' };
function seedHash(s, seed) { let h = (2166136261 ^ seed) >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function shuffled(codes, seed) {
  const key = new Map(codes.map((c) => [c, seedHash(c, seed)]));
  return [...codes].sort((a, b) => key.get(a) - key.get(b));
}
// 順番ランダムの一巡の並び（先頭が前の一巡の最後と同じ銘柄なら、2番目と入れ替える）
function randomOrder(codes, seed, avoid) {
  const o = shuffled(codes, seed);
  if (avoid && o.length > 1 && o[0] === avoid) [o[0], o[1]] = [o[1], o[0]];
  return o;
}
// 順番ランダムで、今の一巡の最後の銘柄を表示しているか
function randomAtEnd() {
  if (settings.viewMode !== 'random') return false;
  const codes = activeCodes();
  return codes.length > 1 && activeCache.pos.get(st.code) === codes.length - 1;
}
// 次の一巡に進む（待ち時間なし：並びは前もって決めてあり、先読みも済んでいる）
function nextRandomCycle() {
  const last = activeCodes().at(-1);
  st.randomSeed = st.randomNext;
  st.randomNext = 1 + Math.floor(Math.random() * 2 ** 30);
  st.randomAvoid = last;
  listVer++;
}
const jaCollator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
function orderCodes(codes) {
  const o = settings.order;
  if (o === 'manual' || codes.length < 2) return codes;
  if (o === 'shuffle') return shuffled(codes, settings.shuffleSeed);
  const idx = new Map(codes.map((c, i) => [c, i]));
  const item = new Map(list.map((x) => [x.code, x]));
  const byIdx = (a, b) => idx.get(a) - idx.get(b);
  const out = [...codes];
  if (o === 'type') {
    const rank = new Map(CATEGORY_ORDER.map((k, i) => [k, i]));
    out.sort((a, b) => rank.get(categoryOf(a)) - rank.get(categoryOf(b)) || byIdx(a, b));
  } else if (o === 'name') {
    const rd = new Map(codes.map((c) => [c, readingOf(c, item.get(c)?.name)]));
    out.sort((a, b) => jaCollator.compare(rd.get(a), rd.get(b)) || byIdx(a, b));
  } else if (o === 'code') {
    // 日本株（数字のコード）→ 米国株・指数（英字）の順
    out.sort((a, b) => jaCollator.compare(a, b));
  } else if (o === 'up' || o === 'down') {
    const pct = (c) => quotes[c]?.pct;
    out.sort((a, b) => {
      const pa = pct(a), pb = pct(b);
      if (pa == null) return pb == null ? byIdx(a, b) : 1; // データの無い銘柄は最後
      if (pb == null) return -1;
      return (o === 'up' ? pb - pa : pa - pb) || byIdx(a, b);
    });
  } else if (o === 'alert') {
    out.sort((a, b) => (item.get(b)?.alertOn ? 1 : 0) - (item.get(a)?.alertOn ? 1 : 0) || byIdx(a, b));
  }
  return out;
}
function neighbor(delta, from = st.code) {
  const codes = activeCodes();
  const n = codes.length;
  if (!n) return null;
  let i = activeCache.pos.get(from);
  if (i == null) i = delta > 0 ? -1 : 0;
  return codes[(((i + delta) % n) + n) % n];
}
// 次に表示する銘柄から n 件
function upcomingFrom(n) {
  if (settings.viewMode === 'random') {
    // 順番ランダム：今の一巡の残り → 次の一巡の並び（前もって決めてある）の順
    const codes = activeCodes();
    const i = activeCache.pos.get(st.code) ?? -1;
    const out = codes.slice(i + 1, i + 1 + n);
    if (out.length < n && codes.length > 1) {
      for (const c of randomOrder(activeCache.base, st.randomNext, codes.at(-1))) {
        if (out.length >= n) break;
        if (c !== st.code && !out.includes(c)) out.push(c);
      }
    }
    return out;
  }
  const out = [];
  let code = st.code;
  for (let i = 0; i < n; i++) {
    code = neighbor(1, code);
    if (!code || code === st.code || out.includes(code)) break;
    out.push(code);
  }
  return out;
}
const userIsTouching = () => Date.now() < st.touchUntil;
// 次に表示する銘柄（順番ランダムでは、一巡の終わりの次は次の一巡の先頭）
const nextCode = () => (settings.viewMode === 'random' ? upcomingFrom(1)[0] ?? neighbor(1) : neighbor(1));
// 自動切替で表示する銘柄の数（通信の計画もこの数で立てる）
function enabledCount() { return activeCodes().length; }
const marketOf = marketOfCode;
// 価格を小数2桁で扱うもの（米国株・指数・為替）
const dec2 = (code) => isUS(code) || isIndex(code);
const marketsMemo = new WeakMap();
function marketsInList() {
  const codes = activeCodes();
  if (!marketsMemo.has(codes)) marketsMemo.set(codes, [...new Set(codes.map((c) => marketOf(c)))]);
  return marketsMemo.get(codes);
}
function posText(code) {
  const codes = activeCodes();
  const i = activeCache.pos.get(code);
  const head = settings.viewMode === 'all' ? '' : `${viewLabel(settings.viewMode)}　`;
  return i != null ? `${head}${i + 1} / ${codes.length}` : '切替対象外';
}

function showEmpty(empty) {
  const all = settings.viewMode === 'all';
  $('emptyMain').textContent = all ? '表示対象の銘柄がありません。' : `「${viewLabel(settings.viewMode)}」に当てはまる銘柄がありません。`;
  $('emptySub').textContent = all ? '右上のメニュー（≡）から銘柄を登録し、「表示対象」をONにしてください。' : '右上のメニュー（≡）→「銘柄表示設定」で、表示する銘柄を選び直してください。';
  $('emptyMsg').hidden = !empty;
  $('monitor').classList.toggle('is-empty', empty);
}

// 銘柄を表示。キャッシュがあれば非表示レイヤーに描画→即切替、その後必要なら最新データ取得。
// peek：保存済みのデータがあれば、それを出すだけで通信しない（個別株の読み上げ中の表示）
// keep：拡大・スクロールの位置を変えずに新しい値だけ入れる（自動切替を止めている間の更新）
async function show(code, { nav = false, force = false, retry = false, auto = false, peek = false, keep = false } = {}) {
  const item = list.find((x) => x.code === code);
  if (!item) { boardOff(); showEmpty(true); return; }
  showEmpty(false);
  if (!retry) st.retry = null;
  const seq = ++st.seq;
  st.code = code;
  persistState();
  const tfs = neededTfs();
  const cur = stages[front];
  const isSame = cur.code === code;

  const cached = await D.cachedSet(code, tfs);
  if (seq !== st.seq) return;
  const hasCache = tfs.some((tf) => cached[tf]);
  // 自動切替で、まだデータが無く今日の取り込み枠も使い切った銘柄は飛ばす（「データ未取得」の画面を出さない）
  // 自動切替で、まだデータの無い銘柄は飛ばす（10年分の取り込みは裏で15秒に1件ずつ行う）。
  // 表示のたびに取り込むと、切り替えが速いとき（5秒など）に通信が集中するため。
  // 全銘柄にデータが無いとき（初めて開いたとき）だけは表示し、裏と同じゆっくりした順番で取り込む
  if (auto && !hasCache && (st.skips = (st.skips || 0) + 1) < Math.min(enabledCount(), 50)) { go(1, false, true, true); return; }
  st.skips = 0;
  if (!isSame) await present(item, cached, seq, !hasCache); // 未取得なら銘柄名と「読込中」を先に表示
  if (seq === st.seq) boardOff(); // 同じ銘柄のまま（入れ替えなし）のときも、閉じかけの指数ボードを消す
  if (peek && hasCache) { updateStatus(); return; }

  if (nav) { await new Promise((r) => setTimeout(r, NAV_FETCH_DELAY)); if (seq !== st.seq) return; }

  setLoading(true);
  const res = await D.loadSet(code, tfs, {
    force,
    prio: auto && !hasCache ? D.PRIO.warm : D.PRIO.show,
    // 片方のチャートが届いた時点で先に表示する
    onEntry: (partial) => {
      if (seq === st.seq && stages[front].code === code) render(stages[front], item, partial, keep || userIsTouching(), true);
    },
  });
  setLoading(false);
  if (seq !== st.seq) return;
  st.lastError = res.error;
  if ((res.fetched && res.changed) || !hasCache) {
    const onFront = stages[front].code === code;
    if (onFront) render(stages[front], item, res.entries, (keep && isSame) || userIsTouching());
    else await present(item, res.entries, seq, false);
  }
  updateStatus();
  // 一部のチャートが取れなかったときは、巡回を待たずに少し後で再挑戦
  if (res.error && !res.error.quiet && !(st.retry?.code === code && st.retry.n >= 3)) {
    const n = st.retry?.code === code ? st.retry.n + 1 : 1;
    st.retry = { code, n };
    setTimeout(() => { if (st.code === code && seq === st.seq) show(code, { retry: true }); }, 6000 * n);
  } else if (!res.error) {
    st.retry = null;
  }
}

function render(stage, item, entries, keepRange, loading = false) {
  stage.render(item, entries, settings, { pos: posText(item.code), keepRange, loading, status: quoteStatus(item.code, entries.quote) });
}

/* ---------------- 前日比の表示の状態 ----------------
   ・pending（「−」）：その銘柄の取引日の取引が始まったのに、まだ今日のデータが届いていない（東証は約20分遅れ）。
     日本株・米国株・指数が対象。為替・先物・暗号資産（ほぼ24時間動くもの）は対象外（取引時間の種類で決まる）。
   ・special（「特」）：日本株で、9:30を過ぎてから取得したのに今日の取引がまだ無く、ほかの日本株には今日の取引がある
     （特別買い気配・特別売り気配、または売買停止の可能性）。今日の株価が届いたら、ふつうの前日比に戻る。
   ・limit（「高」「安」）：日本株で、現在値が値幅制限の上限・下限（ストップ高・ストップ安）。 */
let tradedCache = { at: 0, set: new Set() };
function jpTradedToday(now) {
  if (now - tradedCache.at < 5000) return tradedCache.set;
  const set = new Set();
  for (const [code, q] of Object.entries(quotes)) {
    if (q?.time && marketOf(code) === 'JP' && !isIndex(code) && !M.awaitingToday('JP', q.time, now) && M.dayKey(q.time * 1000) === M.dayKey(now)) set.add(code);
  }
  tradedCache = { at: now, set };
  return set;
}
function quoteStatus(code, q, now = Date.now()) {
  if (!q || q.price == null) return null;
  const m = marketOf(code);
  const jpStock = m === 'JP' && !isIndex(code);
  if (M.awaitingToday(m, q.time, now)) {
    if (jpStock) {
      const ready = M.jpOpenToday(now) + 30 * 60e3; // 9:30（データは約20分遅れなので、9:10ごろまでの取引が届いているはず）
      const traded = jpTradedToday(now);
      const others = traded.size - (traded.has(code) ? 1 : 0);
      if (now >= ready && (q.fetchedAt || 0) >= ready && others > 0) return { state: 'special' };
    }
    return { state: 'pending' };
  }
  let limit = null;
  if (jpStock && q.chg != null) {
    const prev = q.price - q.chg;
    if (prev > 0) {
      const w = M.jpLimitWidth(prev);
      if (q.price >= prev + w - 1e-6) limit = 'high';
      else if (q.price <= prev - w + 1e-6) limit = 'low';
    }
  }
  return { state: 'ok', limit };
}

async function present(item, entries, seq, loading = false) {
  const back = stages[1 - front];
  render(back, item, entries, false, loading);
  await frames(2); // 非表示レイヤーで描画完了を待ってから切替
  if (seq !== st.seq) return;
  back.root.classList.add('active');
  stages[front].root.classList.remove('active');
  boardOff(); // 閉じかけの指数ボードは、銘柄の画面が入れ替わるのと同じ瞬間に消す
  back.fitTitle();
  front = 1 - front;
  if (settings.tk.sync) tickerNext(); // メイン画面の切り替えと同時に、ティッカーも次の項目へ
  updateStatus();
}

// skip：データの無い銘柄を飛ばして次へ進むとき（表示した枚数に数えず、指数ボードも出さない）
function go(delta, nav = true, auto = false, skip = false) {
  // 読み上げの間は、自動の切り替え（データの無い銘柄を飛ばす など）をしない（指数ボードを出したままにする）
  if (auto && st.reading) return;
  // 指数ボード：表示中なら閉じて、次へ＝その次の銘柄、前へ＝ボードの前に出ていた銘柄。
  // ボードは、次の銘柄の画面が描き終わって入れ替わるのと同時に消す（ボードの前の銘柄が一瞬見えないように）
  if (bd.shown) {
    hideBoard(true);
    if (delta < 0 && st.code && activeCodes().length) {
      resetCountdown();
      if (stages[front].code === st.code) { boardOff(); updateStatus(); } else show(st.code, { nav, auto });
      renderCountdown();
      return;
    }
  } else if (delta > 0 && !skip && enabledCount() > 0 && boardDue()) {
    showBoard();
    resetCountdown();
    renderCountdown();
    return;
  }
  if (delta > 0 && !skip) bd.count++;
  // 順番ランダム：全部表示したら、混ぜ直して次の一巡の先頭へ
  const wrapRandom = delta > 0 && randomAtEnd();
  if (wrapRandom) nextRandomCycle();
  let code = wrapRandom ? activeCodes()[0] : neighbor(delta);
  if (delta > 0 && (settings.order === 'up' || settings.order === 'down') && code && activeCache.pos.get(code) === 0 && settings.viewMode !== 'random') {
    listVer++; // 一巡したので、最新の前日比で並べ直して先頭から
    code = activeCodes()[0];
  }
  resetCountdown();
  if (!code) { boardOff(); showEmpty(true); renderCountdown(); return; }
  show(code, { nav, auto });
  renderCountdown();
}

// 今の画面を出しておく秒数（指数ボードは別枠の秒数）
const curSec = () => (bd.shown ? settings.board.sec : settings.interval);
function resetCountdown() {
  st.remaining = curSec();
  // 先読みのタイミングに0〜3秒のばらつきを入れる（毎回同じリズムの機械的な通信にしない）
  const baseLead = Math.min(PREFETCH_SEC, curSec() - 2);
  st.lead = Math.max(1, baseLead - Math.floor(Math.random() * Math.min(4, baseLead)));
}
async function prefetch(code) {
  if (!code || st.prefetching === code) return;
  st.prefetching = code;
  try {
    // まだデータの無い銘柄の10年分は、裏の取り込みと同じゆっくりした順番で（通信を集中させない）
    const tfs = neededTfs();
    const has = Object.values(await D.cachedSet(code, tfs)).some((e) => e?.bars?.length);
    const r = await D.loadSet(code, tfs, { prio: has ? D.PRIO.prefetch : D.PRIO.warm });
    if (r.error && !r.error.quiet) st.lastError = r.error;
  } finally {
    st.prefetching = null;
  }
}

const CD_TEXTS = ['設定中', '一時停止中', '操作中', '待機中', '読み上げ中']; // 「残り〇秒」の場所に出る文字（幅をそろえるのに使う）
const CD_OFFHOURS = '時間外停止', CD_OFF = '切替停止中';
// 設定の「自動切替」（全日／市場時間だけ／停止）で、今は止めているか
function switchOff(now) {
  if (settings.offHours === 'off') return CD_OFF;
  return settings.offHours === 'stop' && !marketsInList().some((m) => M.marketPhase(now, m).open) ? CD_OFFHOURS : null;
}
function pauseReason(now) {
  if (st.settingsOpen) return '設定中';
  if (st.reading) return '読み上げ中'; // 読み上げの間は指数ボードを出したまま（boardForVoice）
  if (st.paused) return '一時停止中';
  if (now < st.touchUntil) return '操作中';
  const off = switchOff(now);
  if (off) return off;
  if (resting()) return '待機中';
  return null;
}

/* 1日の通信上限に達した日でも、後場の始まりと引け後の2回だけ株価を更新する（20銘柄で1回の別枠）。
   1分ごとに時間帯を確認し、その日その時間帯で1回だけ行う。途中で止まっても続きから再開する。 */
const EMERG_KEY = 'tm.emerg.v1';
let emergBusy = false, emergCheckedAt = 0;
function emergencyTick(now) {
  if (emergBusy || now - emergCheckedAt < 60e3 || DEMO) return;
  emergCheckedAt = now;
  if (!D.budgetStatus().over || !D.amLeader() || D.isOffline()) return;
  const done = load(EMERG_KEY, []) || [];
  const slot = M.emergencySlots(now).find((s) => !done.includes(s.id));
  if (!slot) return;
  const codes = activeCodes().filter((c) => (slot.market === 'US' ? marketOf(c) === 'US' : marketOf(c) !== 'US'));
  emergBusy = true;
  D.emergencyRefresh(codes, slot.since).then((ok) => {
    if (ok) save(EMERG_KEY, [...done, slot.id].slice(-20));
    if (ok && st.code && !st.settingsOpen) show(st.code); // 表示中の銘柄に新しい値を出す
  }).catch(() => {}).finally(() => { emergBusy = false; });
}

/* 市場が開いた・閉じたときに音で知らせる（日本：前場・後場、米国：取引開始・終了。音色は日本と米国、開始と終了でそれぞれ別）。
   通信は一切しない（端末の時計と休場日の表だけで判断）。同じできごとでは1回だけ。通信役のタブだけが鳴らす。
   株価アラートが鳴っているときは、そちらを優先して鳴らさない。 */
const CHIME_KEY = 'tm.chime.v1';
const BELL_ON = { jp: 'chimeJP', us: 'chimeUS', jpClose: 'closeJP', usClose: 'closeUS' };
function chimeTick(now) {
  const evs = [...M.marketOpenEvents(now), ...M.marketCloseEvents(now)];
  if (!evs.length || !D.amLeader()) return;
  const done = load(CHIME_KEY, []) || [];
  const ev = evs.find((e) => !done.includes(e.id));
  if (!ev) return;
  if (settings[BELL_ON[ev.kind]] && !muted() && (isVoicePlaying() || isSpeaking())) return; // 読み上げの声と重ねない（文の切れ目・読み終わりで鳴らす。2分以内）
  save(CHIME_KEY, [...done, ev.id].slice(-20));
  if (!settings[BELL_ON[ev.kind]] || muted()) return;
  if (alarmPlaying() && alarmKind() === 'alert') return;
  if (!spkActive) takeSound('bell');
  playAlarm(ev.kind.endsWith('Close') ? settings.closeSec : settings.chimeSec, ev.kind);
  toast(ev.label);
}

/* 市場の終了後の読み上げ（前場のあとは 12:00、大引けのあとは 16:00 に、各1日1回）
   ・控えめなチャイムのあと、日経平均の終値・前日比と、TOPIX（連動ETF 1306 で代用）の前日比を読む
   ・Yahoo の東証データは約20分遅れなので、11:52・15:52 から引けの値を用意する。まず保存済みのデータを見て（通信しない）、
     まだ引けの値になっていなければ、2分おきに日経平均・1306 だけを、まとめて1回で取りに行く
   ・12:00・16:00 になったら読む（そのときアプリを開いていなかったら、12:10・16:10 までに開けば読む）。
     引けの値がそろわない銘柄は、そろうのを待ち、12:10・16:10 になっても無ければ読まない
   ・通信役のタブだけが読む。株価アラートが鳴っている間は、止まるのを待つ */
const VOICE_KEY = 'tm.voice.v1';
const VOICE_PREP = 22 * 60e3;   // 終わりの22分後（11:52・15:52）から引けの値を用意する
const VOICE_AT = 30 * 60e3;     // 終わりの30分後（12:00・16:00）に読む
const VOICE_UNTIL = 40 * 60e3;  // 終わりの40分後（12:10・16:10）まで待つ
const VOICE_FETCH_EVERY = 2 * 60e3;
const VOICE_CHECK_EVERY = 15e3; // 読む時刻を過ぎて値がそろっていないとき、保存済みのデータを見直す間隔
let voiceBusy = false, voiceFetchAt = 0, voiceCheckAt = 0;
function voiceSession(now) {
  for (const which of ['am', 'pm']) {
    const end = M.jpSessionEnd(now, which);
    if (end && now >= end + VOICE_PREP && now < end + VOICE_UNTIL) return { which, end, id: `${which}|${M.dayKey(now)}` };
  }
  return null;
}
// 引けの値か：データの時刻が終わりの90秒前以降 ／ 終わりから25分以上たってから取った今日のデータ（約20分遅れのため）
function closeReady(q, end) {
  if (!q || q.price == null) return false;
  const t = (q.time || 0) * 1000;
  if (t >= end - 90e3) return true;
  return q.fetchedAt >= end + M.SETTLE_MS && M.dayKey(t) === M.dayKey(end); // 日足の時刻（その日の朝）しか無いデータ
}
async function voiceQuotes(end, codes, fetch) {
  const out = {};
  for (const c of codes) out[c] = await D.peekQuote(c);
  const need = codes.filter((c) => !closeReady(out[c], end));
  if (need.length && fetch) {
    try { await within(D.refreshNow(need, 60e3)); } catch { /* 次の機会に */ } // そろっていない銘柄を、まとめて1回で
    for (const c of need) out[c] = await D.peekQuote(c);
  }
  return out;
}
// 通信の順番待ちなどで長くかかっても、読み上げの時刻を逃さないように、待つ時間に上限を付ける（届いた値は次の確認で使う）
const within = (p, ms = 45e3) => Promise.race([p, new Promise((res) => setTimeout(res, ms))]);
const voiceCodes = () => settings.voiceJPIdx.slice();
const usVoiceCodes = () => settings.voiceUSIdx.slice();
// 読む値：日経平均（値・前日比・前日比率）と、ほかの指数（前日比率）
const jpVoiceItems = (q) => ({ n225: q['^N225'] || null, idx: voiceIdx(q, VOICE_JP_IDX, '^N225') });
const usVoiceItems = (q) => ({ dow: q['^DJI'] || null, idx: voiceIdx(q, VOICE_US_IDX, '^DJI') });
function voiceIdx(q, all, head) { return all.map(([c]) => c).filter((c) => c !== head && q[c]).map((c) => ({ code: c, q: q[c] })); }
async function voiceTick(now) {
  if (voiceBusy || spkActive || !settings.voiceOn) return; // 端末に音声合成が無くても、用意した音声で読む
  const ses = voiceSession(now);
  if (!ses || !settings[ses.which === 'am' ? 'voiceAM' : 'voicePM'] || !D.amLeader()) return;
  const due = now >= ses.end + VOICE_AT; // 読む時刻（12:00・16:00）を過ぎたか
  const fetch = now - voiceFetchAt >= VOICE_FETCH_EVERY;
  // 読む時刻の前は、2分おきの用意だけ。過ぎてからは、そろうまで15秒おきに見直す（毎秒は見ない）
  if (!due ? !fetch : !fetch && now - voiceCheckAt < VOICE_CHECK_EVERY) return;
  const done = load(VOICE_KEY, []) || [];
  if (done.includes(ses.id)) return;
  if (muted()) { if (due) skipVoice(ses.id); return; }
  const codes = voiceCodes();
  if (!codes.length) return;
  voiceBusy = true;
  voiceCheckAt = now;
  try {
    if (fetch) voiceFetchAt = now;
    const q = await voiceQuotes(ses.end, codes, fetch);
    if (!due) return; // 12:00・16:00 まで待つ（値は用意できた）
    const last = now + 60e3 >= ses.end + VOICE_UNTIL; // この回の最後の確認
    const ready = codes.filter((c) => closeReady(q[c], ses.end));
    if (ready.length < codes.length && !last) return; // まだそろっていない（次の確認で）
    if (muted() || (alarmPlaying() && alarmKind() === 'alert')) return; // 株価アラートが止まってから（用意の間に、音も止める画面オフになったら読まない）
    save(VOICE_KEY, [...(load(VOICE_KEY, []) || []), ses.id].slice(-20));
    if (!ready.length) return; // 時間内にそろわなかった回は読まない
    await announce(ses.which, jpVoiceItems(Object.fromEntries(ready.map((c) => [c, q[c]]))));
  } finally { voiceBusy = false; }
}
/* 読み上げの間は、指数ボード（ON のとき）を出したままにし、自動切替を止める。読み終わったら次の銘柄へ。
   設定画面を開いているとき（試聴など）は、ボードが見えないので出さない */
function boardForVoice() {
  if (!settings.board.on || !boardCodes().length || st.settingsOpen || enabledCount() === 0) return false;
  st.reading = true;
  if (!bd.shown) showBoard();
  D.refreshTicker(); // 更新の時期が来ている指数があれば、まとめて1回で最新に（来ていなければ通信しない）
  renderCountdown();
  return true;
}
function releaseBoardForVoice() {
  st.reading = false;
  // いつもの株価・チャート画面へ（自動切替を止めているときは、元の銘柄に戻る）
  if (bd.shown && !st.settingsOpen) go(st.paused || switchOff(Date.now()) ? -1 : 1, false, true);
  else { resetCountdown(); renderCountdown(); }
}
// v：{ n225, idx }（jpVoiceItems）
async function announce(which, v) {
  if (!closeSentences(which, v).length) return null; // 読む値が無い
  const hold = boardForVoice();
  try { return await announceNow(which, v); } finally { if (hold) releaseBoardForVoice(); }
}
async function announceNow(which, items) {
  const lines = closeSentences(which, items);
  if (!lines.length) return null; // 読む値が無い
  // ふつうは、用意した声の部品をつないで、チャイムと一緒に音声として再生する（マナーモードや、日本語の声が無い端末でも鳴る）
  takeSound('voice');
  const v = await playVoice(voicePlan(which, items));
  if (v.ok) return true;
  if (v.error === 'stopped') return false;
  if (v.error === 'not-allowed') { toast('ブラウザが音の再生を止めました。画面に一度触れてから、もう一度お試しください'); return false; }
  // 部品を読めなかったとき（通信が切れている など）だけ、端末の音声合成で読む
  playAlarm(1, 'speech'); // 控えめなチャイム（1回）
  await new Promise((r) => setTimeout(r, 1900));
  if (muted() || (alarmPlaying() && alarmKind() === 'alert')) return false;
  const r = await speak(lines);
  if (!r.ok && r.error !== 'stopped') toast(speechErrorText(r.error)); // 声が出せなかったときは、理由を画面に出す
  return r.ok;
}
// 用意した声で読み、読めないとき（部品が無い・通信が切れている など）だけ端末の音声合成で読む。chime：先に控えめなチャイム（true）か、その日だけのチャイム
async function sayPlan(plan, lines, { chime = true } = {}) {
  takeSound('voice');
  const v = plan ? await playVoice(plan, { chime }) : { ok: false, error: 'unavailable' };
  if (v.ok) return true;
  if (v.error === 'stopped') return false;
  if (v.error === 'not-allowed') { toast('ブラウザが音の再生を止めました。画面に一度触れてから、もう一度お試しください'); return false; }
  if (!lines.length) return false;
  if (chime && chime !== true) { // その日だけのチャイム
    if ((await playVoice([], { chime })).error === 'stopped') return false;
  }
  else if (chime) {
    playAlarm(1, 'speech');
    await new Promise((r) => setTimeout(r, 1900));
    if (muted() || (alarmPlaying() && alarmKind() === 'alert')) return false;
  }
  const r = await speak(lines);
  if (!r.ok && r.error !== 'stopped') toast(speechErrorText(r.error));
  return r.ok || r.error !== 'stopped';
}

/* 今日の日付と、米国市場の結果の読み上げ（日本の取引日と、平日の祝日の朝 8:30 に1回。8:50 までに開けば読む）
   ・「本日12月30日、水曜日です。前回のアメリカ市場は、…」。日付・曜日は日本時間
   ・直近の米国市場の取引日の結果を読む（金曜の結果は月曜の朝。米国が休みだった翌朝も、その前の取引日の結果を読む）
   ・祝日・記念日で、お知らせが ON なら、その日のチャイムにして、祝日のひとこと → 米国市場 の順に1回の再生で読む（別々に鳴らさないので重ならない）。
     「本日11月3日、火曜日、文化の日です。〜」と日付にまとめ、日にちを2回続けて言わない
   ・選んだ指数を読む：NYダウ（値・前日比・前日比率）、ほか（S&P500・ナスダック・SOX・VIX など）は前日比率。
     値はティッカー・指数ボードと共有の保存データ。登録していない指数も読める
   ・8:20 から、保存済みのデータが引けの値になっていなければ、まとめて1回で取りに行く（2分おき、最大3回）。
     まだデータの無い指数は、そのとき1回だけ10年分を取り込む（その後は、ほかの銘柄と同じく差分だけ） */
let usFetch = { id: null, at: 0, n: 0 };
function usReady(q, end) {
  if (!q || q.price == null) return false;
  const t = (q.time || 0) * 1000;
  if (t >= end - 5 * 60e3) return true;
  return (q.fetchedAt || 0) >= end + M.SETTLE_MS && t >= end - 8 * 3600e3; // 日足の時刻（その日の朝）しか無いデータ
}
async function usVoiceTick(now) {
  if (voiceBusy || spkActive || !settings.voiceOn || !settings.voiceUS) return;
  const US_VOICE = usVoiceCodes();
  if (!US_VOICE.length) return;
  const ses = usSlot(now);
  if (!ses || !D.amLeader()) return;
  if (usFetch.id !== ses.id) usFetch = { id: ses.id, at: 0, n: 0 };
  const due = now >= ses.at;
  const fetch = !DEMO && usFetch.n < 3 && now - usFetch.at >= VOICE_FETCH_EVERY;
  if (!due ? !fetch : !fetch && now - voiceCheckAt < VOICE_CHECK_EVERY) return;
  if ((load(VOICE_KEY, []) || []).includes(ses.id)) return;
  if (muted()) { if (due) { skipVoice(ses.id); skipVoice(`gr|${M.dayKey(now)}`); } return; }
  voiceBusy = true;
  voiceCheckAt = now;
  try {
    const q = {};
    for (const c of US_VOICE) q[c] = await D.peekQuote(c);
    const need = US_VOICE.filter((c) => !usReady(q[c], ses.end));
    if (need.length && fetch) {
      usFetch.at = now; usFetch.n++;
      try { await within(D.refreshNow(need, 60e3)); } catch { /* 次の機会に */ }
      for (const c of need) q[c] = await D.peekQuote(c);
    }
    if (!due) return;
    const ready = US_VOICE.filter((c) => usReady(q[c], ses.end));
    if (ready.length < US_VOICE.length && now + 60e3 < ses.until) return; // まだそろっていない（8:50 まで待つ）
    if (muted() || (alarmPlaying() && alarmKind() === 'alert')) return;
    save(VOICE_KEY, [...(load(VOICE_KEY, []) || []), ses.id, `gr|${M.dayKey(now)}`].slice(-20));
    // 時間内に値がそろわなかった日は、日付（と記念日）だけを読む
    const greet = settings.voiceHoli ? greetingToday(now) : null;
    if (greet) toast(greet.label);
    await announceUS(usVoiceItems(Object.fromEntries(ready.map((c) => [c, q[c]]))), { now, greet });
  } finally { voiceBusy = false; }
}
async function announceUS(v, { now = Date.now(), greet = null } = {}) {
  const p = M.jst(now);
  const body = voicePlanUS(v);
  const plan = body && morningPlan(datePlan(p, greet), body);
  const lines = [...dateText(p, greet), ...usSentences(v)];
  const hold = body?.length ? boardForVoice() : false;
  try { return await sayPlan(plan, lines, { chime: greet ? greet.chime() : morningChime() }); } finally { if (hold) releaseBoardForVoice(); }
}

/* 祝日・記念日と新年のお知らせ（通信しない。言葉・日付・チャイムは greeting.js）
   ・新年：1月1日の 0:00 ちょうどに1回だけ（0:03 までに開けば読む）。この日はほかのお知らせをしない
   ・祝日・記念日：朝 8:30（8:50 までに開けば読む）。米国市場も読む日は、日付と米国市場の読み上げ（usVoiceTick）に入れて一度に読む
   ・「祝日・記念日」を OFF にすると、新年も含めて鳴らさない */
const greetingToday = (now) => { const p = M.jst(now); return greetingOf(p.y, p.m, p.d); };
const dayStart = (now) => { const p = M.jst(now); return Date.UTC(p.y, p.m - 1, p.d) - 9 * 3600e3; };
function greetSlot(t) { // t の日のお知らせと、鳴らす時刻
  const g = greetingToday(t);
  if (!g) return null;
  const ny = g.key === 'newyear';
  const at = dayStart(t) + (ny ? 0 : 510 * 60e3);
  return { g, at, until: at + (ny ? 3 : 20) * 60e3 };
}
// 米国市場の読み上げと一緒に読むか
const greetWithUS = (now) => !!(settings.voiceUS && usVoiceCodes().length && usSlot(now));
// 米国市場を読む時間帯か（祝日・記念日のお知らせが ON なら、日本が休みの平日も、新しい結果があれば読む。元日を除く）
function usSlot(now) {
  const g = settings.voiceHoli ? greetingToday(now) : null;
  return M.usMorning(now, { holiday: !!g && g.key !== 'newyear' });
}
let greetPrep = null;
async function greetTick(now) {
  if (!settings.voiceOn || !settings.voiceHoli) return;
  // 1分前に、その日の声を読んでおく（新年は 0:00 ちょうどに鳴らすため）
  const next = greetSlot(now + 60e3);
  if (next && greetPrep !== next.g.id && now < next.at && D.amLeader()) { greetPrep = next.g.id; preloadVoice(greetWithUS(now) ? datePlan(M.jst(now), next.g).flat() : next.g.clips); }
  const s = greetSlot(now);
  if (!s || now < s.at || now >= s.until || !D.amLeader() || greetWithUS(now)) return;
  if (voiceBusy || spkActive || isVoicePlaying() || isSpeaking() || (alarmPlaying() && alarmKind() === 'alert')) return;
  const done = load(VOICE_KEY, []) || [];
  if (done.includes(s.g.id)) return;
  if (muted()) { skipVoice(s.g.id); return; }
  save(VOICE_KEY, [...done, s.g.id].slice(-20));
  voiceBusy = true;
  try { await sayGreeting(s.g); } finally { voiceBusy = false; }
}
function sayGreeting(g) {
  toast(g.label);
  return sayPlan(morningPlan([], g.clips), g.lines, { chime: g.chime() });
}
// 日経平均・米国市場の読み上げが、これから読む予定か（個別株の読み上げは、そのあとに回す）
function voicePending(now) {
  if (!settings.voiceOn) return false;
  const done = load(VOICE_KEY, []) || [];
  const ses = voiceSession(now);
  if (ses && settings[ses.which === 'am' ? 'voiceAM' : 'voicePM'] && voiceCodes().length && !done.includes(ses.id)) return true;
  const gr = settings.voiceHoli && !greetWithUS(now) ? greetSlot(now) : null;
  if (gr && now >= gr.at - 60e3 && now < gr.until && !done.includes(gr.g.id)) return true;
  const us = usSlot(now);
  return !!(us && settings.voiceUS && usVoiceCodes().length && now >= us.at - 60e3 && !done.includes(us.id));
}

/* 個別株の読み上げ（アラート設定の「個別株の読み上げ」で選んだ最大50銘柄。初期は 16:00、日本市場が開いている日）
   ・その時刻に1回（15分以内に開けば読む）。ほかの読み上げ・チャイム・アラートが鳴っている間は、終わるのを待つ
   ・値は保存済みのデータ（ほかの画面と共有）。3分前に、最新でない銘柄だけをまとめて1回で取りに行く（最新なら通信しない）
   ・読んでいる銘柄を株価・チャート画面に出し（保存済みのデータで。通信しない）、読み終わったら元の銘柄に戻して、
     いつもの秒数を数え直す */
const SPK_KEY = 'tm.spk.v1';
const SPK_PREP = 3 * 60e3, SPK_UNTIL = 15 * 60e3;
let spkBusy = false, spkCheckAt = 0, spkPrepId = null, spkStop = false, spkActive = false;
const spkCodes = () => settings.spk.codes.filter((c) => list.some((x) => x.code === c));
function spkSlot(now) {
  const k = settings.spk;
  if (!k.on || !k.codes.length) return null;
  const p = M.jst(now);
  if (k.days === 'trade' && !M.isTradingDay(p.y, p.m, p.d)) return null;
  if (k.days === 'dow' && !k.dow.includes(p.dow)) return null;
  const base = Date.UTC(p.y, p.m - 1, p.d) - 9 * 3600e3;
  for (const t of new Set(k.times.slice(0, k.n))) {
    const [h, m] = t.split(':').map(Number);
    const at = base + (h * 60 + m) * 60e3;
    if (now >= at - SPK_PREP && now < at + SPK_UNTIL) return { at, id: `${M.dayKey(now)}|${t}` };
  }
  return null;
}
async function spkTick(now) {
  if (spkBusy || now - spkCheckAt < 10e3) return; // 10秒おきに見る
  spkCheckAt = now;
  const slot = spkSlot(now);
  if (!slot || !D.amLeader()) return;
  const done = load(SPK_KEY, []) || [];
  if (done.includes(slot.id)) return;
  if (muted()) { if (now >= slot.at) save(SPK_KEY, [...done, slot.id].slice(-30)); return; }
  const codes = spkCodes();
  if (!codes.length) return;
  spkBusy = true;
  try {
    if (spkPrepId !== slot.id) { spkPrepId = slot.id; await within(D.refreshBatch(codes, { max: SPK_MAX }).catch(() => {}), 150e3); }
    if (now < slot.at || muted()) return;
    // ほかの読み上げ（日経平均・米国市場）・チャイム・アラートのあとで
    if (voiceBusy || voicePending(Date.now()) || isVoicePlaying() || isSpeaking() || alarmPlaying()) return;
    save(SPK_KEY, [...done, slot.id].slice(-30));
    await announceStocks(codes);
  } finally { spkBusy = false; }
}
async function announceStocks(codes, { test = false } = {}) {
  const now = Date.now();
  const items = [];
  for (const c of codes) {
    const q = await D.peekQuote(c);
    if (q?.price != null) items.push({ code: c, q, unit: spkUnit(c), live: M.dataLive(now, marketOf(c)) });
  }
  if (!items.length) { if (test) toast('読み上げる銘柄の株価がまだありません'); return false; }
  const onScreen = () => !st.settingsOpen && !resting() && enabledCount() > 0;
  const prev = st.code;
  spkStop = false;
  spkActive = true;
  st.reading = true;
  if (bd.shown && onScreen()) hideBoard(true);
  renderCountdown();
  try {
    for (let i = 0; i < items.length && !spkStop; i++) {
      const it = items[i];
      // 画面がその銘柄に切り替わってから読む（保存領域の読み込みが遅いときも、1.5秒で先に進む）
      if (onScreen()) await Promise.race([show(it.code, { peek: true }), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
      const name = list.find((x) => x.code === it.code)?.name || it.code;
      const plan = voicePlanStock(it.code, it.q, { unit: it.unit, now: it.live });
      const lines = [...(i ? [] : ['登録銘柄の値動きをお知らせします。']), ...stockSentences(name, it.q, { unit: it.unit, now: it.live })];
      // 文の切れ目で、時刻になった市場のチャイムを鳴らし、鳴り終わってから続きを読む
      if (!test) { chimeTick(Date.now()); while (bellPlaying() && !spkStop) await new Promise((r) => setTimeout(r, 200)); }
      if (spkStop) break;
      const ok = await sayPlan(plan && (i ? plan : [...STOCK_INTRO, ...plan]), lines, { chime: i === 0 });
      if (!ok || (alarmPlaying() && alarmKind() === 'alert')) break; // 止めた・株価アラートが鳴った
    }
  } finally {
    spkActive = false;
    st.reading = false;
    if (onScreen() && prev && list.some((x) => x.code === prev) && !bd.shown) show(prev, { peek: true });
    resetCountdown(); // 次の銘柄まで、いつもの秒数
    renderCountdown();
  }
  return true;
}

// 30分以内に読み上げがあるか（その前後は、12時間ごとの読み込み直しをしない。読み込み直すと、画面に触れるまで声が出せないため）
function voiceSoon(now) {
  const ahead = now + 30 * 60e3;
  if (settings.voiceOn) {
    for (const which of ['am', 'pm']) {
      const end = M.jpSessionEnd(now, which);
      if (end && settings[which === 'am' ? 'voiceAM' : 'voicePM'] && ahead >= end + VOICE_AT && now < end + VOICE_UNTIL) return true;
    }
    if (settings.voiceUS && (usSlot(now) || usSlot(ahead))) return true;
    if (settings.voiceHoli && [now, ahead].some((t) => { const g = greetSlot(t); return g && ahead >= g.at && now < g.until; })) return true;
  }
  return !!(spkSlot(now) || spkSlot(ahead));
}
function voiceDisable() {
  const on = $('chkVoiceOn').checked;
  for (const k of VOICE_KEYS.slice(1)) $(VOICE_CHK[k]).closest('.row').classList.toggle('off', !on);
  $('voiceJPIdx').classList.toggle('off', !on || (!$('chkVoiceAM').checked && !$('chkVoicePM').checked));
  $('voiceUSIdx').classList.toggle('off', !on || !$('chkVoiceUS').checked);
}
// 指数を選ぶボタン（チェックボックス）
function setChips(id, codes) { $(id).querySelectorAll('input').forEach((el) => { el.checked = codes.includes(el.value); }); }
function chipValues(id, all) { const on = new Set([...$(id).querySelectorAll('input:checked')].map((el) => el.value)); return all.map(([c]) => c).filter((c) => on.has(c)); }
function buildChips(id, all) {
  $(id).querySelector('.idx-chips').innerHTML = all.map(([c, label]) => `<label class="idx-chip"><input type="checkbox" value="${esc(c)}"><span>${esc(label)}</span></label>`).join('');
}
buildChips('voiceJPIdx', VOICE_JP_IDX);
buildChips('voiceUSIdx', VOICE_US_IDX);

/* 市場のデータが動き始めたら（東証 9:20・12:50、米国 23:30 ごろ。15秒の余裕をみて）、ティッカー・指数ボードと、
   表示中の銘柄をすぐ最新にする（各1回）。ふだんは次に表示するときまで待つので、始まってすぐの値を早く出すため */
const OPEN_MARGIN = 15e3;
let liveMk = null;
function openTick(now) {
  const ms = planMarkets();
  const live = ms.filter((m) => M.dataLive(now - OPEN_MARGIN, m));
  const key = live.join(',');
  if (key === liveMk) return;
  const first = liveMk === null;
  const was = first ? [] : liveMk.split(',');
  liveMk = key;
  const opened = live.filter((m) => !was.includes(m));
  if (first || !opened.length || DEMO || scr.off) return; // 画面オフの間は取らない（明るくなったときに最新にする）
  tkCheckAt = now;
  D.refreshTicker();
  if (st.code && opened.includes(marketOf(st.code)) && !bd.shown && !st.settingsOpen && !document.hidden && enabledCount() > 0) show(st.code);
  // その市場の銘柄（自動切替・ティッカー・指数ボード）も、20銘柄ずつまとめて最新にする（表示の順番が来るまで待たない）
  if (settings.offHours === 'off') return; // 自動切替を「停止」にしているときは、ほかの銘柄は取らない
  const codes = [st.code, ...upcomingFrom(20), ...feedCodes(), ...activeCodes()].filter((c) => c && opened.includes(marketOf(c)));
  if (codes.length) setTimeout(() => D.refreshBatch(codes, { max: 100 }).catch(() => {}), 3000);
}

let tkCheckAt = 0;
function tickerTick(now) {
  // 上部ティッカーの更新（ふだんは個別銘柄の通信に相乗り。通信が無い時間帯だけ、更新の時期が来た銘柄をまとめて1回で）
  if (now - tkCheckAt > 20e3 && !resting() && feedCodes().length) { tkCheckAt = now; D.refreshTicker(); }
  // 止まったままになっていないかを確かめて、動かし直す
  if (!st.settingsOpen && ticker.holds.has('settings')) ticker.release('settings');
  ticker.check(now);
  // 「同時に切り替える」のときも、メイン画面がしばらく切り替わらない間（表示が1銘柄だけ・一時停止中など）は、同じ間隔で切り替える
  if (settings.tk.sync && Math.abs(now - tkNextAt) > (Math.max(curSec(), settings.interval) + 3) * 1000) tickerNext();
}
function tick() {
  const now = Date.now();
  // どれか1つで思わぬエラーが起きても、ほかの処理と自動切替は止めない
  for (const f of [scrTick, openTick, tickerTick, emergencyTick, chimeTick, greetTick, voiceTick, usVoiceTick, spkTick, updateStatus, warmTick]) {
    try { f(now)?.catch?.((e) => console.warn(f.name, e)); } catch (e) { console.warn(f.name, e); }
  }
  const why = pauseReason(now);
  if (!why && enabledCount() > 0) {
    st.remaining--;
    const lead = st.lead ?? Math.min(PREFETCH_SEC, curSec() - 2);
    // 次が指数ボードなら、指数の値を（更新の時期が来ていれば）まとめて1回で最新にしておく。銘柄の先読みはボードの間に行う
    if (st.remaining === lead) { if (boardDue()) D.refreshTicker(); else prefetch(nextCode()); }
    if (st.remaining <= 0) go(1, false, true);
  } else if ((why === CD_OFF || why === CD_OFFHOURS) && !resting() && !bd.shown && st.code && enabledCount() > 0 && --st.remaining <= 0) {
    // 設定で自動切替を止めている間も、表示中の銘柄は切り替え間隔ごとに確かめ、更新の時期が来ていれば最新にする（来ていなければ通信しない）
    resetCountdown();
    show(st.code, { keep: true });
  }
  renderCountdown(now);
}

/* ---------------- 裏での先回り取得 ----------------
   表示を待たずに、まだデータの無い銘柄だけを8秒に1件ずつ取得しておく。
   すでにデータのある銘柄の最新化は、表示の30秒前の事前取得（まとめて取得）に任せる。 */
const WARM_EVERY_MS = 15000; // 裏での取り込みは15秒に1件（一度にたくさん通信しない）
const WARM_MAX_AGE = 10 * 60e3;
let warmAt = 0, warmBusy = false, warmJitter = 0;
const haveData = new Set(); // データ取得済みと確認できた銘柄（毎回の確認を省くため）
async function warmTick(now) {
  if (warmBusy || st.settingsOpen || resting() || now - warmAt < WARM_EVERY_MS + warmJitter || !D.isIdle()) return;
  warmJitter = Math.floor(Math.random() * 3000); // 裏の取り込みの間隔にも0〜3秒のばらつき
  if (!D.initAvailable()) return; // 今日の取り込み枠を使い切ったら、裏での取り込みは翌日に
  if (D.cooling() || !D.isLeader()) return; // 通信を控えている間・別のタブが通信役のときは取りに行かない
  warmAt = now;
  const tfs = neededTfs();
  const nd = D.noDataSet(); // 1回だけ読む（銘柄ごとに保存領域を読まない）
  const ok = (code) => { const f = D.failureOf(code); return (!f || now > f.until) && !nd.has(code) && !D.gaveUpToday(code); };
  // 上部ティッカー・指数ボードの銘柄を先に（表示が出るように）、次に自動切替の銘柄、最後に株価アラートの銘柄
  // （表示対象OFFでアラートだけの銘柄も、データが無いと値を確かめられないため。以前は取り込まれず、アラートが鳴らなかった）
  const alertOnly = list.filter((x) => x.alertOn && x.alertPrice).map((x) => x.code);
  const en = [...new Set([...feedCodes(), ...activeCodes(), ...alertOnly])].filter((c) => !haveData.has(c) && ok(c));
  if (!en.length) return;
  warmBusy = true;
  try {
    // 未取得の銘柄を探す。保存データのキーの一覧だけを見る（株価データ本体は読まない。999銘柄でも軽い）
    const kinds = [...new Set(tfs.map((tf) => (tf === '5m' ? '5m' : 'base')))];
    const keys = await D.storedKeys();
    // 5分足は、今日の回数の上限に達していたら取りに行かない（取れないのに同じ銘柄を選び続け、日足だけ取り直すのを防ぐ）
    const can5 = D.intradayAvailable();
    let target = null, want = tfs;
    for (const code of en) {
      const miss = kinds.filter((k) => !keys.has(`${code}|${k}`));
      if (!miss.length) { haveData.add(code); continue; }
      if (!miss.includes('base') && !can5) continue;
      target = code;
      // 日足はあって5分足だけ無いときは、5分足だけを取る（日足の最新化は表示のときに行う）
      if (!miss.includes('base')) want = tfs.filter((tf) => tf === '5m');
      break;
    }
    // 最新化は「切替30秒前の事前取得」が行うので、裏では未取得の銘柄だけを取りに行く
    if (!target) return;
    const r = await D.loadSet(target, want, { prio: D.PRIO.warm, maxAgeMs: WARM_MAX_AGE });
    if (r.fetched && !r.error) haveData.add(target);
    if (r.fetched && !r.error && st.lastError && target === st.code) st.lastError = null;
  } catch { /* 次回再試行 */ } finally {
    warmBusy = false;
  }
}

/* ---------------- 上部ティッカー（表示） ----------------
   主要指数などの現在値・前日比を、縦スライドで順に表示する。触っても何も起きない（マウスを乗せている間は止まる）。
   数値は保存済みの控え（quotes）から出すだけで、この表示のための通信はしない。 */
const tkEl = $('ticker');
function tkLabel(code) {
  return TK_LABEL[code] || list.find((x) => x.code === code)?.name || lookupName(code) || code;
}
// 控え（quotes）から、現在値・前日比・前日比率の表示用の文字を作る（ティッカーと指数ボードで共通）
function quoteText(code) {
  const q = quotes[code];
  const us = isUS(code), idx = isIndex(code);
  const qs = quoteStatus(code, q);
  const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');
  const pct = qs?.state === 'ok' && q?.pct != null ? q.pct : null;
  const dir = pct == null ? '' : pct > 0 ? 'up' : pct < 0 ? 'down' : '';
  const price = q?.price == null ? '—' : us ? `US$${fmtNum(q.price, true)}` : idx ? fmtNum(q.price, true, q.price) : `${fmtNum(q.price, false, q.price)}円`;
  const chg = !q || q.price == null ? '' : qs?.state === 'pending' ? '−' : qs?.state === 'special' ? '特'
    : q.chg == null ? '' : `${sign(q.chg)}${fmtNum(Math.abs(q.chg), us || idx, q.price)}`;
  return { price, chg, pct: pct == null ? '' : `${sign(pct)}${Math.abs(pct).toFixed(2)}%`, dir };
}
function tickerHtml(code) {
  const t = quoteText(code);
  return `<span class="tk-name">${esc(tkLabel(code))}</span><span class="tk-price">${t.price}</span><span class="tk-chg ${t.dir}">${t.chg}${t.pct ? ` (${t.pct})` : ''}</span>`;
}
const ticker = new Rotator(tkEl, {
  interval: settings.tk.sync ? 0 : settings.tk.sec * 1000,
  render: (code, node) => { const h = tickerHtml(code); if (node.innerHTML !== h) node.innerHTML = h; },
});
// メイン画面と同時に切り替えるとき（マウスを乗せている間は止める）
let tkNextAt = Date.now();
function tickerNext() { tkNextAt = Date.now(); if (!ticker.holds.size) ticker.next(); }
let tkItemsKey = '';
function updateTicker() {
  const codes = tickerCodes();
  placeTicker(codes.length > 0);
  ticker.setInterval(settings.tk.sync ? 0 : settings.tk.sec * 1000);
  const key = codes.join(',');
  if (key !== tkItemsKey) { tkItemsKey = key; ticker.setItems(codes); fitTicker(); }
  for (const c of codes) ensureQuote(c); // 控えに無い銘柄だけ、保存済みのデータから読む（通信しない）
}
// 表示位置：上部は上のバーの「残り〇秒」の右、下部はチャートの下の帯（チャートはその分だけ縦に縮む。左右は同じ大きさのまま）
function placeTicker(has) {
  const bottom = settings.tk.pos === 'bottom';
  const slot = bottom ? $('tkSlot') : $('countdown').parentNode;
  let moved = false;
  if (tkEl.parentNode !== slot) {
    if (bottom) slot.append(tkEl); else $('countdown').after(tkEl);
    moved = true;
  }
  $('tkBar').hidden = !bottom || !has;
  $('tkSlot').dataset.align = settings.tk.align;
  if (moved) requestAnimationFrame(fitTicker); // 置き場所で空いている幅が変わるため
  fitStatus();
}
// 値が届いたとき：表示中の銘柄なら数字だけ書き換える（同時に切り替える設定のときは、次の切り替えで新しい値を出す）
function tickerQuote(code) {
  if (!settings.tk.sync && ticker.items[ticker.index] === code) ticker.refresh();
}
/* 文字の大きさ：空いている幅に、主要指数（先物を含む）の名前と「99,999.99 −9,999.99 (−10.00%)」が
   必ず収まるいちばん大きな大きさにする（上限は CSS の大きさ）。これより長い名前の銘柄は、名前だけ「…」で省略する */
const TK_SAMPLE = '<span class="tk-price">99,999.99</span><span class="tk-chg">−9,999.99 (−10.00%)</span>';
let tkMeasure = null;
function fitTicker() {
  if (tkEl.hidden || !ticker.items.length) return;
  tkEl.style.fontSize = '';
  const w = tkEl.clientWidth;
  if (!w) return;
  const max = parseFloat(getComputedStyle(tkEl).fontSize);
  if (!tkMeasure) { tkMeasure = document.createElement('div'); tkMeasure.className = 'rot-item tk-measure'; tkMeasure.setAttribute('aria-hidden', 'true'); }
  tkEl.append(tkMeasure);
  let widest = 0;
  for (const c of TK_CHOICES) {
    tkMeasure.innerHTML = `<span class="tk-name">${esc(TK_LABEL[c])}</span>${TK_SAMPLE}`;
    widest = Math.max(widest, tkMeasure.scrollWidth);
  }
  tkMeasure.remove();
  if (widest > w) tkEl.style.fontSize = `${Math.max(11, Math.floor(max * (w - 2) / widest * 10) / 10)}px`;
}
if (document.fonts?.ready) document.fonts.ready.then(() => { statusKey = ''; fitStatus(); fitTicker(); if (bd.shown) renderBoard(true); else bd.fitKey = ''; }).catch(() => {});
// 空いている幅が変わったら（「残り〇秒」の出し入れ・文字数、表示位置の変更など）大きさを合わせ直す
let tkW = 0, tkFitQueued = false;
if ('ResizeObserver' in window) new ResizeObserver(() => {
  const w = tkEl.clientWidth;
  if (!w || w === tkW || tkFitQueued) return;
  tkW = w;
  tkFitQueued = true;
  requestAnimationFrame(() => { tkFitQueued = false; fitTicker(); });
}).observe(tkEl);

/* ---------------- 指数ボード（表示） ----------------
   主要指数の名前・現在値・前日比（±・%）を、チャートを出さずに大きな文字で並べる。株価・チャート画面に重ねて出す。
   数値は保存済みの控え（quotes）から出すだけで、この表示のための通信はしない（ティッカーと同じく、まとめて取得に相乗り）。
   文字の大きさは、画面に収まるいちばん大きな大きさにする（横に広い画面では2列にした方が大きくなるなら2列）。 */
const boardEl = $('board');
const bd = { shown: false, closing: false, offTimer: 0, count: 1, fitKey: '', lay: 'stack', cols: 1, fs: 0 }; // count：前に指数ボードを出してから表示した株価・チャートの枚数
// sample：大きさを測るとき用。値がまだ無い・短いときも、ふつうの指数の桁数で測る（値が届いても大きさが変わらないように）
// lay：前日比（±）と（%）の並べ方。'stack'＝現在値の右に上下2段、'line'＝現在値の右に横に並べて大きく（横長の画面向け）、
//      'tall'＝現在値の下に横に並べて大きく（縦長の画面向け）
const BD_SUB = { stack: 0.5, line: 0.64, tall: 0.6 }; // 前日比（±・%）の文字の大きさ（現在値に対して。style.css と同じ値）
const longer = (a, b) => (a.length >= b.length ? a : b);
const boardRow = (c, sample = false, lay = bd.lay) => {
  const t = quoteText(c);
  if (sample) { t.price = longer(t.price, '00,000.00'); t.chg = longer(t.chg, '+0,000.00'); t.pct = longer(t.pct, '+0.00%'); }
  const head = `<tr data-code="${esc(c)}"><th class="bd-name">${esc(tkLabel(c))}</th><td class="bd-price">${t.price}</td>`;
  if (lay === 'tall') {
    return `<tr data-code="${esc(c)}"><th class="bd-name">${esc(tkLabel(c))}</th><td class="bd-price bd-tall"><div>${t.price}</div>`
      + `<div class="bd-sub ${t.dir}"><span>${t.chg || '&nbsp;'}</span><span>${t.pct || '&nbsp;'}</span></div></td></tr>`;
  }
  return lay === 'line'
    ? `${head}<td class="bd-chg bd-ln ${t.dir}">${t.chg || '&nbsp;'}</td><td class="bd-pct bd-ln ${t.dir}">${t.pct || '&nbsp;'}</td></tr>`
    : `${head}<td class="bd-chg ${t.dir}"><span>${t.chg || '&nbsp;'}</span><span>${t.pct || '&nbsp;'}</span></td></tr>`;
};
function renderBoard(remeasure = false) {
  const codes = boardCodes();
  for (const c of codes) ensureQuote(c); // 控えに無い銘柄だけ、保存済みのデータから読む（通信しない）
  const html = (rows, cols) => {
    const per = Math.ceil(rows.length / cols);
    return Array.from({ length: cols }, (_, i) => `<table class="bd-table">${rows.slice(i * per, (i + 1) * per).join('')}</table>`).join('');
  };
  if (!codes.length) { boardEl.innerHTML = ''; return; }
  // 前に測ったときと同じ銘柄・桁数・画面の大きさなら、測り直さずに同じ並べ方・大きさで書くだけ（処理を軽く）
  if (!remeasure && bd.fs && boardKey() === bd.fitKey) {
    boardEl.innerHTML = html(codes.map((c) => boardRow(c)), bd.cols);
    boardEl.style.fontSize = `${bd.fs}px`;
    return;
  }
  const fit = (cols, lay) => {
    boardEl.innerHTML = html(codes.map((c) => boardRow(c, true, lay)), cols);
    boardEl.style.fontSize = '100px';
    boardEl.classList.add('measure');
    const cs = getComputedStyle(boardEl);
    const W = boardEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const H = boardEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    let w = 0, h = 0;
    for (const t of boardEl.children) { w += t.offsetWidth; h = Math.max(h, t.offsetHeight); }
    w += (cols - 1) * parseFloat(cs.columnGap || 0);
    boardEl.classList.remove('measure');
    return W > 0 && H > 0 && w && h ? Math.min(220, Math.floor(100 * Math.min(W / w, H / h) * 0.97)) : 0;
  };
  // 並べ方ごとに、1列と2列（2列の方がはっきり大きくなるときだけ2列）で、収まるいちばん大きな文字
  const best = (lay) => {
    const one = fit(1, lay), two = codes.length >= 4 ? fit(2, lay) : 0;
    return two > one * 1.08 ? { lay, cols: 2, fs: two } : { lay, cols: 1, fs: one };
  };
  // 現在値がいちばん大きくなる並べ方から15%以内のうち、前日比（±・%）がいちばん大きくなる並べ方にする
  const cands = ['stack', 'line', 'tall'].map(best);
  const top = Math.max(...cands.map((x) => x.fs));
  const pick = cands.filter((x) => x.fs >= top * 0.85).reduce((a, x) => (x.fs * BD_SUB[x.lay] > a.fs * BD_SUB[a.lay] ? x : a));
  bd.lay = pick.lay;
  bd.cols = pick.cols;
  bd.fs = Math.max(10, pick.fs);
  boardEl.innerHTML = html(codes.map((c) => boardRow(c)), pick.cols);
  boardEl.style.fontSize = `${bd.fs}px`;
  bd.fitKey = boardKey();
}
// 大きさを測り直す必要があるかの目印（銘柄・文字数・画面の大きさ）
const boardKey = () => `${boardCodes().join(',')}|${boardCodes().map((c) => { const t = quoteText(c); return `${Math.max(9, t.price.length)},${Math.max(9, t.chg.length)},${Math.max(6, t.pct.length)}`; }).join(';')}|${boardEl.clientWidth}x${boardEl.clientHeight}`;
// 値が届いたとき：表示中なら、その行だけ書き換える（文字数が変わったときは大きさを測り直す）
function boardQuote(code) {
  if (!bd.shown) return;
  const tr = [...boardEl.querySelectorAll('tr')].find((r) => r.dataset.code === code);
  if (!tr) return;
  if (boardKey() !== bd.fitKey) { renderBoard(); return; }
  const tmp = document.createElement('tbody');
  tmp.innerHTML = boardRow(code);
  const nr = tmp.firstElementChild;
  if (tr.innerHTML !== nr.innerHTML) tr.replaceWith(nr);
}
function showBoard() {
  bd.shown = true;
  bd.count = 0;
  bd.closing = false;
  clearTimeout(bd.offTimer);
  boardEl.hidden = false; // 大きさを測るため先に出す（描かれるのは中身を決めたあと。同じ画面の大きさ・桁数なら測り直さない）
  $('monitor').classList.add('on-board');
  renderBoard();
  if (settings.tk.sync) tickerNext();
}
// later：すぐには消さず、次の銘柄の画面に入れ替わるときに消す（boardOff）。念のため1.5秒で必ず消す
function hideBoard(later = false) {
  if (!bd.shown) return;
  bd.shown = false;
  if (!later) { boardOff(); return; }
  bd.closing = true;
  clearTimeout(bd.offTimer);
  bd.offTimer = setTimeout(boardOff, 1500);
}
function boardOff() {
  if (bd.shown) return;
  bd.closing = false;
  clearTimeout(bd.offTimer);
  if (boardEl.hidden) return;
  boardEl.hidden = true;
  $('monitor').classList.remove('on-board');
}
// 次の切り替えで指数ボードを出すか（N 枚ごとの N 枚目）
const boardDue = () => settings.board.on && !bd.shown && boardCodes().length > 0 && bd.count >= settings.board.every - 1;
if ('ResizeObserver' in window) {
  let bdQueued = false;
  new ResizeObserver(() => {
    if (!bd.shown || bdQueued) return;
    bdQueued = true;
    requestAnimationFrame(() => { bdQueued = false; if (bd.shown && boardKey() !== bd.fitKey) renderBoard(); });
  }).observe($('monitor'));
}

/* ---------------- ステータス表示 ---------------- */
/* 上のバーの「東証・取引開始前」などと「残り〇秒」：文字数が変わっても、右のティッカーの位置が変わらないようにする。
   「残り〇秒」は「東証・…」のすぐ右に付いて動き、その右に、出る可能性がある一番長い表示（「残り〇秒」を出す設定なら
   その一番長い表示も足した幅）との差の分だけ空きを入れる。ティッカーが同じ行にあるときだけ。
   対象は自動切替で出る銘柄の市場（その市場の取引時間の段階すべて）。 */
let statusKey = '', statusMeasure = null, statusMax = 0, cdMax = 0, alignKey = '';
function measureTexts(parent, className, texts) {
  if (!statusMeasure) { statusMeasure = document.createElement('span'); statusMeasure.setAttribute('aria-hidden', 'true'); }
  statusMeasure.className = className;
  statusMeasure.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;margin:0;';
  parent.append(statusMeasure);
  let w = 0;
  for (const t of texts) { statusMeasure.textContent = t; w = Math.max(w, statusMeasure.getBoundingClientRect().width); }
  statusMeasure.remove();
  return Math.ceil(w);
}
function fitStatus() {
  if (document.body.classList.contains('in-settings')) return; // 設定画面の間は測らない（閉じたときに測り直す）
  const el = $('statusText'), cd = $('countdown');
  const bar = cd.parentNode;
  const sameRow = tkEl.parentNode === bar && !tkEl.hidden && getComputedStyle(bar).display !== 'grid';
  const markets = sameRow ? [...new Set(activeCodes().map((c) => marketOf(c)))].sort() : [];
  if (sameRow && !markets.length) markets.push('JP');
  const key = sameRow ? `${markets.join(',')}|${getComputedStyle(el).fontSize}|${getComputedStyle(cd).fontSize}|${settings.showCountdown}|${cdMaxSec()}|${settings.offHours}` : '';
  if (key !== statusKey) {
    statusKey = key;
    if (sameRow) {
      statusMax = measureTexts(el.parentNode, '', markets.flatMap((m) => M.phaseTexts(m).map((t) => `${M.MARKET_LABEL[m] || '東証'}・${t}`)));
      cdMax = settings.showCountdown ? measureTexts(bar, 'countdown', [`残り ${cdMaxSec()}秒`, ...CD_TEXTS, ...(settings.offHours === 'stop' ? [CD_OFFHOURS] : settings.offHours === 'off' ? [CD_OFF] : [])]) : 0;
    }
  }
  alignKey = '';
  alignTop();
}
// 「残り〇秒」のいちばん長い秒数（指数ボードの秒数の方が長いこともある）
const cdMaxSec = () => Math.max(settings.interval, settings.board.on ? settings.board.sec : 0);
function alignTop() {
  const el = $('statusText'), cd = $('countdown'), box = $('status');
  if (!statusKey) {
    if (cd.style.marginRight || box.style.marginRight) { cd.style.marginRight = ''; box.style.marginRight = ''; }
    return;
  }
  const k = `${el.textContent}|${cd.hidden}|${cd.textContent}|${statusKey}`;
  if (k === alignKey) return;
  alignKey = k;
  let pad = Math.max(0, statusMax - el.getBoundingClientRect().width);
  if (settings.showCountdown && !cd.hidden) pad += Math.max(0, cdMax - cd.getBoundingClientRect().width);
  else if (settings.showCountdown) pad += (parseFloat(getComputedStyle(cd.parentNode).columnGap) || 0) + cdMax;
  const px = `${Math.round(pad * 10) / 10}px`;
  if (cd.hidden) { box.style.marginRight = px; cd.style.marginRight = ''; } else { cd.style.marginRight = px; box.style.marginRight = ''; }
}

let loading = false;
function setLoading(v) { loading = v; updateStatus(); }

// 毎秒呼ばれる表示の更新は、値が変わったときだけ書き換える（画面の再計算を減らす）
const setIf = (el, prop, v) => { if (el[prop] !== v) el[prop] = v; };
function updateStatus(now = Date.now()) {
  const m = st.code ? marketOf(st.code) : 'JP';
  const ph = M.marketPhase(now, m);
  const dot = $('statusDot');
  const err = st.lastError;
  setIf(dot, 'className', `dot ${err ? 'err' : ph.open ? 'ok' : 'closed'}${loading ? ' busy' : ''}`);
  setIf($('statusText'), 'textContent', `${M.MARKET_LABEL[m] || '東証'}・${M.phaseText(ph)}`);
  const e = stages[front].entries?.[settings.leftTf] || stages[front].entries?.[settings.rightTf];
  const ns = D.netStats();
  const b = D.budgetStatus();
  const mb = $('modeBadge');
  const cool = D.cooling();
  const follower = !D.amLeader();
  const offline = D.isOffline();
  const skew = D.clockSkew();
  setIf(mb, 'hidden', !(b.over || offline || skew || cool || follower)); // 「始値は近似」は通信状況の画面に書く
  if (mb.hidden) return updateErr(err, e);
  setIf(mb, 'textContent', b.over ? '本日の通信上限' : offline ? '通信が切れています' : skew ? '端末の時計が遅れています' : cool ? '通信を控えています' : '別のタブで通信中');
  setIf(mb, 'title', b.over ? `今日の通信が${b.cap}回に達したため、保存済みのデータで表示しています（明日0時に再開）。それでも、後場の始まり（12:55ごろ）と引け後（16:00ごろ）の2回だけは株価を更新します（米国株は取引開始30分後と引け後）`
    : offline ? 'ネットにつながっていないため、保存済みのデータで表示しています（つながったら自動で再開。この間は1日の通信回数に数えません）'
    : skew ? `端末の時計が約${Math.round(skew / 60e3)}分遅れています。取引時間の判定がずれて余計な通信をすることがあるので、端末の設定で時刻を「自動」にしてください`
    : cool ? '回数制限や通信の失敗が続いたため、しばらく通信を控えています（相手の負担を減らし、ban を防ぐため）'
    : 'このアプリを別のタブでも開いているため、通信はそちらに任せ、保存済みのデータで表示しています');
  mb.classList.toggle('warn', b.over || !!skew);
  updateErr(err, e);
}
function updateErr(err, e) {
  alignTop();
  const errEl = $('errText');
  setIf(errEl, 'hidden', !err || !!err.budget || !!err.quiet);
  if (err) {
    setIf(errEl, 'textContent', (e ? '通信エラー：前回データを表示中' : '通信エラー：データ未取得') + '（タップで詳細）');
    setIf(errEl, 'title', String(err.message || err));
  }
}

function renderCountdown(now = Date.now()) {
  const r = pauseReason(now);
  const el = $('countdown');
  // 「残り時間の表示」OFF のときは、一時停止中・操作中だけ（「一時停止中」と）出す（ほかは出さず、その分ティッカーを左に詰める）
  const pausedNow = r === '一時停止中' || r === '操作中';
  const show = settings.showCountdown || pausedNow;
  if (el.hidden === show) el.hidden = !show;
  el.classList.toggle('paused', !!r);
  setIf(el, 'textContent', !settings.showCountdown && pausedNow ? '一時停止中' : r || `残り ${Math.max(0, st.remaining)}秒`);
  const icon = st.paused ? '#i-play' : '#i-pause';
  if ($('pauseUse').getAttribute('href') !== icon) $('pauseUse').setAttribute('href', icon);
  $('btnPause').classList.toggle('on', st.paused);
  alignTop();
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 2600);
}

/* ---------------- 画面スリープ防止 ---------------- */
let wake = null, wakeAsk = false; // wakeAsk：頼んでいる途中（続けて呼ばれても、二重に取らない）
async function keepAwake() {
  if (!settings.wakeLock || !('wakeLock' in navigator) || document.hidden || wake || wakeAsk) return;
  wakeAsk = true;
  try {
    const w = await navigator.wakeLock.request('screen');
    wake = w;
    w.addEventListener('release', () => { if (wake === w) wake = null; });
    if (!settings.wakeLock) w.release();
  } catch { /* 未対応・ユーザー操作待ち */ } finally { wakeAsk = false; }
}

/* ---------------- 画面オフ（時間指定） ----------------
   ・決めた時間帯（日本時間。22:00〜8:00 のように日をまたいでもよい）は、画面を真っ黒にする。端末の電源は切らない（Web からは切れない）
   ・触る（キー・マウスでも）と明るくなり、最後に触ってから決めた分数がたつと、また暗くする。最初に触った分は、下のボタンなどを押したことにしない
   ・暗い間は、銘柄の切り替え・ティッカー・表示のための通信を止める。チャイム・読み上げ・株価アラートは設定どおり
     （アラートを ON にした銘柄だけは、取引中に5分おき、まとめて1回で最新にする）
   ・「画面オフ中は音・通知もOFF」なら、チャイム・読み上げ・アラートも止め、アラートのための通信もしない。
     その間に設定株価をまたいでいたら、明るくなったときに知らせる
   ・暗い間にページが読み込み直されても（新しい版への更新など）、暗いまま始める */
const SCR_KEY = 'tm.scr.v1';
const minOf = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
function scrInTime(now, { on, from, to } = settings.scr) {
  const a = minOf(from), b = minOf(to), { min } = M.jst(now);
  return on && a !== b && (a < b ? min >= a && min < b : min >= a || min < b);
}
function setScreenOff(off, now = null) {
  if (scr.off === off) return;
  const wasMuted = muted();
  scr.off = off;
  scr.now = off ? now : null;
  scr.x = null;
  $('scrOff').classList.toggle('on', off);
  document.documentElement.classList.toggle('scr-off', off);
  document.documentElement.classList.toggle('scr-mute', muted());
  try { if (off) sessionStorage.setItem(SCR_KEY, now ? (now.mute ? 'now-mute' : 'now') : '1'); else sessionStorage.removeItem(SCR_KEY); } catch { /* ignore */ }
  applyLook();
  keepAwake();
  if (off && muted()) { hush(); stopAlarm(); } // 鳴っている途中の音も止める
  if (off) { ticker.hold('screen'); renderCountdown(); return; }
  ticker.release('screen');
  resetCountdown();
  tkCheckAt = 0; // ティッカーも、更新の時期が来ていればすぐ最新に
  if (!st.settingsOpen && st.code && !document.hidden) show(st.code, { keep: true });
  // 止めていたアラートの確認：古くなった銘柄だけを、まとめて最新にする
  const al = wasMuted && !DEMO ? list.filter((x) => x.alertOn && x.alertPrice).map((x) => x.code) : [];
  if (al.length) setTimeout(() => { if (!scr.off) D.refreshBatch(al, { max: 100 }).catch(() => {}); }, 3000);
  renderCountdown();
}
function scrTick(now) {
  const inTime = scrInTime(now);
  if (scr.touchAt > now) scr.touchAt = now; // 端末の時計が戻ったとき
  if (scr.now && inTime) scr.now.sched = true; // 「今すぐ消す」のまま決めた時間帯に入ったら、その終わりの時刻に明るくする
  if (scr.off ? !inTime && (!scr.now || scr.now.sched) : inTime && now - scr.touchAt >= settings.scr.min * 60e3) setScreenOff(!scr.off);
  if (!scr.off || muted() || DEMO || now - scr.alertAt < 5 * 60e3) return;
  scr.alertAt = now;
  const codes = list.filter((x) => x.alertOn && x.alertPrice && M.dataLive(now, marketOf(x.code))).map((x) => x.code)
    .sort((a, b) => (quotes[a]?.fetchedAt || 0) - (quotes[b]?.fetchedAt || 0)); // 古い順に、1回分（20銘柄）
  if (codes.length) D.refreshBatch(codes, { max: 20 }).catch(() => {});
}
function scrTouch(e) {
  if (scr.off && e.type === 'pointermove') { // 置いてあるマウスの、わずかな揺れでは明るくしない
    if (e.pointerType !== 'mouse') return;
    if (scr.x === null) { scr.x = e.screenX; scr.y = e.screenY; return; }
    if (Math.hypot(e.screenX - scr.x, e.screenY - scr.y) < 12) return;
  }
  scr.touchAt = Date.now();
  if (!scr.off) return;
  if (e.type === 'keydown') { e.preventDefault(); e.stopPropagation(); }
  if (e.type === 'pointerdown') scr.swallow = !e.target.closest?.('.alert-stack'); // アラートのカードは、そのまま押せる
  setScreenOff(false);
}
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown']) window.addEventListener(ev, scrTouch, { capture: true, passive: ev !== 'keydown' });
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => { if (scr.swallow) setTimeout(() => { scr.swallow = false; }, 400); }, { capture: true, passive: true });
window.addEventListener('click', (e) => { if (scr.swallow) { scr.swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);

/* ---------------- 設定画面 ---------------- */
function openSettings() {
  setAlertMode(false);
  setOverview(false);
  st.settingsOpen = true;
  ticker.hold('settings'); // 設定画面の間は隠れているので動かさない
  st.openSig = viewSig();
  // 設定画面の間は、株価・チャート画面の大きさを今のまま固定する（裏でチャートの大きさが変わり、戻ったときに一瞬ゆがんで見えないように）
  const mon = $('monitor');
  mon.style.flex = `0 0 ${mon.getBoundingClientRect().height}px`;
  document.body.classList.add('in-settings');
  $('settings').classList.remove('is-closed');
  fillSettings();
  // 登録銘柄一覧は、前に開いたときから変わっていなければ作り直さない（現在値だけ、画面が出た後に書き換える）
  lwRefresh(); // 銘柄が多いとき：出す行の範囲を、画面の大きさで決め直す
  if (listSig() !== listRendered.sig) renderList();
  else requestAnimationFrame(() => setTimeout(() => {
    if (!st.settingsOpen) return;
    const rows = $('listBody').children;
    list.forEach((x, i) => { if (rows[i]?.dataset.code === x.code) updateAlertRow(x.code, rows[i], x); });
  }, 0));
  takeSnapshot();
  renderCountdown();
}

// apply = true：「設定を保存して戻る」。右側の設定を反映する
// apply = false：× や「戻る」。右側の変更は捨てる（銘柄の登録・並び替えなどは、その場で保存済みなので反映される）
// 自動切替の対象・順番に関わる設定（これが変わったら、閉じたときに表示中の銘柄の「何銘柄目」も描き直す）
function viewSig() { return JSON.stringify([settings.viewMode, settings.order, settings.shuffleSeed, settings.favs, list.map((x) => (x.enabled ? x.code : `-${x.code}`))]); }
function closeSettings(apply = false, { code: want = null } = {}) {
  const prev = JSON.stringify({ tf: [settings.leftTf, settings.rightTf, settings.leftBars, settings.rightBars], ind: settings.ind, ta: settings.ta, t: settings.theme, c: settings.colorMode, f: settings.font });
  if (apply) readSettings();
  save(KEY.settings, settings);
  saveList();
  applyLook();
  applyData();
  updateStatus();
  const next = JSON.stringify({ tf: [settings.leftTf, settings.rightTf, settings.leftBars, settings.rightBars], ind: settings.ind, ta: settings.ta, t: settings.theme, c: settings.colorMode, f: settings.font });
  const viewChanged = viewSig() !== st.openSig;
  st.settingsOpen = false;
  ticker.release('settings');
  if (overviewMode) setOverview(false); // 隠れた全銘柄一覧を更新し続けない（チャート一覧のチャートも消す）
  const mon = $('monitor');
  const h0 = mon.getBoundingClientRect().height, w0 = mon.clientWidth;
  document.body.classList.remove('in-settings');
  mon.style.flex = '';
  // 設定で大きさが変わったとき（ティッカーの位置・文字サイズなど）は、チャートが新しい大きさで描き終わるまで設定画面を残す
  const resized = Math.abs(mon.getBoundingClientRect().height - h0) > 0.5 || mon.clientWidth !== w0;
  if (!resized) $('settings').classList.add('is-closed');
  else requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => { if (!st.settingsOpen) $('settings').classList.add('is-closed'); })));
  st.remaining = settings.interval;
  if (prev !== next) { rebuildCharts(); haveData.clear(); } // 足種が変わったら、裏の取り込みで確認し直す（5分足など）
  // want：一覧で押した銘柄（表示対象OFFでも、その銘柄を表示する。次の切り替えからはふだんの順番に戻る）
  const cur = (want && list.find((x) => x.code === want)) || (activeCodes().includes(st.code) ? list.find((x) => x.code === st.code) : null);
  const code = cur ? cur.code : neighbor(1);
  // 表示設定・順番・お気に入りを変えたときは、同じ銘柄でも描き直す（「お気に入り1 3/5」などの表示をすぐ新しい設定に）
  hideBoard(); // 設定画面から戻ったら、銘柄の画面から（指数ボードは次の巡回で）
  if (code) {
    if (prev !== next) stages[front].code = null;
    else if (viewChanged && stages[front].code === code && stages[front].entries) render(stages[front], list.find((x) => x.code === code), stages[front].entries, true);
    show(code);
  } else showEmpty(true);
  if (viewChanged && settings.offHours !== 'off') { setTimeout(() => prefetch(nextCode()), 1500); }
  if (settings.wakeLock) keepAwake(); else if (wake) { wake.release(); wake = null; }
  renderCountdown();
  // 文字サイズ・表示位置・残り時間の表示などで空き幅が変わるため、画面に出る前に（同じ処理の中で）合わせ直す（一瞬ずれた表示が見えないように）
  statusKey = '';
  fitStatus();
  fitTicker();
}

function seg(id, value, onPick) {
  const el = $(id);
  el.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === String(value));
    b.onclick = () => {
      el.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      onPick(b.dataset.v);
    };
  });
}

function tfButtons(id) {
  $(id).innerHTML = Object.entries(D.TF).map(([k, v]) => `<button data-v="${k}">${v.label}</button>`).join('');
}
function periodOptions(selId, tf, value) {
  const t = D.TF[tf];
  const sel = $(selId);
  sel.innerHTML = t.periods.map(([n, l]) => `<option value="${n}">${l}</option>`).join('');
  sel.value = t.periods.some(([n]) => n === Number(value)) ? String(value) : String(t.def);
}

function fillSettings() {
  const s = settings;
  const isPreset = [20, 30, 60, 90].includes(s.interval);
  seg('segInterval', isPreset ? s.interval : 'custom', (v) => {
    if (v === 'custom') { $('inpInterval').focus(); return; }
    $('inpInterval').value = v;
  });
  $('inpInterval').value = s.interval;
  $('inpInterval').oninput = () => {
    const v = $('inpInterval').value;
    $('segInterval').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === (['20', '30', '60', '90'].includes(v) ? v : 'custom')));
  };
  $('selOffHours').value = s.offHours;
  $('chkCountdown').checked = s.showCountdown;
  tfButtons('segLeftTf'); tfButtons('segRightTf');
  seg('segLeftTf', s.leftTf, (v) => { $('segLeftTf').dataset.v = v; periodOptions('selLeftBars', v, D.TF[v].def); });
  seg('segRightTf', s.rightTf, (v) => { $('segRightTf').dataset.v = v; periodOptions('selRightBars', v, D.TF[v].def); });
  $('segLeftTf').dataset.v = s.leftTf; $('segRightTf').dataset.v = s.rightTf;
  periodOptions('selLeftBars', s.leftTf, s.leftBars);
  periodOptions('selRightBars', s.rightTf, s.rightBars);
  $('chkMa').checked = s.ind.ma; $('chkBb').checked = s.ind.bb; $('chkVol').checked = s.ind.vol;
  fillTa(s.ta);
  $('chkWake').checked = s.wakeLock;
  $('chkScr').checked = s.scr.on;
  $('scrFrom').value = s.scr.from; $('scrTo').value = s.scr.to;
  $('selScrMin').value = String(s.scr.min);
  $('chkScrMute').checked = s.scr.mute;
  scrDisable();
  $('chkChimeJP').checked = s.chimeJP;
  $('chkChimeUS').checked = s.chimeUS;
  $('selChimeSec').value = [3, 5, 10, 15, 30].includes(s.chimeSec) ? String(s.chimeSec) : '5';
  $('chkCloseJP').checked = s.closeJP;
  $('chkCloseUS').checked = s.closeUS;
  $('selCloseSec').value = [3, 5, 10, 15, 30].includes(s.closeSec) ? String(s.closeSec) : '5';
  for (const k of VOICE_KEYS) $(VOICE_CHK[k]).checked = s[k];
  setChips('voiceJPIdx', s.voiceJPIdx);
  setChips('voiceUSIdx', s.voiceUSIdx);
  voiceDisable();
  $('chkDark').checked = s.theme === 'dark';
  $('chkDark').onchange = () => { document.documentElement.dataset.theme = $('chkDark').checked ? 'dark' : 'light'; };
  $('selColor').value = s.colorMode;
  $('selColor').onchange = () => { document.documentElement.dataset.color = $('selColor').value; }; // その場で色を確かめられるように
  seg('segFont', s.font, (v) => { $('segFont').dataset.v = v; document.documentElement.dataset.font = v; });
  $('segFont').dataset.v = s.font;
}

// 設定画面の入力内容（保存前）
function formValues() {
  const s = {};
  const clamp = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  s.interval = clamp($('inpInterval').value, 5, 300, 30);
  s.offHours = $('selOffHours').value;
  s.showCountdown = $('chkCountdown').checked;
  s.leftTf = $('segLeftTf').dataset.v; s.rightTf = $('segRightTf').dataset.v;
  s.leftBars = Number($('selLeftBars').value); s.rightBars = Number($('selRightBars').value);
  s.ind = { ma: $('chkMa').checked, bb: $('chkBb').checked, vol: $('chkVol').checked };
  s.ta = cleanTa({
    ma: Object.fromEntries(TF_KEYS.map((tf) => [tf, [0, 1, 2].map((i) => $(`taMa${tf}${i}`).value)])),
    maOn: [0, 1, 2].map((i) => $(`taOn${i}`).checked),
    bb: { n: $('taBbN').value, k: $('taBbK').value },
  });
  s.wakeLock = $('chkWake').checked;
  s.scr = cleanScr({ on: $('chkScr').checked, from: $('scrFrom').value.slice(0, 5) || settings.scr.from, to: $('scrTo').value.slice(0, 5) || settings.scr.to, min: $('selScrMin').value, mute: $('chkScrMute').checked });
  s.chimeJP = $('chkChimeJP').checked;
  s.chimeUS = $('chkChimeUS').checked;
  s.chimeSec = Number($('selChimeSec').value) || 5;
  s.closeJP = $('chkCloseJP').checked;
  s.closeUS = $('chkCloseUS').checked;
  s.closeSec = Number($('selCloseSec').value) || 5;
  for (const k of VOICE_KEYS) s[k] = $(VOICE_CHK[k]).checked;
  s.voiceJPIdx = chipValues('voiceJPIdx', VOICE_JP_IDX);
  s.voiceUSIdx = chipValues('voiceUSIdx', VOICE_US_IDX);
  s.theme = $('chkDark').checked ? 'dark' : 'light';
  s.colorMode = COLOR_MODES.includes($('selColor').value) ? $('selColor').value : 'jp'; s.font = $('segFont').dataset.v;
  return s;
}
const scrDisable = () => ['scrTimeRow', 'scrMinRow'].forEach((id) => $(id).classList.toggle('off', !$('chkScr').checked));
$('chkScr').addEventListener('change', scrDisable);
// 今すぐ消す：時間帯の設定が OFF でも使える。触るまで暗いまま。変えかけの設定が無ければ、株価・チャート画面に戻しておく
$('btnScrNow').addEventListener('click', () => {
  const mute = $('chkScrMute').checked;
  if ($('btnSave').hidden) closeSettings(false);
  setScreenOff(true, { mute, sched: false });
});
function readSettings() { Object.assign(settings, formValues()); }
function fillTa(ta) {
  for (const tf of TF_KEYS) for (let i = 0; i < 3; i++) $(`taMa${tf}${i}`).value = ta.ma[tf][i];
  for (let i = 0; i < 3; i++) $(`taOn${i}`).checked = ta.maOn[i];
  $('taBbN').value = ta.bb.n; $('taBbK').value = ta.bb.k;
}
$('taReset').addEventListener('click', () => { fillTa(cleanTa(null)); setTimeout(updateDirty, 0); });

// 右側の設定を変更したときだけ「設定を保存して戻る」ボタンを出す
// （銘柄の登録・削除・並び替え・表示対象・名前・アラートは、その場で保存しているので対象外）
let snapForm = '';
function takeSnapshot() { snapForm = JSON.stringify(formValues()); updateDirty(); }
function updateDirty() {
  if (!st.settingsOpen) return;
  const dirty = JSON.stringify(formValues()) !== snapForm;
  $('btnSave').hidden = !dirty;
}
['input', 'change', 'click'].forEach((ev) => $('settings').addEventListener(ev, () => setTimeout(updateDirty, 0)));

/* ---------------- 銘柄一覧 ---------------- */
/* 登録銘柄一覧の表。銘柄が多いと作るのに時間がかかるので、
   最初の LIST_FIRST 行だけすぐに作り、残りは画面を止めないよう少しずつ足す。 */
const LIST_FIRST = 60, LIST_CHUNK = 150;
const nextPaint = (fn) => requestAnimationFrame(() => setTimeout(fn, 0)); // 次の描画が終わった後に
const listRendered = { sig: '', gen: 0, done: true };
/* 登録銘柄が多いとき（LW_MIN 銘柄を超えるとき）の表：行はすべて置いたまま、見えている所から遠い行は出さず（far）、
   その分の高さを上下の空き行（lwTop・lwBot）で埋める。設定画面を開く・アラート設定や全銘柄一覧に切り替えるたびに、
   999行すべての配置を計算し直して画面が重くならないように。並び替え・アラート・読み上げの操作は、今までどおりすべての行が対象 */
const LW_MIN = 100, LW_PAD = 30; // 見えている行の前後に出しておく行数
const lw = { on: false, a: 0, b: 0, h: 44, shown: new Set(), raf: 0 };
function lwReset(on, first) {
  lw.on = on;
  lw.a = 0; lw.b = first;
  lw.shown = new Set([...$('listBody').children].slice(0, first));
  if (!on) { $('lwTop').hidden = $('lwBot').hidden = true; document.querySelectorAll('table.list thead th').forEach((th) => { th.style.minWidth = ''; }); }
}
// remeasure：行の高さを測り直す（設定画面を開いた・表示の切り替え・作り直しのあと）
function lwApply(remeasure = false, force = false) {
  if (!lw.on) return;
  const wrap = $('tableWrap'), rows = $('listBody').children, n = rows.length;
  const visible = !$('settings').classList.contains('is-closed') && wrap.clientHeight > 0;
  if (remeasure && visible) {
    lwWidths();
    let sum = 0, k = 0;
    for (const r of lw.shown) { const h = r.offsetHeight; if (h) { sum += h; k++; } if (k >= 40) break; }
    if (k) lw.h = sum / k;
  }
  const h = lw.h || 44;
  const view = visible ? wrap.clientHeight : innerHeight;
  const i0 = Math.min(Math.max(0, n - 1), Math.floor(Math.max(0, wrap.scrollTop) / h));
  const a = Math.max(0, i0 - LW_PAD), b = Math.min(n, i0 + Math.ceil(view / h) + LW_PAD);
  if (!remeasure && !force && a === lw.a && b === lw.b) return;
  // 並び替えで持ち上げている行・入力中の行は、範囲の外でも出したまま
  const keep = (r) => r.classList.contains('drag-placeholder') || r.contains(document.activeElement);
  const next = new Set(), extra = [];
  for (let i = a; i < b; i++) if (rows[i]) next.add(rows[i]);
  for (const r of lw.shown) if (!next.has(r) && r.parentNode && keep(r)) { next.add(r); extra.push(r); }
  for (const r of lw.shown) if (!next.has(r)) r.classList.add('far');
  for (const r of next) if (!lw.shown.has(r)) r.classList.remove('far');
  lw.shown = next; lw.a = a; lw.b = b;
  // 空き行の高さ：出していない行の数×行の高さ（まだ表に足していない行も含める）
  let above = a, below = list.length - b;
  for (const r of extra) { const i = Array.prototype.indexOf.call(rows, r); if (i < a) above--; else if (i >= b) below--; }
  const sp = (id, cnt) => { const el = $(id); el.hidden = cnt <= 0; if (cnt > 0) el.firstElementChild.firstElementChild.style.height = `${Math.round(cnt * h)}px`; };
  sp('lwTop', above); sp('lwBot', below);
}
/* 列の幅：出している行だけで決まると、スクロールで列の幅が変わってしまう。
   幅が広くなりそうな行（コード＋印・銘柄名・現在値の文字が長い行）を一瞬だけ出して列の幅を測り、各列の最小の幅にする（描く前に戻すので画面には出ない） */
const textW = (t) => { let w = 0; for (const ch of String(t)) w += ch.charCodeAt(0) < 0x2000 ? 1 : 2; return w; };
function lwWidths() {
  const rows = $('listBody').children, ths = [...document.querySelectorAll('table.list thead th')];
  const score = [(r) => textW(r.cells[1]?.textContent || ''), (r) => textW(r.cells[2]?.textContent || ''), (r) => textW(r.cells[3]?.textContent || '')];
  const top = score.map(() => []); // 列ごとに上位3行
  for (const r of rows) score.forEach((f, k) => {
    const v = f(r), t = top[k];
    if (t.length < 3 || v > t[t.length - 1].v) { t.push({ r, v }); t.sort((x, y) => y.v - x.v); t.length = Math.min(3, t.length); }
  });
  const tmp = [...new Set(top.flat().map((x) => x.r))].filter((r) => r.classList.contains('far'));
  ths.forEach((th) => { th.style.minWidth = ''; });
  tmp.forEach((r) => r.classList.remove('far'));
  const ws = ths.map((th) => th.getBoundingClientRect().width);
  tmp.forEach((r) => r.classList.add('far'));
  ths.forEach((th, i) => { if (ws[i]) th.style.minWidth = `${ws[i]}px`; });
}
const lwRefresh = () => { if (lw.on) nextPaint(() => lwApply(true)); };
$('tableWrap').addEventListener('scroll', () => {
  if (lw.on && !lw.raf) lw.raf = requestAnimationFrame(() => { lw.raf = 0; lwApply(); });
}, { passive: true });
window.addEventListener('resize', lwRefresh);
const listSig = () => JSON.stringify([list, [...D.noDataSet()], [...D.gaveUpSet()]]);
function renderList() {
  $('listCount').textContent = `(${list.length}/${MAX_SYMBOLS})`;
  const noData = D.noDataSet();
  const gaveUp = D.gaveUpSet();
  const spkSet = new Set(settings.spk.codes);
  listRendered.sig = listSig();
  const gen = ++listRendered.gen;
  const many = list.length > LW_MIN;
  const html = list.map((x, i) => `
    <tr${many && i >= LIST_FIRST ? ' class="far"' : ''} data-code="${esc(x.code)}">
      <td class="c-no"><span class="grip" title="ドラッグで並び替え"><svg class="ico"><use href="#i-grip"/></svg></span><span class="no">${String(i + 1).padStart(3, '0')}</span></td>
      <td class="c-code num">${esc(x.code)}${isIndex(x.code) ? `<span class="tag idx">${kindTag(x.code)}</span>` : isUS(x.code) ? '<span class="tag">米</span>' : ''}${x.tk ? auxTag(x.code) : ''}${noData.has(x.code) ? '<span class="tag nd" title="Yahoo にこの銘柄のデータがありません（上場廃止・コード違いの可能性）。今日は取りに行きません">データなし</span>' : gaveUp.has(x.code) ? '<span class="tag nd" title="取得の失敗が5回続いたため、今日はこの銘柄を取りに行きません（明日また試します）">取得失敗</span>' : ''}</td>
      <td class="c-name"><span class="nm-code num">${esc(x.code)}</span><button type="button" class="link go" title="この銘柄のチャートを表示">${esc(x.name || '（名称未設定）')}</button></td>
      <td class="c-price r"></td>
      <td class="c-target"><div class="tgt-box"><input class="tgt" type="text" autocomplete="off" enterkeyhint="done" placeholder="株価を入力" aria-label="${esc(x.code)} の設定株価"><span class="tgt-dir"></span></div></td>
      <td class="c-alert"><label class="switch"><input type="checkbox" class="alert-tg" aria-label="${esc(x.code)} のアラート"><i></i></label></td>
      <td class="c-edit"><button type="button" class="icon-btn rename" aria-label="${esc(x.code)} の表示名を変更" title="表示名を変更"><svg class="ico"><use href="#i-pencil"/></svg></button></td>
      <td class="c-sw"><label class="switch"><input type="checkbox" class="toggle" ${x.enabled ? 'checked' : ''}><i></i></label></td>
      <td class="c-del"><button class="icon-btn danger del" aria-label="削除"><svg class="ico"><use href="#i-trash"/></svg></button><button class="icon-btn clr" aria-label="${esc(x.code)} の設定株価を消す" title="設定株価を消す"><svg class="ico"><use href="#i-eraser"/></svg></button></td>
      <td class="c-speak">${spkAllowed(x.code) ? `<label class="switch"><input type="checkbox" class="spk-tg" aria-label="${esc(x.code)} を読み上げる"${spkSet.has(x.code) ? ' checked' : ''}><i></i></label>` : ''}</td>
    </tr>`);
  $('btnAdd').disabled = regCount() >= MAX_SYMBOLS;
  const body = $('listBody');
  const rows = body.children;
  const items = list.slice();
  body.innerHTML = html.slice(0, LIST_FIRST).join('');
  for (let i = 0; i < rows.length; i++) updateAlertRow(items[i].code, rows[i], items[i]);
  lwReset(many, Math.min(LIST_FIRST, html.length));
  lwApply(true);
  listRendered.done = html.length <= LIST_FIRST;
  let at = LIST_FIRST;
  const more = () => {
    if (gen !== listRendered.gen || at >= html.length) return;
    body.insertAdjacentHTML('beforeend', html.slice(at, at + LIST_CHUNK).join(''));
    for (let i = at; i < Math.min(at + LIST_CHUNK, items.length); i++) updateAlertRow(items[i].code, rows[i], items[i]);
    at += LIST_CHUNK;
    lwApply(true);
    if (at >= html.length) listRendered.done = true; else nextPaint(more);
  };
  if (!listRendered.done) nextPaint(more); // 先に画面を出してから続きを足す
  if (alertMode) fillQuotes();
}

/* 起動後の空き時間に、設定画面（登録銘柄一覧の表を含む）を見えないまま1回だけ組み立てて配置を計算しておく。
   最初に ≡ を押したときも、すぐに設定画面が出る。 */
function prewarmSettings() {
  if (st.settingsOpen || document.hidden) return;
  if (listSig() !== listRendered.sig) renderList();
  const el = $('settings');
  const wait = () => {
    if (st.settingsOpen) return;
    if (!listRendered.done) { setTimeout(wait, 100); return; }
    fillSettings();
    el.classList.add('prewarm');
    void el.offsetHeight; // 配置を計算させる
    nextPaint(() => el.classList.remove('prewarm'));
  };
  nextPaint(wait);
}
(window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => setTimeout(prewarmSettings, 2500), { timeout: 8000 });

function renumber() {
  $('listBody').querySelectorAll('tr').forEach((tr, i) => { tr.querySelector('.no').textContent = String(i + 1).padStart(3, '0'); });
}

$('listBody').addEventListener('change', (e) => {
  if (e.target.classList.contains('spk-tg')) { spkToggle(e.target); return; }
  if (!e.target.classList.contains('toggle')) return;
  const code = e.target.closest('tr').dataset.code;
  const item = list.find((x) => x.code === code);
  item.enabled = e.target.checked;
  if (item.enabled && item.tk) { delete item.tk; renderList(); } // 表示対象にしたら、ふつうの登録銘柄として扱う
  saveList();
});

$('listBody').addEventListener('click', (e) => {
  const tr = e.target.closest('tr');
  if (!tr) return;
  const code = tr.dataset.code;
  const item = list.find((x) => x.code === code);
  if (e.target.closest('.clr')) {
    // アラート設定の消しゴム：設定株価を消してアラートを OFF にする（銘柄は消さない）
    delete item.alertPrice;
    delete item.alertOn;
    saveList();
    updateAlertRow(code);
    return;
  }
  if (e.target.closest('.del')) {
    // 指数は別枠なので、登録銘柄から消してもティッカー・指数ボードはそのまま。ほかの銘柄は、そちらからも外す
    const free = freeIdx(code);
    const used = auxCodes().has(code), inTk = used && !free;
    ask(`${code} ${item.name} を一覧から削除しますか？${inTk ? '（ティッカー・指数ボードからも外します）' : used ? '（ティッカー・指数ボードにはそのまま表示します）' : ''}`, { ok: '削除する', danger: true }).then((yes) => {
      if (!yes) return;
      list = list.filter((x) => x.code !== code);
      if (inTk) { settings.tk.pats = settings.tk.pats.map((p) => p.filter((c) => c !== code)); settings.board.codes = settings.board.codes.filter((c) => c !== code); save(KEY.settings, settings); }
      saveList();
      renderList();
      if (inTk) updateTicker();
    });
  } else if (e.target.closest('.rename')) {
    // 鉛筆：表示名の変更（空にすると、辞書の名前に戻す）
    ask(`${code} の表示名`, { input: item.name || '' }).then((name) => {
      if (name == null || !list.includes(item)) return; // 入力中に削除された などのときは何もしない
      item.name = name.trim() || lookupName(code) || '';
      saveList();
      renderList();
      if (st.code === code && stages[front].entries) stages[front].code = null; // チャート画面の銘柄名も新しくする
      tickerQuote(code);
    });
  } else if (e.target.closest('.go')) {
    openFromList(code);
  }
});

/* ---------------- アラート ----------------
   ・判定に使う株価は、いつもの表示・先読み・まとめて取得で届いたものだけ（アラートのための通信はしない）
   ・前回の現在値 → 今回の現在値 の間に設定株価をまたいだら通知し、その銘柄のアラートを自動で OFF にする
   ・設定株価は全角・半角どちらでも入力でき、表示は半角（桁区切り付き）にそろえる */
// 銘柄ごとの最新の現在値・前日比・データの時刻（アラート判定・現在値の列・全銘柄一覧で使う小さな控え）
//  日足のデータ（1銘柄あたり数十KB）を毎回読まずに済むよう、届いた値だけを覚えておく
const QUOTE_KEY = DEMO ? 'tm.quotecache.demo.v1' : 'tm.quotecache.v1';
// 控えは形を確かめてから使う（壊れた値・想定外の項目が混ざっても、表示や判定がおかしくならないように）
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
function cleanQuotes(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (k === '__proto__' || !v || typeof v !== 'object' || numOrNull(v.price) == null) continue;
    out[k] = { price: v.price, chg: numOrNull(v.chg), pct: numOrNull(v.pct), time: numOrNull(v.time), fetchedAt: numOrNull(v.fetchedAt) };
    if (v.pct === undefined) delete out[k].pct; // 前日比の無い旧版の控え（保存済みのデータから読み直す目印）
  }
  return out;
}
const quotes = cleanQuotes(load(QUOTE_KEY, null));
{
  // 旧版の控え（現在値だけ）を引き継ぐ
  const old = load(DEMO ? 'tm.prices.demo.v1' : 'tm.prices.v1', null);
  if (old) {
    for (const [k, v] of Object.entries(old)) if (!quotes[k] && Number.isFinite(v)) quotes[k] = { price: v };
    try { localStorage.removeItem(DEMO ? 'tm.prices.demo.v1' : 'tm.prices.v1'); } catch { /* ignore */ }
  }
}
const priceOf = (code) => quotes[code]?.price ?? null;
window.addEventListener('storage', (e) => {
  if (e.key !== QUOTE_KEY || !e.newValue || D.amLeader()) return;
  try { Object.assign(quotes, cleanQuotes(JSON.parse(e.newValue))); } catch { return; }
  if (overviewMode) scheduleOverview();
  if (st.settingsOpen && alertMode) list.forEach((x) => updateAlertRow(x.code));
  if (!settings.tk.sync) ticker.refresh();
});
let saveQuotesTimer = null;
function saveQuotes() {
  clearTimeout(saveQuotesTimer);
  saveQuotesTimer = setTimeout(() => {
    const keep = new Set([...list.map((x) => x.code), ...auxCodes()]);
    for (const k of Object.keys(quotes)) if (!keep.has(k)) delete quotes[k];
    save(QUOTE_KEY, quotes);
  }, 1500);
}
const slimQuote = (q) => ({ price: q.price, chg: q.chg ?? null, pct: q.pct ?? null, time: q.time ?? null, fetchedAt: q.fetchedAt ?? null });
// 控えに無い（または前日比の無い旧版の控えしかない）銘柄だけ、保存済みのデータから1件ずつ読む（通信しない）
async function ensureQuote(code) {
  const q = quotes[code];
  if (q && q.pct !== undefined) return;
  const v = await D.peekQuote(code);
  if (v?.price != null && quotes[code] === q) { quotes[code] = slimQuote(v); saveQuotes(); updateAlertRow(code); if (overviewMode) scheduleOverview(); tickerQuote(code); boardQuote(code); }
}
let fillingQuotes = false;
async function fillQuotes() {
  if (fillingQuotes) return;
  fillingQuotes = true;
  try { for (const x of [...list]) await ensureQuote(x.code); } finally { fillingQuotes = false; if (alertMode) lwRefresh(); } // 現在値が入って列の幅が変わるので
}

let alertMode = false;
function setAlertMode(on) {
  alertMode = on;
  $('settings').classList.toggle('alert-mode', on);
  $('btnAlertMode').setAttribute('aria-pressed', String(on));
  lwRefresh(); // 行の高さが変わる
  if (!on) { setSpeakMode(false); return; }
  fillSpk();
  $('chkAlertPopup').checked = settings.alertPopup;
  $('chkAlertSound').checked = settings.alertSound;
  $('selAlertSec').value = [5, 10, 15, 20, 30, 60].includes(settings.alertSec) ? String(settings.alertSec) : '10';
  fillQuotes();
}
$('btnAlertMode').addEventListener('click', () => setAlertMode(!alertMode));
$('btnAlertBack').addEventListener('click', () => setAlertMode(false));
$('btnAlertDone').addEventListener('click', () => closeSettings(false));
$('chkAlertPopup').addEventListener('change', (e) => { settings.alertPopup = e.target.checked; save(KEY.settings, settings); });
$('chkAlertSound').addEventListener('change', (e) => { settings.alertSound = e.target.checked; save(KEY.settings, settings); if (!e.target.checked) stopAlarm(); });
document.querySelectorAll('.chime-test').forEach((b) => b.addEventListener('click', () => {
  if (alarmPlaying() && alarmKind() === b.dataset.kind) { stopAlarm(); return; }
  // 試聴は、その欄で選んでいる鳴らす時間（回数）のとおりに鳴らす
  const sel = b.dataset.kind.endsWith('Close') ? $('selCloseSec') : $('selChimeSec');
  takeSound('bell');
  playAlarm(Number(sel.value) || 5, b.dataset.kind);
}));
['chkVoiceOn', 'chkVoiceAM', 'chkVoicePM', 'chkVoiceUS', 'chkVoiceHoli'].forEach((id) => $(id).addEventListener('change', voiceDisable));

// 試聴：今の日経平均・TOPIX(ETF) を取得して（30秒以内に取ったものはそのまま使う）、今の値を読む
let voiceTesting = false;
$('btnVoiceTest').addEventListener('click', async () => {
  unlockVoice();
  primeSpeech(true); // 押した瞬間に読み上げを使えるようにしておく（iPhone などは、触れた瞬間でないと許可されない）
  if (isVoicePlaying() || isSpeaking()) { stopVoice(); stopSpeech(); return; }
  if (spkActive || voiceTesting) return;
  stopAlarm();
  voiceTesting = true;
  const want = chipValues('voiceJPIdx', VOICE_JP_IDX);
  const q = {};
  try {
    if (want.length) toast('今の値を取得しています…');
    try { await within(D.refreshNow(want, 30e3), 30e3); } catch { /* 取れなければ保存済みの値 */ }
    for (const c of want) q[c] = await D.peekQuote(c);
  } finally { voiceTesting = false; }
  // 東証の取引時間中なら今の値（〜ています）、それ以外は直近の終値（〜ました）として読む
  const ok = await announce(['am', 'lunch', 'pm'].includes(M.marketPhase(Date.now(), 'JP').code) ? 'now' : 'last', jpVoiceItems(q));
  if (ok === null && want.length) toast('今の値を取得できませんでした。通信の状態を確認してください');
  else if (!want.length) toast('読む指数を選んでください');
});
$('btnVoiceTestUS').addEventListener('click', async () => {
  unlockVoice();
  primeSpeech(true);
  if (isVoicePlaying() || isSpeaking()) { stopVoice(); stopSpeech(); return; }
  if (voiceBusy || spkActive || voiceTesting) return;
  const want = chipValues('voiceUSIdx', VOICE_US_IDX);
  if (!want.length) { toast('読む指数を選んでください'); return; }
  stopAlarm();
  // 保存済みの値（ティッカー・指数ボードと共有）で読む。まだデータの無い指数（登録していない指数など）だけ取りに行く
  const q = {};
  voiceTesting = true;
  try {
    for (const c of want) q[c] = await D.peekQuote(c);
    const miss = want.filter((c) => !q[c]);
    if (miss.length) {
      toast('値を取得しています…');
      try { await within(D.refreshNow(miss, 30e3), 30e3); } catch { /* 取れなければ読める分だけ */ }
      for (const c of miss) q[c] = await D.peekQuote(c);
    }
  } finally { voiceTesting = false; }
  if (!want.some((c) => q[c]?.price != null)) { toast('選んだ指数の値を取得できませんでした。通信の状態を確認してください'); return; }
  await announceUS(usVoiceItems(q));
});
// 試聴：今日からあとの祝日・記念日・新年を、押すたびに近い順で1つずつ（通信は声の部品だけ）
let holiTestAt = 0;
$('btnVoiceTestHoli').addEventListener('click', async () => {
  unlockVoice();
  primeSpeech(true);
  if (isVoicePlaying() || isSpeaking()) { stopVoice(); stopSpeech(); return; }
  if (voiceBusy || spkActive || voiceTesting) return;
  stopAlarm();
  let t = Math.max(holiTestAt, dayStart(Date.now())), g = null;
  for (let i = 0; i < 400 && !(g = greetingToday(t)); i++) t += 86400e3;
  if (!g) { holiTestAt = 0; return; }
  holiTestAt = t + 86400e3;
  const p = M.jst(t);
  toast(`${p.m}月${p.d}日：${g.label}`);
  voiceTesting = true;
  try { await sayPlan(morningPlan([], g.clips), g.lines, { chime: g.chime() }); } finally { voiceTesting = false; }
});
$('selAlertSec').addEventListener('change', (e) => { settings.alertSec = Number(e.target.value) || DEFAULTS.alertSec; save(KEY.settings, settings); });

/* ---------------- 個別株の読み上げの設定（アラート設定の画面。変えたらすぐ保存） ---------------- */
// 読み上げられる銘柄：一覧のすべて（日本株・米国株・指数・先物・為替・暗号資産）
function spkAllowed(code) { return isIndex(code) || JP_RE.test(code) || US_RE.test(code); }
// 値の読み方（voice.js の voicePlanStock の unit）。円・ドルで言うのが自然なものだけ値を読み、ほかは前日比率だけ
const SPK_YEN = new Set(['^N225', '^N500', 'NIY=F', 'NKD=F']);
const SPK_USD = new Set(['GC=F', 'SI=F', 'PL=F', 'PA=F', 'CL=F', 'BZ=F', 'HG=F']);
function spkUnit(code) {
  if (!isIndex(code)) return isUS(code) ? 'usd' : 'yen';
  if (SPK_YEN.has(code)) return 'yen';
  if (code === '^DJI' || code === 'YM=F') return 'usdInt';
  if (SPK_USD.has(code)) return 'usd';
  const cat = categoryOf(code);
  if (cat === 'crypto') return code.endsWith('-JPY') ? 'yen' : 'usd';
  if (cat === 'fx') return code.endsWith('JPY=X') ? 'yenPct' : 'pct';
  return 'pct';
}
function spkSave() { save(KEY.settings, settings); }
function spkCountText() { $('spkCount').textContent = String(spkCodes().length); $('spkMax').textContent = String(SPK_MAX); }
function fillSpk() {
  const k = settings.spk;
  $('chkSpkOn').checked = k.on;
  $('selSpkN').value = String(k.n);
  [0, 1, 2].forEach((i) => { const el = $(`spkT${i}`); el.value = k.times[i]; el.hidden = i >= k.n; });
  $('selSpkDays').value = k.days;
  $('spkDow').hidden = k.days !== 'dow';
  $('spkDow').querySelectorAll('input').forEach((el) => { el.checked = k.dow.includes(Number(el.value)); });
  $('spkSection').querySelectorAll('.row').forEach((r, i) => { if (i) r.classList.toggle('off', !k.on); });
  spkCountText();
}
let speakMode = false;
function setSpeakMode(on) {
  speakMode = on;
  $('settings').classList.toggle('speak-mode', on);
  $('btnSpkPick').setAttribute('aria-pressed', String(on));
  lwRefresh();
  if (!on) return;
  // 一覧から消した銘柄は、読み上げの銘柄からも外す
  const keep = spkCodes();
  if (keep.length !== settings.spk.codes.length) { settings.spk.codes = keep; spkSave(); }
  const set = new Set(keep);
  $('listBody').querySelectorAll('.spk-tg').forEach((el) => { el.checked = set.has(el.closest('tr').dataset.code); });
  spkCountText();
}
function spkToggle(el) {
  const code = el.closest('tr').dataset.code;
  const k = settings.spk;
  k.codes = spkCodes().filter((c) => c !== code);
  if (el.checked) {
    if (k.codes.length >= SPK_MAX) { el.checked = false; toast(`読み上げる銘柄は${SPK_MAX}銘柄までです`); }
    else k.codes.push(code);
  }
  spkSave();
  spkCountText();
}
$('btnSpkPick').addEventListener('click', () => setSpeakMode(!speakMode));
$('chkSpkOn').addEventListener('change', (e) => { settings.spk.on = e.target.checked; spkSave(); fillSpk(); });
$('selSpkN').addEventListener('change', (e) => { settings.spk.n = Number(e.target.value) || 1; spkSave(); fillSpk(); });
[0, 1, 2].forEach((i) => $(`spkT${i}`).addEventListener('change', (e) => {
  const v = e.target.value;
  if (/^([01]\d|2[0-3]):[0-5]\d/.test(v)) { settings.spk.times[i] = v.slice(0, 5); spkSave(); } else e.target.value = settings.spk.times[i]; // 空にしたときは元に戻す
}));
$('selSpkDays').addEventListener('change', (e) => { settings.spk.days = e.target.value; spkSave(); fillSpk(); });
$('spkDow').addEventListener('change', () => {
  settings.spk.dow = [...$('spkDow').querySelectorAll('input:checked')].map((el) => Number(el.value)).sort();
  spkSave();
});
$('btnSpkTest').addEventListener('click', async () => {
  unlockVoice();
  primeSpeech(true);
  if (isVoicePlaying() || isSpeaking()) { spkStop = true; stopVoice(); stopSpeech(); return; }
  if (voiceBusy || spkActive || voiceTesting) return;
  stopAlarm();
  const codes = spkCodes();
  if (!codes.length) { toast('「読み上げ銘柄設定」で、読み上げる銘柄を選んでください'); return; }
  await announceStocks(codes, { test: true }); // 保存済みの値で読む（通信しない）
});

const rowOf = (code) => $('listBody').querySelector(`tr[data-code="${CSS.escape(code)}"]`);
function updateAlertRow(code, tr = rowOf(code), x = list.find((i) => i.code === code)) {
  if (!tr || !x) return;
  const us = dec2(code);
  const cur = priceOf(code);
  // 変わった所だけ書き換える（999銘柄を開くたびに全部書き換えると、画面の再計算で設定画面が重くなる）
  const key = `${cur}|${x.alertOn ? 1 : 0}|${x.alertPrice ?? ''}`;
  if (tr._k === key && document.activeElement?.closest?.('tr') !== tr) return;
  tr._k = key;
  setIf(tr.querySelector('.c-price'), 'textContent', cur != null ? fmtNum(cur, us) : '—');
  const on = !!x.alertOn;
  setIf(tr.querySelector('.alert-tg'), 'checked', on);
  const inp = tr.querySelector('.tgt');
  setIf(inp, 'disabled', !on); // アラートが OFF の間は入力できない
  if (document.activeElement !== inp) setIf(inp, 'value', x.alertPrice ? fmtNum(x.alertPrice, us) : '');
  const box = tr.querySelector('.tgt-box');
  if (box.classList.contains('off') !== !on) box.classList.toggle('off', !on);
  setIf(tr.querySelector('.clr'), 'disabled', !x.alertPrice && !on);
  // ▲：今より上に設定（上抜けで通知） ／ ▼：今より下に設定（下抜けで通知）
  const T = x.alertPrice;
  const d = T && cur != null ? (T > cur ? 'up' : T < cur ? 'down' : '') : '';
  const dir = tr.querySelector('.tgt-dir');
  setIf(dir, 'textContent', d === 'up' ? '▲' : d === 'down' ? '▼' : '');
  setIf(dir, 'className', `tgt-dir ${d}`);
  setIf(dir, 'title', d === 'up' ? '上抜けで通知' : d === 'down' ? '下抜けで通知' : '');
}
function commitTarget(x, inp) {
  const v = parsePrice(inp.value);
  if (Number.isNaN(v)) {
    toast('設定株価は数字で入力してください');
    inp.value = x.alertPrice ? fmtNum(x.alertPrice, dec2(x.code)) : '';
    return;
  }
  if (v == null) delete x.alertPrice; else x.alertPrice = v;
  saveList();
  inp.value = v == null ? '' : fmtNum(v, dec2(x.code));
  updateAlertRow(x.code);
}
$('listBody').addEventListener('change', (e) => {
  const tr = e.target.closest('tr');
  const x = tr && list.find((i) => i.code === tr.dataset.code);
  if (!x) return;
  if (e.target.classList.contains('alert-tg')) {
    if (e.target.checked) x.alertOn = true; else delete x.alertOn;
    saveList();
    updateAlertRow(x.code);
    if (x.alertOn) {
      ensureQuote(x.code);
      if (!x.alertPrice) setTimeout(() => tr.querySelector('.tgt').focus(), 0);
    }
  } else if (e.target.classList.contains('tgt')) {
    commitTarget(x, e.target);
  }
});
$('listBody').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.classList.contains('tgt')) { e.preventDefault(); e.target.blur(); }
});

function fireAlert(x, dir, price) {
  const target = x.alertPrice;
  delete x.alertOn; // 1回通知したら OFF（設定株価の付近で上下しても何度も鳴らないように）
  saveList();
  if (settings.alertPopup) showAlertCard({ code: x.code, name: x.name, target, price, dir, at: Date.now(), us: isUS(x.code), idx: isIndex(x.code) });
  if (settings.alertSound) { takeSound('alert'); playAlarm(settings.alertSec); } // 設定した秒数だけ鳴らす（通知を消すと止まる）
}
D.onPrice((code, price, q) => {
  const prev = priceOf(code);
  const x = list.find((i) => i.code === code);
  // 音・通知を止めている間に設定株価をまたいだ値は、控えを書き換えない（明るくなってから、またいだことに気付いて知らせるため）
  if (muted() && x?.alertOn && x.alertPrice && crossed(prev, price, x.alertPrice)) return;
  quotes[code] = slimQuote(q);
  saveQuotes();
  if (x?.alertOn && x.alertPrice) {
    const dir = crossed(prev, price, x.alertPrice);
    if (dir) fireAlert(x, dir, price);
  }
  if (st.settingsOpen) updateAlertRow(code);
  if (overviewMode) updateTile(code);
  tickerQuote(code);
  boardQuote(code);
});
initAlertCards($('alertStack'));
(async () => { for (const x of list) if (x.alertOn) await ensureQuote(x.code); })();

/* ---------------- 全銘柄一覧（タイル表示） ----------------
   保存済みのデータから現在値・前日比を並べる。開いたときだけ、古くなった銘柄をまとめて最新にする（ovRefresh。10分に1回・最大100銘柄）。
   表示中に新しい株価が届いたタイルは、その場で書き換える。 */
let overviewMode = false;
let ovSort = 'list';
let ovTimer = null;
// 描き直しはまとめて1回に（株価がいくつも続けて届いたときに、何度も描き直さないように）
function scheduleOverview() {
  clearTimeout(ovTimer);
  ovTimer = setTimeout(() => {
    if (!overviewMode) return;
    // チャート一覧では、チャートは描き直さず前日比の文字と集計だけ書き換える（重くしない）
    if (ovCharts) { ovList().forEach((x) => updateTile(x.code)); renderOvSum(); } else renderOverview();
  }, 300);
}
function setOverview(on) {
  overviewMode = on;
  $('settings').classList.toggle('overview-mode', on);
  if (!on) { ocClear(); lwRefresh(); return; }
  seg('segOvSort', ovSort, (v) => { ovSort = v; renderOverview(); });
  seg('segOvTf', ovTf, (v) => { ovTf = v; ovPeriodOptions(); renderOverview(); });
  ovPeriodOptions();
  renderOverview();
  fillQuotes(); // 控えに無い銘柄だけ読み、そろった分から表示する
  ovRefresh();
}
/* 全銘柄一覧を開いたとき、取引中（または引け後の値がまだ）で古くなった銘柄を、20銘柄ずつまとめて最新にする（最大100銘柄）。
   自動切替に入っていない銘柄（表示対象OFF など）も最新の値で見られるように。開くたびに通信しないよう、10分に1回まで */
let ovRefreshAt = 0;
let ovRefreshOff = false; // その回に、表示対象OFFの銘柄も対象にしたか（あとから「OFF銘柄：表示」にしたときに取るため）
function ovRefresh() {
  const now = Date.now();
  if (DEMO || (now - ovRefreshAt < 10 * 60e3 && (ovRefreshOff || !settings.ovOff))) return;
  ovRefreshAt = now;
  ovRefreshOff = settings.ovOff;
  // 表示対象OFFの指数で、ティッカー・指数ボードにも出していないものは取らない
  const used = new Set([...feedCodes(), ...activeCodes()]);
  const codes = ovList().filter((x) => x.enabled || x.alertOn || !freeIdx(x.code) || used.has(x.code)).map((x) => x.code);
  D.refreshBatch(codes, { max: 100, bg: true }).catch(() => {});
}
// 全銘柄一覧に出す銘柄（「OFF銘柄：非表示」なら、表示対象ONの銘柄だけ）
const ovList = () => (settings.ovOff ? list : list.filter((x) => x.enabled));
function ovOffButton() {
  $('btnOvOff').setAttribute('aria-pressed', String(settings.ovOff));
  setIf($('btnOvOff').querySelector('span'), 'textContent', `OFF銘柄：${settings.ovOff ? '表示' : '非表示'}`);
}
$('btnOvOff').addEventListener('click', () => {
  settings.ovOff = !settings.ovOff;
  save(KEY.settings, settings);
  renderOverview();
  ovRefresh();
});
$('btnOvChart').addEventListener('click', () => {
  ovCharts = !ovCharts;
  renderOverview();
});

/* チャート一覧（2列）：保存済みのデータだけで描く（この画面のための通信はしない）。
   重くならないように
   ・画面に近づいたカードだけ描き、離れたら消す（同時に描くのは最大 OC_LIVE 枚）
   ・スクロール中は描き始めを少し待ち、1回に1枚ずつ描く */
let ovCharts = false;
let ovTf = '1d';
const OC_LIVE = 16;
// 表示期間の選択肢は、設定画面のチャートの「初期表示期間」と同じ（その場で保存）
function ovPeriodOptions() {
  const sel = $('selOvBars');
  sel.innerHTML = D.TF[ovTf].periods.map(([n, l]) => `<option value="${n}">${l}</option>`).join('');
  sel.value = String(settings.ovBars[ovTf]);
}
$('selOvBars').addEventListener('change', () => {
  settings.ovBars[ovTf] = Number($('selOvBars').value);
  save(KEY.settings, settings);
  renderOverview();
});
// チャートの縦横比：株価画面のチャートの高さの約0.7倍（横長すぎ・縦長すぎにはしない）。
// さらに、カード1枚（見出し＋チャート）が一覧の画面の高さに収まるようにする
const OC_HEIGHT = 0.7;
function ocAspect() {
  const box = stages[front].root.querySelector('.chart-box');
  const w = box?.clientWidth, h = box?.clientHeight;
  let ar = w && h ? Math.min(1.6, Math.max(0.75, w / h)) / OC_HEIGHT : 1.4;
  const wrap = $('ovCharts');
  const cs = getComputedStyle(wrap);
  const cols = cs.gridTemplateColumns.split(' ').length || 1;
  const gap = parseFloat(cs.columnGap) || 0;
  const colW = (wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - gap * (cols - 1)) / cols;
  const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const availH = wrap.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - fs * 2.2; // 見出しの分を引く
  if (colW > 0 && availH > 80) ar = Math.max(ar, colW / availH);
  wrap.style.setProperty('--oc-ar', ar.toFixed(3));
}
const ocLive = new Map(); // code -> { chart, el }
let ocObs = null;
let ocQueue = [];
let ocBusy = false;
let ocGen = 0;
function ocClear() {
  ocGen++;
  ocObs?.disconnect();
  ocObs = null;
  ocQueue = [];
  for (const v of ocLive.values()) v.chart?.destroy();
  ocLive.clear();
  $('ovCharts').innerHTML = '';
}
// チャート一覧のカードの見出しの、現在値・前日比
function ocQuoteHtml(x) {
  const q = quotes[x.code];
  const us = isUS(x.code);
  const idx = isIndex(x.code);
  const qs = quoteStatus(x.code, q);
  const waiting = qs?.state === 'pending' || qs?.state === 'special';
  const pct = waiting || q?.pct == null ? null : q.pct;
  const d = pct == null ? '' : pct > 0 ? 'up' : pct < 0 ? 'down' : '';
  const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');
  const price = q?.price == null ? '' : `${ovMoney(q.price, us, idx)}${!us && !idx ? '<small>円</small>' : ''}`;
  const chg = qs?.state === 'pending' ? '−' : qs?.state === 'special' ? '特'
    : q?.chg == null ? '' : `${sign(q.chg)}${fmtNum(Math.abs(q.chg), us || idx, q.price)}${pct == null ? '' : ` (${sign(pct)}${Math.abs(pct).toFixed(2)}%)`}`;
  return `<span class="oc-quote"><span class="oc-price">${price}</span><span class="oc-pct ${d}">${chg}</span></span>`;
}
// カードを押しても株価画面には移らない（スクロールの途中で触れても画面が変わらないように）
function ocCardHtml(x) {
  return `<div class="oc-card" data-code="${esc(x.code)}">
    <div class="oc-head"><span class="oc-code">${esc(x.code)}</span><span class="oc-name">${esc(x.name || '（名称未設定）')}</span>${ocQuoteHtml(x)}</div>
    <div class="oc-box"><div class="oc-msg">　</div></div>
  </div>`;
}
async function renderCharts(rows) {
  ocClear();
  ocAspect();
  const gen = ocGen;
  const box = $('ovCharts');
  // 保存済みのチャートデータが無い銘柄は並べない（この画面では通信しないため描けない）
  const have = await D.storedCodes().catch(() => null);
  if (gen !== ocGen) return;
  const shown = have ? rows.filter((x) => have.has(x.code)) : rows;
  box.innerHTML = shown.map(ocCardHtml).join('') || `<p class="ov-empty">${rows.length ? 'チャートを描ける保存済みのデータがありません' : list.length ? '表示対象ONの銘柄がありません' : '登録銘柄がありません'}</p>`;
  ocObs = new IntersectionObserver((ents) => {
    for (const en of ents) {
      const code = en.target.dataset.code;
      if (en.isIntersecting) { if (!ocLive.has(code) && !ocQueue.includes(code)) ocQueue.push(code); }
      else {
        ocQueue = ocQueue.filter((c) => c !== code);
        const v = ocLive.get(code);
        if (v) { v.chart?.destroy(); ocLive.delete(code); en.target.querySelector('.oc-box').innerHTML = '<div class="oc-msg">　</div>'; }
      }
    }
    ocPump(gen);
  }, { root: box, rootMargin: '200px 0px' });
  box.querySelectorAll('.oc-card').forEach((el) => ocObs.observe(el));
}
async function ocPump(gen) {
  if (ocBusy) return;
  ocBusy = true;
  try {
    while (ocQueue.length && gen === ocGen && overviewMode && ovCharts) {
      const code = ocQueue.shift();
      const el = $('ovCharts').querySelector(`.oc-card[data-code="${CSS.escape(code)}"]`);
      if (!el || ocLive.has(code)) continue;
      // 同時に描くのは OC_LIVE 枚まで（多いときは古いものから消す）
      while (ocLive.size >= OC_LIVE) {
        const [old, v] = ocLive.entries().next().value;
        v.chart?.destroy();
        ocLive.delete(old);
        const oe = $('ovCharts').querySelector(`.oc-card[data-code="${CSS.escape(old)}"] .oc-box`);
        if (oe) oe.innerHTML = '<div class="oc-msg">　</div>';
      }
      const tf = ovTf;
      const all = await D.peekBars(code, tf); // 保存済みのデータだけ（通信しない）
      if (gen !== ocGen || tf !== ovTf) return;
      const boxEl = el.querySelector('.oc-box');
      if (!all?.length) { // 保存データが消えていた銘柄は、カードごと外す
        ocObs?.unobserve(el);
        el.remove();
        continue;
      }
      boxEl.innerHTML = '';
      const host = document.createElement('div');
      host.className = 'lc';
      boxEl.append(host);
      const n = settings.ovBars[tf];
      const bars = n > 0 ? all.slice(-n) : all;
      ocLive.set(code, { chart: miniChart(host, bars, tf, themeColors(), settings.ind, settings.ta) });
      await frames(1); // 1枚描くごとに画面を更新（スクロールを止めない）
    }
  } finally {
    ocBusy = false;
  }
}
$('btnOverview').addEventListener('click', () => setOverview(true));
$('btnOvBack').addEventListener('click', () => setOverview(false));
const ovMoney = (v, us, idx) => (v == null ? '—' : us ? `US$${fmtNum(v, true)}` : idx ? fmtNum(v, true) : fmtNum(v));
function tileHtml(x) {
  const q = quotes[x.code];
  const us = isUS(x.code);
  const idx = isIndex(x.code);
  const qs = quoteStatus(x.code, q);
  const waiting = qs?.state === 'pending' || qs?.state === 'special';
  const pct = waiting ? null : q?.pct;
  const dir = pct == null ? '' : pct > 0 ? 'up' : pct < 0 ? 'down' : '';
  // 色の濃さ：前日比 0〜5% を 8〜38% の濃さに（5%以上は同じ）
  const heat = dir ? 8 + (Math.min(Math.abs(pct), 5) / 5) * 30 : 0;
  const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');
  const chg = qs?.state === 'pending' ? '−' : qs?.state === 'special' ? '<b class="ov-sp">特</b>'
    : q?.chg == null ? '' : `${sign(q.chg)}${us || idx ? fmtNum(Math.abs(q.chg), true, q.price) : fmtNum(Math.abs(q.chg), false, q.price)}`;
  const lim = qs?.limit ? `<b class="ov-lim ${qs.limit === 'high' ? 'lim-high' : 'lim-low'}">${qs.limit === 'high' ? '高' : '安'}</b>` : '';
  const pctTxt = pct == null ? '' : `${sign(pct)}${Math.abs(pct).toFixed(2)}%`;
  const flags = `${x.alertOn ? '<svg class="ico" aria-label="アラート中"><use href="#i-bell"/></svg>' : ''}${idx ? `<span class="ov-badge">${kindTag(x.code)}</span>` : us ? '<span class="ov-badge">米</span>' : ''}${x.enabled || x.tk ? '' : '<span class="ov-badge">表示OFF</span>'}`; // ティッカー用の銘柄は、もともと自動切替に出さないので印を付けない
  return `<button type="button" class="ov-tile ${dir ? `t-${dir}` : ''}${x.enabled ? '' : ' off'}" data-code="${esc(x.code)}" style="--heat:${heat.toFixed(0)}%">
    <div class="ov-top"><span>${esc(x.code)}</span><span class="ov-flags">${flags}</span></div>
    <div class="ov-name">${esc(x.name || '（名称未設定）')}</div>
    <div class="ov-price">${q ? ovMoney(q.price, us, idx) : '<span class="ov-empty">データ未取得</span>'}${q && !us && !idx ? '<small>円</small>' : ''}</div>
    <div class="ov-chg"><span class="v">${chg}${lim}</span><span class="v pct-r">${pctTxt ? `(${pctTxt})` : ''}</span></div>
    <div class="ov-chg ov-pct"><span class="ov-time">${q?.time ? M.fmtStamp(q.time * 1000) : ''}</span></div>
  </button>`;
}
// 前日比（値と％）の行がタイルの幅に入りきらないときだけ、その行の文字を小さくする（大きな値の銘柄・狭い画面）
function fitChg(root) {
  if (!root) return;
  const rows = (Array.isArray(root) ? root : [root]).flatMap((el) => [...el.querySelectorAll('.ov-chg:not(.ov-pct)')]);
  const over = rows.map((r) => [r, r.scrollWidth, r.clientWidth]).filter(([, sw, cw]) => cw > 0 && sw > cw + 1) // まとめて測ってから
    .map(([r, sw, cw]) => [r, parseFloat(getComputedStyle(r).fontSize) * Math.max(0.6, (cw - 2) / sw), r.offsetHeight]);
  // まとめて書き換える。行の高さは元のまま（文字を小さくしても、下の行の位置が隣のタイルとずれないように）
  for (const [r, px, h] of over) { r.style.fontSize = `${px.toFixed(1)}px`; r.style.height = r.style.lineHeight = `${h}px`; }
}
/* 銘柄が多いとき（LW_MIN 超）：画面から遠いタイルは配置の計算を省き（CSS の content-visibility）、
   前日比の文字の大きさ合わせ（fitChg）も、画面に近づいたタイルだけに行う（999枚を一度に測ると、開くのに数秒かかるため） */
let ovFitIO = null;
function ovFitLazy(grid) {
  const first = grid.firstElementChild;
  if (first?.offsetHeight) grid.style.setProperty('--tile-h', `${first.offsetHeight}px`); // 出していないタイルの高さの見込み
  ovFitIO = new IntersectionObserver((es) => {
    const tiles = es.filter((e) => e.isIntersecting).map((e) => e.target);
    for (const t of tiles) ovFitIO.unobserve(t);
    if (tiles.length) fitChg(tiles);
  }, { root: grid, rootMargin: '300px 0px' });
  for (const t of grid.children) ovFitIO.observe(t);
}
function renderOverview() {
  const rows = [...ovList()];
  ovOffButton();
  const key = (x) => quotes[x.code]?.pct;
  if (ovSort !== 'list') {
    rows.sort((a, b) => {
      const pa = key(a), pb = key(b);
      if (pa == null) return pb == null ? 0 : 1; // データの無い銘柄は最後
      if (pb == null) return -1;
      return ovSort === 'up' ? pb - pa : pa - pb;
    });
  }
  $('btnOvChart').classList.toggle('on', ovCharts);
  $('btnOvChart').setAttribute('aria-pressed', String(ovCharts));
  $('ovChartTools').hidden = !ovCharts;
  $('ovGrid').hidden = ovCharts;
  $('ovCharts').hidden = !ovCharts;
  ovFitIO?.disconnect();
  if (ovCharts) { $('ovGrid').innerHTML = ''; renderCharts(rows); } else {
    ocClear();
    const grid = $('ovGrid');
    const many = rows.length > LW_MIN;
    grid.classList.toggle('many', many);
    grid.innerHTML = rows.map(tileHtml).join('') || `<p class="ov-empty">${list.length ? '表示対象ONの銘柄がありません' : '登録銘柄がありません'}</p>`;
    if (many) ovFitLazy(grid); else fitChg(grid);
  }
  renderOvSum();
}
function renderOvSum() {
  const key = (x) => quotes[x.code]?.pct;
  let up = 0, down = 0, flat = 0;
  const rows = ovList();
  for (const x of rows) { const v = key(x); if (v == null) continue; if (v > 0) up++; else if (v < 0) down++; else flat++; }
  $('ovCount').textContent = `(${rows.length}銘柄)`;
  $('ovSum').innerHTML = `<span>値上がり <b class="up">${up}</b></span><span>値下がり <b class="down">${down}</b></span><span>変わらず <b>${flat}</b></span>`;
}
function updateTile(code) {
  const x = list.find((i) => i.code === code);
  if (!x || !overviewMode) return;
  if (ovCharts) { // チャート一覧：前日比の文字だけ書き換える（チャートは描き直さない）
    const h = $('ovCharts').querySelector(`.oc-card[data-code="${CSS.escape(code)}"] .oc-quote`);
    if (h) { const html = ocQuoteHtml(x); if (html !== h.outerHTML) h.outerHTML = html; }
    return;
  }
  if (ovSort !== 'list') { scheduleOverview(); return; } // 並び順が変わるので全体を描き直す
  const el = $('ovGrid').querySelector(`[data-code="${CSS.escape(code)}"]`);
  if (el) { el.outerHTML = tileHtml(x); fitChg($('ovGrid').querySelector(`[data-code="${CSS.escape(code)}"]`)); }
}
/* 登録銘柄一覧で銘柄名を押したら、その銘柄の株価・チャートの画面へ（表示対象OFFの銘柄も表示する）。
   保存していない設定の変更があるときは、保存するかどうかを先に聞く（黙って捨てないように） */
let openingFromList = false;
async function openFromList(code) {
  if (openingFromList || !st.settingsOpen || !list.some((x) => x.code === code)) return;
  openingFromList = true;
  try {
    let apply = false;
    if (!$('btnSave').hidden) {
      const r = await ask('保存していない設定の変更があります。', { ok: '保存して移動', alt: '保存せずに移動', cancel: 'キャンセル' });
      if (!r) return;
      apply = r === true;
    }
    if (!st.settingsOpen || !list.some((x) => x.code === code)) return;
    if (overviewMode) setOverview(false);
    st.code = code;
    persistState();
    closeSettings(apply, { code });
  } finally { openingFromList = false; }
}

// タイルを押したら、その銘柄のチャートへ（チャート一覧のカードは押しても移らない）
$('ovGrid').addEventListener('click', (e) => {
  const t = e.target.closest('.ov-tile');
  if (!t) return;
  st.code = t.dataset.code;
  persistState();
  closeSettings(false);
});

/* ---------------- 銘柄表示設定・お気に入り ----------------
   表示設定とお気に入りはその場で保存する（銘柄の登録・並び替えと同じ扱い。× で戻るだけで反映）。 */
const viewDlg = $('viewDialog');
const favDlg = $('favDialog');
function renderViewButton() {
  $('vmCurrent').textContent = settings.viewMode === 'all' ? '' : `（${viewLabel(settings.viewMode)}）`;
}
function renderViewDialog() {
  $('vmModes').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === settings.viewMode));
  setIf($('vmFavs'), 'innerHTML', Array.from({ length: 9 }, (_, i) => {
    const n = i + 1;
    const cnt = favCodes(n).length;
    const on = settings.viewMode === `fav${n}`;
    return `<button type="button" class="vm-fav${cnt ? ' reg' : ''}${on ? ' on' : ''}" data-fav="${n}">お気に入り${n}<small>${cnt ? `${cnt}銘柄` : '未登録'}</small></button>`;
  }).join(''));
  // 上部ティッカーの表示パターン
  setIf($('tkPats'), 'innerHTML', [1, 2, 3].map((n) => {
    const cnt = tkPattern(n).length;
    const on = settings.tk.pat === n;
    return `<button type="button" class="vm-fav${cnt ? ' reg' : ''}${on ? ' on' : ''}" data-pat="${n}">表示パターン${n}<small>${cnt ? `${cnt}銘柄${on ? (settings.tk.pos !== 'off' ? '・表示中' : '・選択中（非表示）') : ''}` : '未登録'}</small></button>`;
  }).join(''));
  setIf($('tkPlace'), 'value', tkPlace());
  setIf($('tkTone'), 'value', settings.tk.tone);
  const preset = TK_SECS.includes(settings.tk.sec) && !tkCustom;
  setIf($('tkSec'), 'value', preset ? String(settings.tk.sec) : 'custom');
  setIf($('tkSec'), 'disabled', settings.tk.sync);
  setIf($('tkSecIn'), 'hidden', preset);
  setIf($('tkSecIn'), 'disabled', settings.tk.sync);
  if (document.activeElement !== $('tkSecIn')) setIf($('tkSecIn'), 'value', String(settings.tk.sec));
  setIf($('tkSync'), 'checked', settings.tk.sync);
  setIf($('tkSyncNote'), 'textContent', settings.tk.sync
    ? `メイン画面が切り替わるのと同時に切り替えます（今は${settings.interval}秒ごと）`
    : settings.tk.sec === settings.interval ? 'メイン画面の切り替え（同じ秒数）とずれないようにするには、ONにしてください' : '');
  // 指数ボード
  const b = settings.board, bn = b.codes.length;
  setIf($('bdOn'), 'checked', b.on);
  if (document.activeElement !== $('bdEvery')) setIf($('bdEvery'), 'value', String(b.every));
  if (document.activeElement !== $('bdSec')) setIf($('bdSec'), 'value', String(b.sec));
  setIf($('bdEveryRow'), 'className', `row${b.on ? '' : ' off'}`);
  setIf($('bdSecRow'), 'className', `row${b.on ? '' : ' off'}`);
  setIf($('bdItems'), 'className', `vm-fav${bn ? ' reg' : ''}`);
  setIf($('bdItemsCnt'), 'textContent', bn ? `${bn}銘柄` : '未登録');
  setIf($('bdNote'), 'textContent', !b.on ? '' : !bn ? '「表示する銘柄」で、表示する指数を選んでください'
    : `株価・チャートを${b.every - 1}枚表示するごとに、${b.every}枚目に指数ボードを${b.sec}秒間表示します`);
}
// 表示位置の選択肢（上部／下部（左端・中央・右端）／非表示）と、設定（pos・align）の対応
const tkPlace = () => (settings.tk.pos === 'bottom' ? `bottom-${settings.tk.align}` : settings.tk.pos);
// 上部ティッカーの設定の反映（その場で保存）
function saveTicker() {
  save(KEY.settings, settings);
  listVer++;
  applyData();
  renderViewDialog();
}
$('tkPlace').addEventListener('change', () => {
  const [pos, align] = $('tkPlace').value.split('-');
  if (!TK_POS.includes(pos)) return;
  if (pos === settings.tk.pos && (pos !== 'bottom' || align === settings.tk.align)) return; // 変わっていなければ何もしない
  settings.tk.pos = pos;
  if (pos === 'bottom' && TK_ALIGNS.includes(align)) settings.tk.align = align;
  saveTicker();
});
// ティッカーの前日比の色を変えたら、その場で反映する
function applyTone() {
  applyLook();
  saveTicker();
}
$('tkTone').addEventListener('change', () => { settings.tk.tone = TK_TONES.includes($('tkTone').value) ? $('tkTone').value : 'gold'; applyTone(); });
let tkCustom = false; // 「カスタム」を選んで入力中（選択肢と同じ秒数でも入力欄を出したままにする）
$('tkSec').addEventListener('change', () => {
  const v = $('tkSec').value;
  if (v === 'custom') { tkCustom = true; renderViewDialog(); $('tkSecIn').focus(); $('tkSecIn').select(); return; }
  tkCustom = false;
  settings.tk.sec = Number(v) || 5;
  saveTicker();
});
// 入力した秒数（1〜300秒）。入力の途中（空欄など）では変えず、確定したときに反映する
function applyTkSecIn() {
  const n = Math.round(Number($('tkSecIn').value));
  if (!Number.isFinite(n) || n < 1) { $('tkSecIn').value = String(settings.tk.sec); return; }
  const v = Math.min(300, n);
  $('tkSecIn').value = String(v);
  if (v !== settings.tk.sec) { settings.tk.sec = v; saveTicker(); }
}
$('tkSecIn').addEventListener('change', applyTkSecIn);
$('tkSecIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyTkSecIn(); } });
$('tkSync').addEventListener('change', () => { settings.tk.sync = $('tkSync').checked; saveTicker(); });
// 指数ボードの設定（その場で保存）。OFF にしたとき・銘柄が無くなったときは、表示中のボードも閉じる
function saveBoard() {
  if (bd.shown && (!settings.board.on || !settings.board.codes.length)) hideBoard(); // 下にある銘柄の画面に戻る
  saveTicker();
  if (bd.shown) renderBoard();
}
$('bdOn').addEventListener('change', () => { settings.board.on = $('bdOn').checked; saveBoard(); });
// 何枚ごと（2〜99）。入力の途中（空欄など）では変えず、確定したときに反映する
function setBoardEvery(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 2) { $('bdEvery').value = String(settings.board.every); return; }
  const every = Math.min(99, n);
  $('bdEvery').value = String(every);
  if (every !== settings.board.every) { settings.board.every = every; saveBoard(); }
}
$('bdEvery').addEventListener('change', () => setBoardEvery($('bdEvery').value));
$('bdEvery').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setBoardEvery($('bdEvery').value); } });
$('bdMinus').addEventListener('click', () => setBoardEvery(Math.max(2, settings.board.every - 1)));
$('bdPlus').addEventListener('click', () => setBoardEvery(settings.board.every + 1));
// 指数ボードを出しておく秒数（3〜300秒。ふだんの切り替え間隔とは別）。入力の途中では変えず、確定したときに反映する
function setBoardSec(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) { $('bdSec').value = String(settings.board.sec); return; }
  const sec = Math.min(300, Math.max(BOARD_SEC_MIN, n));
  $('bdSec').value = String(sec);
  if (sec === settings.board.sec) return;
  settings.board.sec = sec;
  saveBoard();
}
$('bdSec').addEventListener('change', () => setBoardSec($('bdSec').value));
$('bdSec').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setBoardSec($('bdSec').value); } });
$('bdSecMinus').addEventListener('click', () => setBoardSec(Math.max(BOARD_SEC_MIN, settings.board.sec - 1)));
$('bdSecPlus').addEventListener('click', () => setBoardSec(settings.board.sec + 1));
$('bdItems').addEventListener('click', () => openFavEditor(0, 'bd'));
// 指数ボードの銘柄を保存する。登録銘柄に無い銘柄（指数以外）はティッカー用と同じく表示対象OFFで加え、使わなくなったものは外す
function saveBoardCodes(codes) {
  if (!auxFits(0, codes)) return false;
  settings.board.codes = codes;
  pruneTickerItems();
  ensureTickerItems();
  saveList();
  if (st.settingsOpen) renderList();
  saveBoard();
  return true;
}
$('tkPats').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-pat]');
  if (!b) return;
  const n = Number(b.dataset.pat);
  const cnt = tkPattern(n).length;
  if (!cnt || settings.tk.pat === n) { openFavEditor(n, 'tk'); return; }
  const r = await ask(`ティッカーを「表示パターン${n}」（${cnt}銘柄）にしますか？`, { ok: 'はい', alt: '銘柄設定' });
  if (r === true) { settings.tk.pat = n; saveTicker(); toast(`ティッカーを「表示パターン${n}」にしました`); } else if (r === 'alt') openFavEditor(n, 'tk');
});
function setViewMode(mode) {
  if (mode === 'random') { st.randomSeed = 1 + Math.floor(Math.random() * 2 ** 30); st.randomAvoid = null; } // 選び直したら混ぜ直す
  settings.viewMode = mode;
  save(KEY.settings, settings);
  listVer++;
  applyData();
  renderViewButton();
  renderViewDialog();
  toast(`「${viewLabel(mode)}」で表示します${st.settingsOpen ? '（設定画面を閉じると切り替わります）' : ''}`);
}
$('btnViewMode').addEventListener('click', () => { renderViewDialog(); viewDlg.showModal(); });
$('btnViewClose').addEventListener('click', () => viewDlg.close());
viewDlg.addEventListener('click', (e) => { if (e.target === viewDlg) viewDlg.close(); });
$('vmModes').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  setViewMode(b.dataset.mode);
  viewDlg.close();
});
$('vmFavs').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-fav]');
  if (!b) return;
  const n = Number(b.dataset.fav);
  const cnt = favCodes(n).length;
  if (!cnt) { openFavEditor(n); return; }
  const r = await ask(`お気に入り${n}を表示しますか？（${cnt}銘柄）`, { ok: 'はい', alt: '銘柄設定' });
  if (r === true) { setViewMode(`fav${n}`); viewDlg.close(); } else if (r === 'alt') openFavEditor(n);
});

// お気に入り（kind 'fav'）と、上部ティッカーの表示パターン（kind 'tk'）の銘柄選び。同じ画面を使う
let favEditing = 0, favKind = 'fav';
function favUpdateCount() {
  const n = $('favList').querySelectorAll('input:checked').length;
  $('favCount').textContent = favKind === 'tk' ? `${n}銘柄を選択中（最大${TK_MAX}）` : favKind === 'bd' ? `${n}銘柄を選択中（最大${BOARD_MAX}）` : `${n} / ${list.length}銘柄を選択中`;
}
const favRow = (code, name, checked) => `<label class="fav-row"><input type="checkbox" value="${esc(code)}"${checked ? ' checked' : ''}>
    <span class="num code">${esc(code)}</span><span class="nm">${esc(name || '（名称未設定）')}</span>${isIndex(code) ? `<span class="tag idx">${kindTag(code)}</span>` : isUS(code) ? '<span class="tag">米</span>' : ''}</label>`;
function openFavEditor(n, kind = 'fav') {
  favEditing = n;
  favKind = kind;
  const board = kind === 'bd';
  const tk = kind === 'tk' || board; // 指数ボードの銘柄選びは、ティッカーと同じ画面・同じ候補
  const picked = board ? settings.board.codes : tk ? tkPattern(n) : settings.favs[n - 1] || [];
  const sel = new Set(picked);
  $('favTitle').textContent = board ? '指数ボードの銘柄' : tk ? `ティッカー 表示パターン${n}の銘柄` : `お気に入り${n}の銘柄`;
  $('favHelp').textContent = board
    ? `指数ボードに表示する銘柄にチェックを入れてください（最大${BOARD_MAX}銘柄。上から順に並びます）。指数は登録銘柄とは別枠です。指数以外で登録銘柄に無い銘柄を選ぶと、表示対象OFFのまま登録銘柄に加えます。`
    : tk
      ? 'ティッカーに順に表示する銘柄にチェックを入れてください（主要指数は先頭にあります）。指数は登録銘柄とは別枠です。指数以外で登録銘柄に無い銘柄を選ぶと、表示対象OFFのまま登録銘柄に加えます。'
      : '登録銘柄一覧から、このお気に入りで表示する銘柄にチェックを入れてください。';
  $('tkAdd').hidden = !tk;
  $('tkAddCode').value = '';
  if (tk) {
    // 主要指数（先物を含む）→ 選んである銘柄（登録銘柄に無いもの）→ 登録銘柄 の順
    const names = new Map(list.map((x) => [x.code, x.name]));
    const codes = [...new Set([...TK_CHOICES, ...picked, ...list.map((x) => x.code)])];
    $('favList').innerHTML = codes.map((c) => favRow(c, TK_CHOICES.includes(c) ? `${TK_LABEL[c]}${c === '1306' ? '（TOPIX連動ETF・1306）' : ''}` : names.get(c) || lookupName(c), sel.has(c))).join('');
  } else {
    $('favList').innerHTML = list.map((x) => favRow(x.code, x.name, sel.has(x.code))).join('')
      || '<p class="muted">登録銘柄がありません。先に「新規登録」で銘柄を登録してください。</p>';
  }
  $('favClear').hidden = !sel.size;
  favUpdateCount();
  favDlg.showModal();
}
// ティッカーの銘柄選びで、一覧に無い銘柄をコードで加える
function tkAddCode() {
  const code = normCode($('tkAddCode').value);
  if (!code) return;
  if (!validCode(code)) { toast('銘柄コード（例: 7203）・ティッカー（例: AAPL）・指数（例: ^HSI）で入力してください'); return; }
  let inp = [...$('favList').querySelectorAll('input')].find((i) => i.value === code);
  if (!inp) {
    $('favList').insertAdjacentHTML('afterbegin', favRow(code, lookupName(code), true));
    inp = $('favList').querySelector('input');
  }
  inp.checked = true;
  inp.closest('.fav-row').scrollIntoView({ block: 'nearest' });
  $('tkAddCode').value = '';
  favUpdateCount();
}
$('tkAddBtn').addEventListener('click', tkAddCode);
$('tkAddCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); tkAddCode(); } });
// 表示パターンを保存する。登録銘柄に無い銘柄（指数以外）はティッカー用として加え、使わなくなったティッカー用の銘柄は外す
// n = 0 は指数ボードの銘柄
function auxFits(n, codes) {
  const have = new Set(list.map((x) => x.code));
  const adding = codes.filter((c) => !have.has(c) && !freeIdx(c)).length;
  const others = new Set([...settings.tk.pats.filter((p, i) => i !== n - 1).flat(), ...(n ? settings.board.codes : [])]);
  const freeing = list.filter((x) => x.tk && !freeIdx(x.code) && !codes.includes(x.code) && !others.has(x.code)).length;
  const n0 = regCount();
  if (adding && n0 + adding - freeing > MAX_SYMBOLS) {
    ask(`登録できるのは最大${MAX_SYMBOLS}銘柄です。登録銘柄に無い銘柄を${adding}銘柄選んでいますが、あと${Math.max(0, MAX_SYMBOLS - n0 + freeing)}銘柄しか加えられません。`, { alert: true });
    return false;
  }
  return true;
}
function saveTkPattern(n, codes) {
  if (!auxFits(n, codes)) return false;
  settings.tk.pats[n - 1] = codes;
  pruneTickerItems();
  ensureTickerItems();
  saveList();
  if (st.settingsOpen) renderList();
  saveTicker();
  return true;
}
$('favList').addEventListener('change', favUpdateCount);
$('favAll').addEventListener('click', () => { $('favList').querySelectorAll('input').forEach((i) => { i.checked = true; }); favUpdateCount(); });
$('favNone').addEventListener('click', () => { $('favList').querySelectorAll('input').forEach((i) => { i.checked = false; }); favUpdateCount(); });
$('favCancel').addEventListener('click', () => favDlg.close());
$('btnFavClose').addEventListener('click', () => favDlg.close());
function saveFav(n, codes) {
  settings.favs[n - 1] = codes;
  if (!codes.length && settings.viewMode === `fav${n}`) settings.viewMode = 'all'; // 空にしたら全銘柄表示に戻す
  save(KEY.settings, settings);
  listVer++;
  applyData();
  renderViewButton();
  renderViewDialog();
}
$('favSave').addEventListener('click', async () => {
  const n = favEditing;
  const codes = [...$('favList').querySelectorAll('input:checked')].map((i) => i.value);
  if (favKind === 'bd') {
    if (codes.length > BOARD_MAX) { toast(`指数ボードに選べるのは${BOARD_MAX}銘柄までです`); return; }
    if (!saveBoardCodes(codes)) return;
    favDlg.close();
    toast(codes.length ? `指数ボードの銘柄を更新しました（${codes.length}銘柄）` : '指数ボードの銘柄の登録を消しました');
    return;
  }
  if (favKind === 'tk') {
    if (codes.length > TK_MAX) { toast(`1つの表示パターンに選べるのは${TK_MAX}銘柄までです`); return; }
    if (!saveTkPattern(n, codes)) return;
    favDlg.close();
    if (!codes.length) { toast(`表示パターン${n}の登録を消しました`); return; }
    if (settings.tk.pat === n) { toast(`表示パターン${n}を更新しました（${codes.length}銘柄）`); return; }
    const r = await ask(`表示パターン${n}に${codes.length}銘柄を登録しました。ティッカーを表示パターン${n}にしますか？`, { ok: 'はい', cancel: 'あとで' });
    if (r === true) { settings.tk.pat = n; saveTicker(); }
    return;
  }
  const was = favCodes(n).length;
  saveFav(n, codes);
  favDlg.close();
  if (!codes.length) { toast(`お気に入り${n}の登録を消しました`); return; }
  if (settings.viewMode === `fav${n}`) { toast(`お気に入り${n}を更新しました（${codes.length}銘柄）`); return; }
  const r = await ask(`お気に入り${n}に${codes.length}銘柄を${was ? '登録し直しました' : '登録しました'}。お気に入り${n}を表示しますか？`, { ok: 'はい', cancel: 'あとで' });
  if (r === true) { setViewMode(`fav${n}`); viewDlg.close(); }
});
$('favClear').addEventListener('click', async () => {
  const n = favEditing;
  if (favKind === 'bd') {
    if (!(await ask('指数ボードの銘柄の登録を消しますか？', { ok: '消す', danger: true }))) return;
    saveBoardCodes([]);
    favDlg.close();
    toast('指数ボードの銘柄の登録を消しました');
    return;
  }
  if (favKind === 'tk') {
    if (!(await ask(`表示パターン${n}の登録を消しますか？`, { ok: '消す', danger: true }))) return;
    saveTkPattern(n, []);
    favDlg.close();
    toast(`表示パターン${n}の登録を消しました`);
    return;
  }
  if (!(await ask(`お気に入り${n}の登録を消しますか？`, { ok: '消す', danger: true }))) return;
  saveFav(n, []);
  favDlg.close();
  toast(`お気に入り${n}の登録を消しました`);
});
renderViewButton();

/* ---------------- 順番設定（その場で保存。× で戻るだけで反映） ---------------- */
const orderDlg = $('orderDialog');
function renderOrderButton() {
  $('odCurrent').textContent = settings.order === 'manual' ? '' : `（${ORDER_SHORT[settings.order] || ORDER_LABEL[settings.order]}）`;
}
function renderOrderDialog() {
  $('odModes').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.order === settings.order));
}
async function setOrder(order) {
  if (order === 'shuffle') settings.shuffleSeed = 1 + Math.floor(Math.random() * 2 ** 30);
  if (order === 'name' && !dictReady()) await loadDict(); // 日本株の読み（あいうえお順に使う）
  if (order === 'up' || order === 'down') await fillQuotes(); // 前日比の控えが無い銘柄は保存済みのデータから読む（通信しない）
  settings.order = order;
  save(KEY.settings, settings);
  listVer++;
  applyData();
  renderOrderButton();
  renderOrderDialog();
  const note = settings.viewMode === 'random' ? '（「順番ランダム」表示の間はランダムの順になります）' : st.settingsOpen ? '（設定画面を閉じると切り替わります）' : '';
  toast(`自動切替を「${ORDER_LABEL[order]}」にしました${note}`);
}
$('btnOrder').addEventListener('click', () => { renderOrderDialog(); orderDlg.showModal(); });
$('btnOrderClose').addEventListener('click', () => orderDlg.close());
orderDlg.addEventListener('click', (e) => { if (e.target === orderDlg) orderDlg.close(); });
$('odModes').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-order]');
  if (!b) return;
  orderDlg.close();
  await setOrder(b.dataset.order);
});
renderOrderButton();

/* ---------------- アプリ内の確認画面 ----------------
   ブラウザ標準の確認画面（confirm / prompt / alert）は Android で全画面表示を解除してしまうため使わない。
   ask(文言) → OK なら true / キャンセルなら false
   ask(文言, { input: 初期値 }) → 入力した文字 / キャンセルなら null
   ask(文言, { alert: true }) → OK ボタンだけ */
// ask(文言, { ok: 'はい', alt: '銘柄設定' }) → 'OK' なら true ／ alt のボタンなら 'alt' ／ キャンセルなら false
function ask(msg, { input = null, ok = 'OK', danger = false, alert: only = false, rows = 1, alt = null, cancel = 'キャンセル' } = {}) {
  const d = $('askDialog');
  $('askMsg').textContent = msg;
  const inp = $('askInput');
  inp.hidden = input == null;
  inp.value = input ?? '';
  inp.rows = rows;
  $('askOk').textContent = ok;
  $('askOk').classList.toggle('danger-fill', danger);
  $('askCancel').hidden = only;
  $('askCancel').textContent = cancel;
  $('askAlt').hidden = !alt;
  $('askAlt').textContent = alt || '';
  d.showModal();
  if (input != null) setTimeout(() => { inp.focus(); inp.select(); }, 50);
  return new Promise((resolve) => {
    const done = (v) => { d.close(); $('askForm').onsubmit = null; $('askCancel').onclick = null; $('askAlt').onclick = null; d.oncancel = null; resolve(v); };
    $('askAlt').onclick = () => done('alt');
    $('askForm').onsubmit = (e) => { e.preventDefault(); done(input != null ? inp.value : true); };
    $('askCancel').onclick = () => done(input != null ? null : false);
    d.oncancel = (e) => { e.preventDefault(); done(input != null ? null : false); };
  });
}

// ドラッグ＆ドロップ並び替え（スマホのリスト操作と同じ動き）
//  つまむと行が浮き上がり指に付いてくる。他の行は滑らかによけ、離すと元の場所へ収まる。
(function setupDrag() {
  const body = $('listBody');
  const wrap = $('tableWrap');
  let d = null;

  // 指（マウス）の高さにある行。行の位置は offsetTop（よけるアニメーション中の transform に左右されない）で、二分探索（999行でも軽い）
  function rowAt(y) {
    // 銘柄が多いときは、出している行だけから探す（出していない行は位置を持たない）
    const rows = lw.on ? [...body.children].slice(Math.max(0, lw.a - 2), lw.b + 2).filter((r) => !r.classList.contains('far')) : body.children;
    if (!rows.length) return null;
    const base = rows[0].getBoundingClientRect().top - rows[0].offsetTop; // 表の上端（offsetTop の基準）
    let lo = 0, hi = rows.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, r = rows[mid];
      const top = base + r.offsetTop;
      if (y < top) hi = mid - 1;
      else if (y >= top + r.offsetHeight) lo = mid + 1;
      else return { row: r, top, h: r.offsetHeight };
    }
    return null;
  }
  // 行を入れ替えたときに、間の行（画面に見えている分だけ）を滑らかによけさせる
  function animateShift(rows, before) {
    rows.forEach((row, k) => {
      const dy = before[k] - row.getBoundingClientRect().top;
      if (!dy) return;
      row.style.transition = 'none';
      row.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => {
        row.style.transition = 'transform .18s ease';
        row.style.transform = '';
      });
    });
  }

  body.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.grip');
    if (!g || d) return;
    e.preventDefault();
    const tr = g.closest('tr');
    const rect = tr.getBoundingClientRect();
    // 浮かせる行（コピー）を作る。列幅は元の行に合わせる
    const ghost = document.createElement('table');
    ghost.className = 'list drag-ghost';
    const clone = tr.cloneNode(true);
    [...clone.children].forEach((td, i) => {
      if (getComputedStyle(tr.children[i]).display === 'none') td.style.display = 'none'; // 今の画面で隠している列
      else td.style.width = `${tr.children[i].getBoundingClientRect().width}px`;
    });
    ghost.appendChild(document.createElement('tbody')).appendChild(clone);
    Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px` });
    document.body.appendChild(ghost);
    requestAnimationFrame(() => ghost.classList.add('lifted'));
    tr.classList.add('drag-placeholder');
    d = { ph: tr, ghost, id: e.pointerId, y0: e.clientY, top0: rect.top, y: e.clientY, h: rect.height, t: 0, edgeSince: 0 };
    g.setPointerCapture(e.pointerId);
    d.raf = requestAnimationFrame(autoScroll);
  });

  /* 自動スクロール：表の上端・下端に近づくほど速く（端の帯の中の深さの2乗で加速）、端に置いたままにするとさらに速くなる。
     表の外（上下）まで指を出すと最高速。毎フレーム、前のフレームからの時間で動かすので滑らか */
  function autoScroll(now) {
    if (!d) return;
    d.raf = requestAnimationFrame(autoScroll);
    const dt = d.t ? Math.min(50, now - d.t) : 16;
    d.t = now;
    const r = wrap.getBoundingClientRect();
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight); // 画面に見えている範囲
    const zone = Math.max(48, Math.min(140, (bottom - top) * 0.22)); // 端の帯（表の高さの約2割）
    let depth = 0; // 0〜1（帯に入った深さ）
    if (d.y < top + zone) depth = -Math.min(1, (top + zone - d.y) / zone);
    else if (d.y > bottom - zone) depth = Math.min(1, (d.y - (bottom - zone)) / zone);
    if (!depth || (depth < 0 && wrap.scrollTop <= 0) || (depth > 0 && wrap.scrollTop >= wrap.scrollHeight - wrap.clientHeight - 1)) { d.edgeSince = 0; return; }
    if (!d.edgeSince) d.edgeSince = now;
    const hold = Math.min(1, (now - d.edgeSince) / 1200); // 端に置き続けると、1.2秒かけて最大2.5倍まで加速
    const speed = (120 + 2400 * depth * depth) * (1 + 1.5 * hold * Math.abs(depth)); // px/秒（深さ最大で約2500〜6300px/秒）
    wrap.scrollTop += Math.sign(depth) * speed * dt / 1000;
    reorder(false);
  }

  function reorder(animate = true) {
    const hit = rowAt(d.y);
    if (!hit || hit.row === d.ph) return;
    const after = d.y > hit.top + hit.h / 2;
    const target = after ? hit.row.nextSibling : hit.row;
    if (target === d.ph || target === d.ph.nextSibling) return;
    // よけさせるのは、入れ替えで動く行のうち画面に見えている分だけ（速くスクロールしている間は動かさない）
    let moved = [];
    if (animate) {
      const rows = [...body.children];
      const a = rows.indexOf(d.ph), bIdx = target ? rows.indexOf(target) : rows.length;
      const lo = Math.min(a, bIdx), hi = Math.max(a, bIdx);
      const wr = wrap.getBoundingClientRect();
      moved = rows.slice(lo, hi + 1).filter((row) => row !== d.ph && (() => { const t = row.getBoundingClientRect(); return t.bottom > wr.top && t.top < wr.bottom; })());
    }
    const before = moved.map((row) => row.getBoundingClientRect().top);
    body.insertBefore(d.ph, target);
    lwApply(false, true); // 行の並びがずれたので、出す行を決め直す
    if (moved.length) animateShift(moved, before);
    renumber();
    d.ghost.querySelector('.no').textContent = d.ph.querySelector('.no').textContent;
  }

  // 指の動きは画面全体で受け取る（行を入れ替えるとつかんだ要素の追跡が外れるため、表の外に指を出しても動き続けるように）
  window.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    d.y = e.clientY;
    d.ghost.style.top = `${d.top0 + (e.clientY - d.y0)}px`;
    reorder();
  });

  const end = (e) => {
    if (!d || e.pointerId !== d.id) return;
    const { ph, ghost, raf } = d;
    cancelAnimationFrame(raf);
    d = null;
    // 収まる位置へ戻すアニメーション
    const to = ph.getBoundingClientRect();
    ghost.classList.add('dropping');
    ghost.classList.remove('lifted');
    ghost.style.top = `${to.top}px`;
    ghost.style.left = `${to.left}px`;
    setTimeout(() => {
      ghost.remove();
      ph.classList.remove('drag-placeholder');
    }, 180);
    const order = [...body.children].map((r) => r.dataset.code);
    const pos = new Map(order.map((c, i) => [c, i]));
    // まだ表に足していない行（銘柄が多いときの描画の途中）は、元の順のまま後ろに
    list.forEach((x, i) => { if (!pos.has(x.code)) pos.set(x.code, order.length + i); });
    list.sort((a, b) => pos.get(a.code) - pos.get(b.code));
    saveList();
    setTimeout(() => lwApply(true), 200); // 持ち上げていた行を、出す範囲の決まりに戻す
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
})();

/* ---------------- 新規登録ダイアログ ----------------
   新規登録は1日100銘柄まで（日本時間0時区切り）。登録した銘柄は10年分のデータを1回取り込むので、
   一度に大量に登録して通信が集中しないようにする。 */
const ADD_PER_DAY = 100;
const ADD_KEY = 'tm.addcount.v1';
function addsToday() {
  const d = M.dayKey(Date.now());
  const a = load(ADD_KEY, null);
  return a && a.d === d ? a : { d, n: 0 };
}
const dlg = $('addDialog');
const normCode = (v) => {
  const raw = String(v || '').trim().normalize('NFKC').toUpperCase();
  if (isIndex(raw)) return raw; // 指数・為替（^N225、USDJPY=X など）はそのまま
  return raw.replace(/\.T$/, '').replace(/\./g, '-');
};
const validCode = (c) => JP_RE.test(c) || US_RE.test(c) || isIndex(c);
function setMarketLabel(code) {
  $('addMarketLabel').value = !code ? '' : isIndex(code) ? '指数・為替など' : isUS(code) ? '米国株' : JP_RE.test(code) ? '日本株（東証）' : '';
}

$('btnAdd').addEventListener('click', () => {
  $('addQuery').value = ''; $('addCode').value = ''; $('addName').value = '';
  setMarketLabel('');
  picked = null; press = null; pressNext = null; searchHold = false;
  showResults([], '');
  const left = ADD_PER_DAY - addsToday().n;
  $('addMsg').textContent = left < 20 ? `今日あと${Math.max(0, left)}銘柄登録できます（1日${ADD_PER_DAY}銘柄まで）` : '';
  loadDict();
  loadUSDict(); // 米国の全銘柄の一覧（約1.2万件）も読み込んでおく
  dlg.showModal();
  fitAdd();
  setTimeout(() => $('addQuery').focus(), 50);
});
$('btnAddCancel').addEventListener('click', () => dlg.close());
$('addCode').addEventListener('input', () => {
  const c = normCode($('addCode').value);
  setMarketLabel(c);
  const n = lookupName(c);
  if (n) $('addName').value = n;
});

function pickResult(r) {
  clearTimeout(searchTimer); searchSeq++; // 選んだ後に、待っていた検索で候補が出直さないように
  $('addCode').value = r.code;
  setMarketLabel(r.code);
  $('addName').value = lookupName(r.code) || r.name;
  $('addMsg').textContent = '';
  // 候補は消さずに、選んだ行に色を付ける（消すと下のボタンなどが動いて、続けて触れたときに押し間違えるため）
  picked = r.code;
  markPicked();
  searchHold = true; // 入力欄を離れるときの「変換の確定」で、候補が探し直されないように
  $('btnAddOk').focus({ preventScroll: true }); // キーボードを閉じる
}
const markPicked = () => $('addResults').querySelectorAll('button').forEach((b) => b.classList.toggle('sel', shown[Number(b.dataset.i)]?.code === picked));
// キーボードを除いた、見えている範囲に箱を合わせる（上端はそろえたまま、高さだけ変える）
function fitAdd() {
  const v = window.visualViewport;
  if (!dlg.open || !v || v.scale > 1.05) return;
  dlg.style.setProperty('--vvh', `${Math.round(v.height)}px`);
  dlg.style.setProperty('--vvt', `${Math.round(v.offsetTop)}px`);
}
['resize', 'scroll'].forEach((ev) => window.visualViewport?.addEventListener(ev, fitAdd));

/* 候補の押し間違いを防ぐ
   ・指が触れた瞬間にそこにあった銘柄を選ぶ（指を離すまでに、画面や候補が動いても変わらない）
   ・触れている間は、候補を作り直さない（離したあとに作り直す）。入力欄のキーボード・変換も、選び終わるまでそのまま
   ・触れる直前（0.3秒以内）にその行の銘柄が入れ替わっていたら、選ばない（もう一度押してもらう） */
let shown = [], before = [], shownAt = 0; // 出している候補・その前の候補・入れ替えた時刻
let picked = null, press = null, pressNext = null, searchHold = false, skipClick = 0;
{
  const ul = $('addResults');
  const rowAt = (e) => { const b = e.target.closest?.('button[data-i]'); return b && shown[Number(b.dataset.i)] ? { b, r: shown[Number(b.dataset.i)], i: Number(b.dataset.i) } : null; };
  const release = () => {
    press?.b.classList.remove('press');
    press = null;
    if (pressNext) { const [r, n] = pressNext; pressNext = null; showResults(r, n); }
  };
  ul.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  ul.addEventListener('pointerdown', (e) => {
    const x = rowAt(e);
    if (!x || press || e.button > 0) return;
    if (performance.now() - shownAt < 300 && before[x.i] && before[x.i].code !== x.r.code) { skipClick = performance.now() + 1000; return; }
    press = { ...x, id: e.pointerId, x: e.clientX, y: e.clientY };
    x.b.classList.add('press');
  });
  window.addEventListener('pointerup', (e) => {
    if (press?.id !== e.pointerId) return;
    skipClick = performance.now() + 700;
    const { r, x, y } = press;
    if (Math.hypot(e.clientX - x, e.clientY - y) < 14) { pressNext = null; release(); pickResult(r); } else release();
  });
  window.addEventListener('pointercancel', (e) => { if (press?.id === e.pointerId) release(); }); // 候補の一覧をスクロールした
  ul.addEventListener('click', (e) => { // キーボード・読み上げ機能での操作
    const x = rowAt(e);
    if (x && performance.now() > skipClick) pickResult(x.r);
  });
}

// 候補の表示：手元の辞書で即座に出し、英字（米国株など）の場合だけ少し待って Yahoo 検索の結果を追加する
let searchSeq = 0, remoteTimer = null;
function showResults(results, note) {
  if (press) { pressNext = [results.slice(), note]; return; }
  const ul = $('addResults');
  $('addMsg').textContent = results.length ? note : '';
  if (results.length && results.length === shown.length && results.every((x, i) => x.code === shown[i].code && x.name === shown[i].name)) return; // 同じ候補なら作り直さない
  before = shown; shown = results.slice(); shownAt = performance.now();
  if (!results.length) { ul.innerHTML = note ? `<li class="add-note">${esc(note)}</li>` : ''; return; }
  ul.innerHTML = results.map((x, i) => `<li><button type="button" data-i="${i}"><span class="num code">${esc(x.code)}</span><span class="nm">${esc(x.name || '（名称不明）')}</span><small class="muted">${esc(x.market || '')}</small></button></li>`).join('');
  markPicked();
  if (before[0]?.code !== shown[0].code) ul.scrollTop = 0;
}
function doSearch() {
  const raw = $('addQuery').value;
  const q = cleanQuery(raw);
  const seq = ++searchSeq;
  clearTimeout(remoteTimer);
  if (!q) { showResults([], ''); return; }
  if (!dictReady()) { showResults([], '銘柄辞書を読み込み中…'); loadDict().then(() => { if (seq === searchSeq) doSearch(); }); return; }
  let results = searchLocal(q);
  // 英字の入力で、米国の全銘柄の一覧がまだ読み込み中なら、届いたときに探し直す
  if (/^[\x20-\x7E]+$/.test(q) && !usDictReady()) loadUSDict().then((ok) => { if (ok && seq === searchSeq) doSearch(); });
  const asCode = normCode(q);
  // 入力がそのままコード／ティッカーとして使える形なら、候補の最後に追加（辞書に無い新しい銘柄用）
  if (!results.some((x) => x.code === asCode) && validCode(asCode)) results.push({ code: asCode, name: lookupName(asCode) || '（コードとして登録）', market: isIndex(asCode) ? '指数' : isUS(asCode) ? '米国' : '東証' });
  const ascii = /^[\x20-\x7E]+$/.test(q);
  showResults(results, results.length ? '候補をタップしてください' : (ascii ? '検索中…' : '見つかりませんでした'));
  // Yahoo 検索は通信が必要なので、英字の入力が止まってから1回だけ
  // Yahoo 検索は英字3文字以上・入力が1秒止まってから・手元の辞書で3件未満しか見つからないときだけ（通信を減らす）
  if (ascii && q.length >= 3 && results.length < 3) {
    remoteTimer = setTimeout(async () => {
      try {
        const remote = await D.searchRemote(q);
        if (seq !== searchSeq) return;
        for (const x of remote) if (!results.some((y) => y.code === x.code)) results.push({ ...x, name: lookupName(x.code) || x.name });
        showResults(results.slice(0, 30), results.length ? '候補をタップしてください' : '見つかりませんでした。銘柄コード（例: 7203）またはティッカー（例: AAPL）で入力してください。');
      } catch {
        if (seq === searchSeq && !results.length) showResults([], '見つかりませんでした');
      }
    }, 1000);
  }
}
// 入力のたびに探す（速く続けて打っている間は、止まってから 80ミリ秒後に1回だけ。入力が引っかからないように）
let searchTimer = null;
const searchSoon = () => {
  if (searchHold) return;
  // 選んだあとに別の銘柄を探し始めたら、前に選んだ銘柄を消す（消さないと、そのまま「登録」で前の銘柄が登録されるため）
  if (picked && $('addCode').value === picked) { $('addCode').value = ''; $('addName').value = ''; setMarketLabel(''); }
  picked = null;
  markPicked();
  clearTimeout(searchTimer); searchTimer = setTimeout(doSearch, 80);
};
const searchNow = () => { clearTimeout(searchTimer); doSearch(); };
$('addQuery').addEventListener('focus', () => { searchHold = false; });
$('btnSearch').addEventListener('click', searchNow);
$('addQuery').addEventListener('input', searchSoon);
$('addQuery').addEventListener('compositionupdate', searchSoon); // 日本語入力の変換中も反映
$('addQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchNow(); } });

$('addForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = normCode($('addCode').value);
  const msg = $('addMsg');
  if (!validCode(code)) { msg.textContent = '日本株は4桁のコード（例: 7203, 130A）、米国株はティッカー（例: AAPL）を入力してください'; return; }
  if (list.some((x) => x.code === code)) { msg.textContent = 'すでに登録されています'; return; }
  if (regCount() >= MAX_SYMBOLS) { msg.textContent = `登録できるのは最大${MAX_SYMBOLS}銘柄です`; return; }
  const added = addsToday();
  if (added.n >= ADD_PER_DAY) { msg.textContent = `新規登録は1日${ADD_PER_DAY}銘柄までです（通信の負担を抑えるため）。明日また登録できます`; return; }
  added.n++;
  save(ADD_KEY, added);
  D.clearNoData(code);
  D.clearFailure(code);
  list.push({ code, name: $('addName').value.trim() || lookupName(code) || '', enabled: true });
  saveList();
  renderList();
  dlg.close();
  $('tableWrap').scrollTop = $('tableWrap').scrollHeight;
  toast(`${code} を登録しました`);
  applyData();
  // 登録した銘柄はすぐにデータを取りに行く（裏の順番待ちをしない）。
  // 以前登録していてデータが残っている銘柄は、足りない直近分だけを取得する。
  D.loadSet(code, neededTfs(), { prio: D.PRIO.prefetch }).then((r) => { if (r.fetched && !r.error) haveData.add(code); });
});

/* ---------------- イベント ---------------- */
/* ---------------- 通信状況ダイアログ ---------------- */
const netDlg = $('netDialog');
// 内部のデータ量（保存先の目次を読むので、開いたときと10秒ごとだけ数え直す）
let usage = { at: 0, text: '…', stocks: 0, busy: false };
const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)}GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1e3))}KB`);
function refreshUsage(force = false) {
  if (usage.busy || (!force && Date.now() - usage.at < 10e3)) return;
  usage.busy = true;
  D.dataUsage().then((u) => { usage = { at: Date.now(), text: fmtBytes(u.bytes), stocks: u.stocks, busy: false }; renderNet(); })
    .catch(() => { usage.busy = false; usage.at = Date.now(); });
}
function renderNet() {
  if (!netDlg.open) return;
  const now = Date.now();
  const ns = D.netStats();
  const bs = D.budgetStatus();
  refreshUsage();
  $('netSummary').innerHTML = `
    <div title="この端末に保存している株価データと設定の量（おおよそ）"><span class="k">保存データ</span><b>${usage.text}</b><span class="u">${usage.stocks}銘柄分</span></div>
    <div><span class="k">今日の通信</span><b>${bs.used}</b><span class="u">/ ${bs.cap}回</span></div>
    <div><span class="k">最終通信</span><b>${ns.lastAt ? M.fmtStamp(ns.lastAt, now) : '—'}</b></div>
    <div><span class="k">状態</span><b>${ns.active ? '通信中' : ns.pausedUntil ? '一時停止中' : '待機中'}</b></div>`;
  // 今日の内訳（何のための通信が多いか）と、使い方が速いときに更新の間隔を延ばしていること
  const by = Object.entries(ns.by).sort((x, y) => y[1] - x[1]);
  // 3つの枠（ふだん360回・10年分などの別枠150回・上限後の別枠120回）を合わせた、中継へ送った回数の合計も出す
  const extra = [bs.init ? `10年分など ${bs.init}` : '', bs.emerg ? `上限後の更新 ${bs.emerg}` : ''].filter(Boolean).join('・');
  $('netBreak').textContent = (extra ? `別枠を含む合計 ${bs.used + bs.init + bs.emerg}回（ふだん ${bs.used}・${extra}）　` : '')
    + (by.length ? `今日の内訳：${by.map(([k, n]) => `${k} ${n}`).join('・')}${ns.failed ? `（うち失敗 ${ns.failed}）` : ''}` : '')
    + (ns.pace > 1 ? `　今日は通信の使い方が速いため、更新の間隔を約${Math.round(ns.pace * 10) / 10}倍に延ばしています` : '');
  const log = D.netLog();
  $('netLogBody').innerHTML = log.length ? log.slice(0, 30).map((x) => `
    <tr class="${x.ok ? '' : 'ng'}">
      <td class="num">${M.fmtClock(x.t)}</td>
      <td>${esc(x.code)}</td>
      <td>${x.ok ? '成功' : '<span class="err">失敗</span>'}</td>
    </tr>`).join('') : '<tr><td colspan="3" class="muted">最近の通信はまだありません</td></tr>';
}
function openNet() { netDlg.showModal(); refreshUsage(true); renderNet(); }
$('status').addEventListener('click', openNet);
$('btnNetClose').addEventListener('click', () => netDlg.close());
netDlg.addEventListener('click', (e) => { if (e.target === netDlg) netDlg.close(); });
D.onNetLog(() => { renderNet(); updateStatus(); });
setInterval(renderNet, 1000);
$('btnMenu').addEventListener('click', openSettings);
$('btnClose').addEventListener('click', () => closeSettings(false));
$('btnSave').addEventListener('click', () => closeSettings(true));
$('btnPause').addEventListener('click', () => { st.paused = !st.paused; persistState(); renderCountdown(); });
$('btnPrev').addEventListener('click', () => go(-1));
$('btnNext').addEventListener('click', () => go(1));

// チャート操作中は自動巡回を一時停止
const holdTouch = () => { st.touchUntil = Date.now() + TOUCH_HOLD_MS; renderCountdown(); };
['pointerdown', 'pointermove', 'wheel'].forEach((ev) => $('monitor').addEventListener(ev, (e) => {
  if (ev === 'pointermove' && e.buttons === 0 && e.pointerType === 'mouse') return;
  holdTouch();
}, { passive: true }));

document.addEventListener('keydown', (e) => {
  if (st.settingsOpen || e.target.closest('input,select,textarea,dialog')) return;
  if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === ' ') { e.preventDefault(); $('btnPause').click(); }
});
// 通信が戻ったら、表示中の銘柄をすぐに最新化する
window.addEventListener('online', () => { if (!st.settingsOpen && st.code && !resting()) setTimeout(() => show(st.code), 2000); updateStatus(); });
window.addEventListener('offline', () => updateStatus());
// 自動で読み込み直した後（12時間ごとの整備・新しい版への更新）は、画面に一度触れるまでブラウザが音を止める。
// 音を使う設定のときだけ、そのことを画面の下に小さく出す（触れたら消える）
const soundSettingOn = () => settings.alertSound || settings.chimeJP || settings.chimeUS || settings.closeJP || settings.closeUS || settings.voiceOn;
setTimeout(() => { if (navigator.userActivation && !navigator.userActivation.hasBeenActive && soundSettingOn()) $('soundHint').hidden = false; }, 4000);
let soundReady = false; // 画面に触れて、音を出せる状態になったか
const hideSoundHint = () => { $('soundHint').hidden = true; };
document.addEventListener('keydown', hideSoundHint, { passive: true });
document.addEventListener('pointerdown', (e) => {
  soundReady = true;
  hideSoundHint();
  keepAwake();
  unlockAudio();
  unlockVoice();
  primeSpeech();
  // ポップアップを出さない設定で音だけ鳴っているときは、画面に触れたら止める
  if (alarmPlaying() && !document.querySelector('.alert-card') && !e.target.closest?.('.chime-test')) stopAlarm();
}, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  keepAwake();
  if (!st.settingsOpen && st.code && !scr.off) show(st.code); // 復帰時にキャッシュ期限切れなら更新
});

/* ---------------- 起動 ---------------- */
loadDict().then(() => {
  if (settings.order === 'name') listVer++; // 日本株の読みがそろったので、名前順を並べ直す
  if (settings.order === 'up' || settings.order === 'down') fillQuotes().then(() => { listVer++; });
  let changed = false;
  for (const x of list) if (!x.name) { const n = lookupName(x.code); if (n) { x.name = n; changed = true; } }
  if (changed) saveList();
});
try { const k = sessionStorage.getItem(SCR_KEY); if (k?.startsWith('now')) setScreenOff(true, { mute: k === 'now-mute', sched: false }); else if (k && scrInTime(Date.now())) setScreenOff(true); else sessionStorage.removeItem(SCR_KEY); } catch { /* ignore */ }
applyLook();
applyData();
rebuildCharts();
stages[0].root.classList.add('active');
{
  const first = activeCache.pos.has(st.code) || activeCodes().includes(st.code) ? st.code : neighbor(1);
  if (first) show(first); else showEmpty(true);
}
updateStatus();
renderCountdown();
setInterval(tick, 1000);
keepAwake();
// 画面の向き・大きさが変わったら銘柄名の文字サイズを調整し直す
window.addEventListener('resize', () => { stages.forEach((s) => s.fitTitle()); fitStatus(); fitTicker(); if (overviewMode && ovCharts) ocAspect(); });

/* ---------------- 長時間運用のための見守り ----------------
   ・表示中のはずの銘柄が画面に出ていない状態が続いたら、描き直す
   ・チャートが空のまま（データはあるのに）なら、チャートを作り直す
   ・起動から12時間以上たち、市場が閉まっていて操作もしていないときは、ページを読み込み直してメモリを整理する */
const BOOT_AT = Date.now();
let stuckSince = 0;
setInterval(async () => {
  if (document.hidden || st.settingsOpen || !st.code) return;
  const now = Date.now();
  keepAwake(); // 画面スリープ防止が端末の都合で外れていたら、付け直す（付いていれば何もしない）
  const cur = stages[front];
  const ok = cur.code === st.code && cur.root.classList.contains('active');
  if (!ok) {
    stuckSince = stuckSince || now;
    if (now - stuckSince > 15e3) { stuckSince = 0; cur.code = null; show(st.code, { retry: true }); }
  } else {
    stuckSince = 0;
    // データがあるのにチャートが描けていない（キャンバスが失われた等）場合は作り直す
    const empty = cur.panes.some((p) => !p.box.querySelector('canvas'));
    if (empty) { rebuildCharts(); show(st.code, { retry: true }); }
  }
  const allClosed = !marketsInList().some((m) => M.marketPhase(now, m).open);
  // アラート音を使っている間は読み込み直さない（読み込み直すと、画面に触れるまで音が鳴らせなくなるため）
  // 市場の開始・終了の音、読み上げも同じ（画面に触れて音が出せる状態になっているときだけ。まだ触れていなければ元から鳴らない）
  const soundAlerts = (settings.alertSound && list.some((x) => x.alertOn)) || (soundReady && soundSettingOn());
  // 全画面で表示している間は読み込み直さない（読み込み直すと全画面が解除されるため）
  // 読み上げの途中（・用意の途中）も読み込み直さない（途中で声が切れるため）
  const voicing = st.reading || voiceBusy || spkBusy || isVoicePlaying() || isSpeaking() || voiceSoon(now);
  if (now - BOOT_AT > 12 * 3600e3 && allClosed && !soundAlerts && !voicing && !userIsTouching() && !netDlg.open && !dlg.open && !isFullscreen()) location.reload();
}, 5000);

/* ---------------- 全画面表示・ホーム画面アプリ ----------------
   ・ホーム画面に追加して起動した場合は、最初からバーが無いのでボタンも案内も出さない
   ・Safari で開いている場合は、全画面ボタン（対応端末のみ）と、ホーム画面追加の案内を出す */
function isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const root = document.documentElement;
const fsSupported = !!(root.requestFullscreen || root.webkitRequestFullscreen);
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
function syncFullBtn() {
  $('fullUse').setAttribute('href', fsElement() ? '#i-shrink' : '#i-expand');
  $('btnFull').title = fsElement() ? '全画面を終了' : '全画面表示';
}
if (!standalone && fsSupported) {
  $('btnFull').hidden = false;
  $('btnFull').addEventListener('click', () => {
    if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (root.requestFullscreen || root.webkitRequestFullscreen).call(root)?.catch?.(() => {});
    // 押した後もボタンに入力が向いたままだと、あとで Enter キー（リモコン・キーボード）を押したときに全画面が解除されるため外す
    $('btnFull').blur();
  });
  ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => {
    syncFullBtn();
    setTimeout(() => stages.forEach((s) => s.fitTitle()), 300);
  }));
}
const isTouchDevice = navigator.maxTouchPoints > 0;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && isTouchDevice);
// iPad/iPhone でホーム画面に追加した場合だけ保存場所が分かれるので、引き継ぎ機能を出す
if (isIOS) $('transferSection').hidden = false;

// 以前の版で登録したサービスワーカーがあれば解除する（今は使わない）
navigator.serviceWorker?.getRegistrations?.().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});

// 全画面で使っていた場合は、次に開いたとき最初に画面に触れた時点で全画面に戻す
// （ブラウザの決まりで、画面に触れる前に自動で全画面にはできない）
const FS_KEY = 'tm.fullscreen.v1';
if (!standalone && fsSupported) {
  ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => save(FS_KEY, !!fsElement())));
  if (load(FS_KEY, false)) {
    const resume = () => {
      if (!fsElement()) (root.requestFullscreen || root.webkitRequestFullscreen).call(root)?.catch?.(() => {});
    };
    document.addEventListener('pointerup', resume, { once: true });
  }
}

// 銘柄リストと設定の引き継ぎ（クリップボード経由）
$('btnExport').addEventListener('click', async () => {
  const text = JSON.stringify({ app: 'trade-monitor', v: 1, list, settings });
  try { await navigator.clipboard.writeText(text); toast(`${list.length}銘柄と設定をコピーしました`); }
  catch { await ask('次の文字をすべてコピーしてください', { input: text, alert: true, rows: 4 }); }
});
$('btnImport').addEventListener('click', async () => {
  const text = await ask('「銘柄と設定をコピー」でコピーした文字を貼り付けてください', { input: '', rows: 4 });
  if (!text) return;
  try {
    const d = JSON.parse(text);
    if (d.app !== 'trade-monitor' || !Array.isArray(d.list)) throw new Error();
    if (!(await ask(`${d.list.length}銘柄と設定を読み込みます。今の銘柄リストは置き換わります。よろしいですか？`))) return;
    list = cleanList(d.list) || [];
    Object.assign(settings, cleanSettings(d.settings));
    ensureTickerItems(); // 上部ティッカーの銘柄で、登録銘柄に無いものを加える
    save(KEY.settings, settings);
    saveList();
    fillSettings();
    renderList();
    takeSnapshot();
    toast('読み込みました');
  } catch { ask('読み込めませんでした。コピーした文字をそのまま貼り付けてください。', { alert: true }); }
});

/* ---------------- データのリセット ----------------
   この端末に保存しているデータ（登録銘柄・設定・株価データ・通信の記録・パスワードの記憶）をすべて消し、
   パスワードの入力画面に戻る。同じサイトのほかのアプリのデータは消さない（このアプリの tm. で始まる項目と保存先だけ）。 */
async function resetAll() {
  const yes = await ask('保存しているデータをすべて消去します。登録銘柄・お気に入り・設定・株価データもすべて消え、元に戻せません。よろしいですか？', { ok: '消去する', danger: true });
  if (!yes) return;
  resetting = true;
  stopAlarm();
  try { localStorage.removeItem('tm.auth.v1'); } catch { /* ignore */ } // 先に消す（ほかのタブも入力画面に戻る）
  await D.wipeAll();
  const removeAll = (store) => {
    try {
      const keys = [];
      for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k?.startsWith('tm.')) keys.push(k); }
      keys.forEach((k) => store.removeItem(k));
    } catch { /* ignore */ }
  };
  removeAll(localStorage);
  removeAll(sessionStorage);
  location.reload();
}
$('btnReset').addEventListener('click', () => { if (!resetting) resetAll(); });
// ほかのタブでリセットされた（パスワードの記憶が消えた）ら、このタブも入力画面に戻る（消したデータを書き戻さない）
// （同じサイトのほかのアプリが保存領域を全部消したときにも e.key === null が届くので、このアプリのパスワードの記憶が本当に消えたときだけ。
//   関係のない消去で読み込み直して、全画面が解除されないように）
window.addEventListener('storage', (e) => {
  if (e.key !== 'tm.auth.v1' && e.key !== null) return;
  let gone = !e.newValue;
  if (e.key === null) { try { gone = !localStorage.getItem('tm.auth.v1'); } catch { gone = false; } }
  if (gone) location.reload();
});

/* ---------------- 複数のタブ：登録銘柄・設定をそろえる ----------------
   このアプリを複数のタブで開いているとき、ほかのタブで変えた登録銘柄・設定をすぐ取り込む。
   （取り込まないと、このタブが持っている古い内容で保存し直して、ほかのタブでの変更を消してしまうため）
   ・取り込みは保存された内容を読むだけ（書き戻さない・通信もしない）。画面への反映は、このタブが見えているときに行う
   ・設定画面で変えかけの項目があるときは、その入力は消さない */
const chartSig = () => JSON.stringify([settings.leftTf, settings.rightTf, settings.leftBars, settings.rightBars, settings.ind, settings.ta, settings.theme, settings.colorMode, settings.font]);
let tabSync = null; // 画面にまだ反映していない変更（反映前の状態）
function adoptSaved() {
  if (resetting) return;
  const rawS = load(KEY.settings, null), nl = cleanList(load(KEY.list, null));
  const ns = rawS && cleanSettings(rawS);
  const sCh = !!ns && JSON.stringify(ns) !== JSON.stringify(settings), lCh = !!nl && JSON.stringify(nl) !== JSON.stringify(list);
  if (sCh || lCh) {
    tabSync = tabSync || { chart: chartSig(), view: viewSig(), dirty: st.settingsOpen && JSON.stringify(formValues()) !== snapForm };
    if (sCh) Object.assign(settings, ns);
    if (lCh) list = nl;
    listVer++;
  }
  if (tabSync && !document.hidden) { clearTimeout(adoptSaved.t); adoptSaved.t = setTimeout(showAdopted, 150); }
}
function showAdopted() {
  const was = tabSync;
  if (!was || document.hidden) return;
  tabSync = null;
  applyLook();
  applyData();
  const charts = was.chart !== chartSig();
  if (charts) { rebuildCharts(); haveData.clear(); stages.forEach((s) => { s.code = null; }); }
  if (st.settingsOpen) {
    if (!was.dirty) { fillSettings(); takeSnapshot(); }
    renderList();
    if (alertMode) { fillSpk(); list.forEach((x) => updateAlertRow(x.code)); }
    if (overviewMode) scheduleOverview();
  } else if (charts || was.view !== viewSig()) {
    const code = activeCodes().includes(st.code) ? st.code : neighbor(1);
    if (!code) showEmpty(true);
    else if (!bd.shown) { stages[front].code = null; show(code); }
  }
  if (settings.wakeLock) keepAwake(); else if (wake) { wake.release(); wake = null; }
  updateStatus();
  renderCountdown();
  statusKey = '';
  fitStatus();
  fitTicker();
}
window.addEventListener('storage', (e) => { if ((e.key === KEY.settings || e.key === KEY.list) && e.newValue) adoptSaved(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) adoptSaved(); }); // 裏で止められていた間の変更も

/* ---------------- 新しい版の自動読み込み ----------------
   開きっぱなしの端末でも、アプリを更新したら自動で新しい版に切り替える。
   1時間に1回、小さなファイル（version.json、GitHub 上）を確認するだけで、株価の取得先には通信しない。 */
const APP_VERSION = document.querySelector('meta[name="app-version"]')?.content || '0';
let lastUpdateCheck = Date.now();
async function checkUpdate() {
  if (document.hidden || st.settingsOpen || userIsTouching() || netDlg.open || dlg.open || $('askDialog').open) return;
  // 読み上げの途中・予定の30分前からは読み込み直さない（声が切れる・画面に触れるまで声が出せなくなるため）。5分後にまた見る
  if (st.reading || voiceBusy || spkBusy || isVoicePlaying() || isSpeaking() || voiceSoon(Date.now())) return;
  if (Date.now() - lastUpdateCheck < 55 * 60e3 || D.isOffline()) return; // 確認は1時間に1回（画面に戻ったときも同じ）
  lastUpdateCheck = Date.now();
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { version } = await r.json();
    if (!version || APP_VERSION === '0' || version === APP_VERSION) return;
    const tried = load('tm.reloadFor.v1', {});
    if (tried.v === version && Date.now() - tried.at < 30 * 60e3) return; // 30分以内に同じ版で読み込み直し済み
    // 全画面で表示している間は読み込み直さない（全画面が解除されるため）。全画面を終えたとき・画面を離れたときに切り替える
    if (isFullscreen()) { updatePending = version; return; }
    save('tm.reloadFor.v1', { v: version, at: Date.now() });
    location.reload();
  } catch { /* オフライン等は無視 */ }
}
let updatePending = '';
function applyPendingUpdate() {
  if (!updatePending || isFullscreen() || st.settingsOpen || userIsTouching()) return;
  save('tm.reloadFor.v1', { v: updatePending, at: Date.now() });
  location.reload();
}
['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => setTimeout(applyPendingUpdate, 1500)));
document.addEventListener('visibilitychange', () => { if (document.hidden) applyPendingUpdate(); });
setInterval(checkUpdate, 5 * 60e3); // 5分ごとに見て、前回の確認から1時間たっていれば確認する
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });

/* ---------------- 保存領域の掃除 ---------------- */
// 保存データの掃除で残す銘柄：登録銘柄と、ティッカー・指数ボード・読み上げで選んでいる指数（登録していなくても、毎回10年分を取り直さないように）
D.setRegistered(() => [...list.map((x) => x.code), ...auxCodes(), ...settings.voiceJPIdx, ...settings.voiceUSIdx]);
const MAINT_KEY = 'tm.maint.v1';
async function runMaintenance() {
  try {
    const r = await D.maintain();
    save(MAINT_KEY, { at: Date.now(), ...r });
  } catch { /* 次回に再試行 */ }
}
setTimeout(() => { if (Date.now() - (load(MAINT_KEY, {}).at || 0) > 20 * 3600e3) runMaintenance(); }, 5000);
setInterval(() => { if (Date.now() - (load(MAINT_KEY, {}).at || 0) > 20 * 3600e3) runMaintenance(); }, 3600e3);
