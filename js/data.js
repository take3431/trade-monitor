// データ取得・キャッシュ層
//
// 取得の工夫（チャートが出ない状態をなくすため）
//  1. 経路の複線化：Yahoo Finance へは複数の中継経路を用意し、成功率の高い順に使う。
//     応答が遅いときは別経路も並行して試し、先に返った方を採用する（ヘッジ要求）。
//     失敗した経路は一定時間休ませ、Yahoo の窓口 query1 / query2 も交互に使う。
//  2. 通信量の削減：日足10年分を1回だけ取得し、週足・月足はアプリ内で集計する。
//     以後は通常、直近5日分の小さなデータだけを取りに行き（4日以上空いたときは1か月分）、手元のデータに継ぎ足す。
//     使わない「調整後終値（adjclose）」は取得しない（includeAdjustedClose=false、日足10年分で約2割軽くなる）。
//  3. 優先度付きキュー：表示中 > 次の銘柄 > 裏での先回り取得 の順に通信し、同時通信数を制限する。
//  4. 保存済みデータは古くても必ず表示し（stale-while-revalidate）、裏で更新する。
import { isFresh, dayKey, dataLive, justOpened, awaitingToday } from './market.js?v=20261231095242';
import { yahooSymbol, marketOfCode } from './names.js?v=20261231095242';

// Yahoo のシンボル（日本株は .T を付ける。米国株はそのまま）
const ySym = yahooSymbol;
const mkt = marketOfCode;
// データの有効時間：東証・米国の取引時間外は、それ以外の銘柄（暗号資産・為替・先物など）を長めの間隔で更新する
const ttlFor = (market, now = Date.now()) => (market !== 'JP' && market !== 'US' && !cfg.coreLive(now) ? Math.max(cfg.ttlMs, cfg.ttlOffMs) : cfg.ttlMs) * paceFactor(now);
// 取引が始まってすぐ（データが動き始めて10分以内）で、まだ今日の値が届いていない銘柄は、40秒たったら取り直す
// （始まった直後に取ると、まだ前日の値のことがある。ふつうの間隔（2分〜）まで待たずに、今日の値を早く出す）
const OPEN_RETRY_MS = 40e3;
const ttlOf = (code, b, now = Date.now()) => {
  const m = mkt(code), t = ttlFor(m, now);
  return b?.meta?.time && justOpened(m, now) && awaitingToday(m, b.meta.time, now) ? Math.min(t, OPEN_RETRY_MS) : t;
};

const YH = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

// 足種ごとの設定（1d/1wk/1mo は日足10年分から作る）
export const TF = {
  '5m': { label: '5分', title: '5分足 (5min)', ma: [5, 25],
    periods: [[66, '1日'], [132, '2日'], [330, '5日']], def: 132, short: '5m' },
  '1d': { label: '日足', title: '日足 (Daily)', ma: [5, 25],
    periods: [[63, '3ヶ月'], [126, '6ヶ月'], [250, '1年'], [490, '2年']], def: 126, short: '1D' },
  '1wk': { label: '週足', title: '週足 (Weekly)', ma: [13, 26],
    periods: [[52, '1年'], [104, '2年'], [260, '5年'], [0, '10年']], def: 104, short: '1W' },
  '1mo': { label: '月足', title: '月足 (Monthly)', ma: [12, 24],
    periods: [[36, '3年'], [60, '5年'], [0, '10年']], def: 0, short: '1M' },
};

const cfg = {
  proxy: '', fallback: true, demo: false, ttlMs: 120e3, timeout: 15000,
  ttlOffMs: 120e3, coreLive: () => true, // 東証・米国の取引時間外は、暗号資産・為替・先物などを ttlOffMs ごとに更新
  approxOpen: false,          // true：当日の始値を近似する（表示対象が多いとき。openMode で取り方を決める）
  openMode: 'exact',          // 始値：exact＝1銘柄ずつ正確に ／ 1m・5m・15m＝最初の1分・5分・15分の値 ／ prev＝前日の終値で代用（通信なし）
  fullDays: 730,              // 10年分の定期の取り直しの間隔（日。銘柄ごとに最大59日ずらす）
  fixDays: 27,                // 近似した始値を、直近1か月分の正確な日足で直す間隔（日）
  ttl5Ms: 5 * 60e3,           // 5分足の有効時間（銘柄数・切り替え間隔に応じて延ばす）
  cap5: 1000,                 // 5分足を取る回数の1日の上限（通信量・回数の上限に収めるため）
  keepDaily: 0,               // 日足を保存する本数（0なら520本。長い移動平均を表示するときだけ増やす）
  liveAhead: 5,               // 取引時間中、まとめて取得に含めるのは「この先この件数以内に表示する銘柄」だけ
  upcoming: () => [],         // この先表示される銘柄（まとめて取得の対象を選ぶのに使う）
  tickerCodes: () => [],      // 上部ティッカーに出す銘柄（まとめて取得に相乗りさせる）
  alertCodes: () => [],       // 株価アラートを ON にしている銘柄（まとめて取得の空きに相乗りさせる）
};
export function configure(o) { Object.assign(cfg, o); }

/* ======================= 中継経路 ======================= */
const enc = encodeURIComponent;
const jsonBody = (t) => JSON.parse(t);
const ROUTES = [
  { id: 'jina', label: 'r.jina.ai', score: 0.9,
    build: (u) => `https://r.jina.ai/${u}`,
    parse: (t) => {
      const i = t.indexOf('{"chart"');
      const s = i >= 0 ? i : t.indexOf('{');
      if (s < 0) throw new Error('応答形式不正');
      return JSON.parse(t.slice(s, t.lastIndexOf('}') + 1));
    } },
  { id: 'allorigins-get', label: 'allorigins(get)', score: 0.4,
    build: (u) => `https://api.allorigins.win/get?url=${enc(u)}`,
    parse: (t) => JSON.parse(JSON.parse(t).contents) },
  { id: 'allorigins-raw', label: 'allorigins(raw)', score: 0.35,
    build: (u) => `https://api.allorigins.win/raw?url=${enc(u)}`, parse: jsonBody },
  { id: 'codetabs', label: 'codetabs', score: 0.3,
    build: (u) => `https://api.codetabs.com/v1/proxy?quest=${enc(u)}`, parse: jsonBody },
];
// 以前の設定で保存された公開プロキシは独自プロキシとして扱わない
const LEGACY = /corsproxy\.io|allorigins\.win|codetabs\.com/;

function customRoute() {
  const tpl = (cfg.proxy || '').trim();
  if (!tpl || LEGACY.test(tpl)) return null;
  if (!customRoute.r || customRoute.r.tpl !== tpl) {
    let label = 'custom';
    try { label = new URL(tpl.replace(/\{(raw)?url\}/, '')).hostname; } catch { /* keep */ }
    customRoute.r = {
      id: 'custom', label, tpl, score: 1,
      build: (u) => (tpl.includes('{url}') ? tpl.replace('{url}', enc(u)) : tpl.includes('{rawurl}') ? tpl.replace('{rawurl}', u) : tpl + enc(u)),
      parse: jsonBody,
    };
  }
  return customRoute.r;
}

const cooldown = new Map(); // id -> 再利用可能になる時刻
/* 中継ごとの調子（続けて失敗した回数・休ませる時刻・評価）を覚えておく。
   止まっている中継（応答なし・500番台など）を何度も試さないよう、続けて失敗するほど長く休ませる
   （20秒 → 2分 → 10分 → 1時間）。一度成功すれば元に戻す。読み込み直しても覚えておく。 */
const ROUTES_KEY = 'tm.routes.v1';
const routeFails = new Map(); // id -> 続けて失敗した回数
const ROUTE_REST = [20e3, 2 * 60e3, 10 * 60e3, 60 * 60e3];
function saveRoutes() {
  const o = {};
  for (const r of [...ROUTES, customRoute()].filter(Boolean)) o[r.id] = { n: routeFails.get(r.id) || 0, until: cooldown.get(r.id) || 0, score: r.score };
  try { localStorage.setItem(ROUTES_KEY, JSON.stringify(o)); } catch { /* ignore */ }
}
function loadRoutes() {
  try {
    const o = JSON.parse(localStorage.getItem(ROUTES_KEY)) || {};
    const now = Date.now();
    for (const r of ROUTES) {
      const x = o[r.id];
      if (!x) continue;
      if (x.n) routeFails.set(r.id, x.n);
      if (x.until > now) cooldown.set(r.id, x.until);
      if (Number.isFinite(x.score)) r.score = Math.min(1, Math.max(0.05, x.score));
    }
  } catch { /* ignore */ }
}
loadRoutes();

function routeOrder() {
  const c = customRoute();
  let list = c ? [c] : [];
  if (!c || cfg.fallback) list = list.concat(ROUTES);
  const now = Date.now();
  const ready = list.filter((r) => !(cooldown.get(r.id) > now)).sort((a, b) => b.score - a.score);
  if (ready.length) return ready;
  // 全部休止中なら、一番早く復帰するものを使う
  return list.sort((a, b) => (cooldown.get(a.id) || 0) - (cooldown.get(b.id) || 0)).slice(0, 1);
}

function routeOk(r) {
  if (softStreak) { softStreak = 0; saveCool(); }
  const was = routeFails.get(r.id) || cooldown.has(r.id);
  r.score = r.score * 0.7 + 0.3;
  cooldown.delete(r.id);
  routeFails.delete(r.id);
  if (was) saveRoutes();
}

/* ---- 相手が嫌がり始めたら、すぐに引く ----
   ・回数制限（429）を受けたら全体を止める。30分以内に続けて受けるほど長く（15秒→1分→5分→30分）。
     相手が「何秒待って」と返してきたら（Retry-After）、それより短くはしない。
   ・10分間に通信の失敗が5回以上あったら、表示中の銘柄以外の通信（先読み・裏の取り込み）を30分止める。
     止め終わってすぐ（10分以内）にまた失敗したら、次は倍の長さ止める（30分→1時間→2時間→4時間）。1回でも成功したら元に戻す。
     中継がつながらない日（週末など）に、30分ごとに何度も試して1日の回数を使い切らないように。 */
const COOL_KEY = 'tm.cool.v1';
const rateHits = [];
const failTimes = [];
let softHold = 0, softStreak = 0;
// 止める時刻と、最近回数制限を受けた時刻は保存しておく（12時間ごとの読み込み直し・版の更新・タブの交代でも続ける）
function saveCool() {
  try { localStorage.setItem(COOL_KEY, JSON.stringify({ hold, soft: softHold, streak: softStreak, hits: rateHits })); } catch { /* ignore */ }
}
function loadCool() {
  try {
    const c = JSON.parse(localStorage.getItem(COOL_KEY));
    if (!c) return;
    const now = Date.now();
    if (c.hold > now) hold = Math.max(hold, c.hold);
    if (c.soft > now) softHold = Math.max(softHold, c.soft);
    if (c.soft && now - c.soft < 10 * 60e3) softStreak = Math.max(softStreak, c.streak || 0); // 止め終わってすぐなら、段階を引き継ぐ
    for (const t of c.hits || []) if (now - t < 30 * 60e3 && !rateHits.includes(t)) rateHits.push(t);
    rateHits.sort((a, b) => a - b);
  } catch { /* ignore */ }
}
const quietError = (msg, flag) => Object.assign(new Error(msg), { quiet: true, [flag]: true });
// 通信を控えている最中か（回数制限で全体を止めている間も含む）
export const cooling = () => softHold > Date.now() || hold > Date.now();
function noteFailure() {
  const now = Date.now();
  while (failTimes.length && now - failTimes[0] > 10 * 60e3) failTimes.shift();
  failTimes.push(now);
  if (softHold >= now) return;
  const again = softStreak > 0 && now - softHold < 10 * 60e3; // 止め終わってすぐの失敗
  if (!again && failTimes.length < 5) return;
  if (!again) softStreak = 0;
  const min = 30 * 2 ** Math.min(softStreak, 3); // 30分→1時間→2時間→4時間
  softStreak++;
  softHold = now + min * 60e3;
  failTimes.length = 0;
  saveCool();
  record({ t: now, code: '—', what: `失敗が続いたため、表示中の銘柄以外の通信を${min < 60 ? `${min}分` : `${min / 60}時間`}控えます`, route: '—', ok: true, ms: 0, note: '' });
}
// countHit：同じ1回の取得で複数の経路から回数制限を受けても、段階を上げるのは1回だけ
function routeFail(r, status, retryAfterMs = 0, countHit = true) {
  r.score *= 0.6;
  const now = Date.now();
  if (status === 429) {
    while (rateHits.length && now - rateHits[0] > 30 * 60e3) rateHits.shift();
    if (countHit || !rateHits.length) rateHits.push(now);
    saveCool();
    const step = [15e3, 60e3, 5 * 60e3, 30 * 60e3][Math.min(rateHits.length - 1, 3)];
    const wait = Math.max(step, Math.min(retryAfterMs, 60 * 60e3));
    cooldown.set(r.id, now + Math.max(90e3, wait));
    pauseAll(wait);
    if (wait >= 60e3) record({ t: now, code: '—', what: `回数制限を受けたため、通信を${Math.round(wait / 60e3)}分止めます`, route: r.label, ok: true, ms: 0, note: '' });
  } else {
    // 続けて失敗するほど長く休ませる（拒否 401/403 は最初から30分以上）
    const n = (routeFails.get(r.id) || 0) + 1;
    routeFails.set(r.id, n);
    const rest = ROUTE_REST[Math.min(n - 1, ROUTE_REST.length - 1)];
    cooldown.set(r.id, now + Math.max(rest, status === 401 || status === 403 ? 30 * 60e3 : 0));
    if (n === 3) record({ t: now, code: '—', what: `中継「${r.label}」の失敗が続いているため、しばらく使いません`, route: r.label, ok: true, ms: 0, note: '' });
  }
  saveRoutes();
}
// Retry-After（秒数または日時）をミリ秒に
function retryAfterOf(res) {
  const v = res.headers?.get?.('Retry-After');
  if (!v) return 0;
  const n = Number(v);
  const ms = Number.isFinite(n) ? n * 1000 : Date.parse(v) - Date.now();
  return ms > 0 ? ms : 0;
}

/* ---- タブを2つ開いても、通信するのは1つだけ ----
   画面に出ているタブのうち1つだけが通信し、ほかのタブは保存済みのデータで表示する（同じ端末・同じブラウザ内）。
   通信役のタブは4秒ごとに印を更新し、10秒更新が無ければ（閉じた・裏に回った）別のタブが引き継ぐ。 */
const TAB_ID = Math.random().toString(36).slice(2);
const LEADER_KEY = 'tm.leader.v1';
let leader = true;
function checkLeader() {
  if (cfg.demo || typeof document === 'undefined') { leader = true; return; }
  try {
    const now = Date.now();
    const cur = JSON.parse(localStorage.getItem(LEADER_KEY) || 'null');
    const mine = !!cur && cur.id === TAB_ID;
    if (document.hidden) {
      if (mine) localStorage.removeItem(LEADER_KEY); // 裏に回ったら、すぐに譲る
      leader = false;
    } else if (mine || !cur || Math.abs(now - cur.t) > 10e3) { // 時計が戻って印が未来の時刻になっても、引き継げるように
      localStorage.setItem(LEADER_KEY, JSON.stringify({ id: TAB_ID, t: now }));
      if (!leader) loadCool(); // 通信役を引き継いだら、前の通信役が止めていた分も守る
      leader = true;
    } else {
      leader = false;
    }
  } catch { leader = true; } // 保存できない環境では、今までどおり通信する
}
export const isLeader = () => { checkLeader(); return leader; };

/* ---- 通信が切れているとき ----
   端末がネットにつながっていない間は取りに行かない（1日の回数も数えない）。
   つながっているはずなのに全部の経路が「接続不可」で失敗したときも、通信切れとみなす。
   その失敗は中継の評価・失敗の回数・1日の回数に入れず、30秒おいてから再開する。 */
let netDownUntil = 0;
export const isOffline = () => (typeof navigator !== 'undefined' && navigator.onLine === false) || netDownUntil > Date.now();
const offlineError = () => quietError('通信が切れています（保存済みのデータで表示します）', 'offline');
if (typeof window !== 'undefined') window.addEventListener('online', () => { netDownUntil = 0; });

/* ---- 端末の時計のずれ ----
   取引時間かどうかは端末の時計で判断するため、時計が遅れていると閉場後も「取引中」と思って通信してしまう。
   Yahoo の「最後の取引時刻」が端末の時刻より10分以上未来なら、時計が遅れているとみなして画面で知らせる。 */
let clockBehindMs = 0;
export const clockSkew = () => clockBehindMs;
function noteMarketTime(t) {
  if (!t) return;
  const ahead = t * 1000 - Date.now();
  clockBehindMs = ahead > 10 * 60e3 ? ahead : 0;
}
export const amLeader = () => leader; // 確認だけ（保存領域を読まない。画面の表示用）
if (typeof window !== 'undefined') {
  setInterval(checkLeader, 4000);
  document.addEventListener('visibilitychange', checkLeader);
  window.addEventListener('pagehide', () => {
    try { const cur = JSON.parse(localStorage.getItem(LEADER_KEY) || 'null'); if (cur?.id === TAB_ID) localStorage.removeItem(LEADER_KEY); } catch { /* ignore */ }
  });
}
const followerError = () => quietError('別のタブで通信中のため、保存済みのデータで表示します', 'follower');

const HEDGE_MS = 6000;
let hostFlip = 0;

// 1件の Yahoo API 呼び出しを、経路を切り替えながら成功するまで試みる
/* ======================= 1日の通信回数の上限 =======================
   日本時間0時区切りで数える。上限に達したら、その日は保存済みのデータで表示を続ける。
   ・ふだんの更新：1日360回まで（裏での取得は290回まで。表示に必要な通信のために70回は残す）。
     通信の計画は1日260回に収まるように立てるので、ふつうは100回ほど余る。
     計画より速く使っているとき（その時刻までの目安を超えたとき）は、更新の間隔を自動で延ばす（paceFactor）
   ・10年分の取り込み（初回・分割併合の反映・定期の取り直し）：別枠で1日150回まで
     新規登録は1日100銘柄までなので、ふつうは足りる。足りない日は翌日に回す
     （定期の取り直しは直近分の継ぎ足しで代用し、データの無い銘柄は自動切替で飛ばす）。
   通信の速さは、1分に12回・裏では4回・同時2本まで。一度にたくさん通信しないことで、
   中継サーバー・Yahoo から回数制限（ban）を受けないようにする。 */
export const DAILY_CAP = 360;
const WARM_CAP = 290;
export const INIT_CAP = 150;
// 1日の上限に達した日でも、後場の始まりと引け後に株価を最低限更新するための別枠（20銘柄で1回。999銘柄×2回で100回）
const EMERG_CAP = 120;
const BUDGET_KEY = 'tm.budget.v1';
let budget = { d: '', n: 0, i: 0 };
try { budget = JSON.parse(localStorage.getItem(BUDGET_KEY)) || budget; } catch { /* ignore */ }
function budgetToday() {
  try { budget = JSON.parse(localStorage.getItem(BUDGET_KEY)) || budget; } catch { /* ignore */ }
  const today = dayKey(Date.now());
  if (budget.d !== today) budget = { d: today, n: 0, i: 0 };
  budget.i = budget.i || 0;
  return budget;
}
// 通信切れで相手に届かなかった分は、1日の回数から戻す
function refundBudget(initial, emergency = false) {
  const b = budgetToday();
  if (emergency) b.e = Math.max(0, (b.e || 0) - 1);
  else if (initial) b.i = Math.max(0, b.i - 1); else b.n = Math.max(0, b.n - 1);
  try { localStorage.setItem(BUDGET_KEY, JSON.stringify(b)); } catch { /* ignore */ }
}
function useBudget(prio, initial = false, emergency = false) {
  const b = budgetToday();
  if (emergency) {
    if ((b.e || 0) >= EMERG_CAP) return false;
    b.e = (b.e || 0) + 1;
  } else if (initial) {
    if (b.i >= INIT_CAP) return false;
    b.i++;
  } else {
    if (b.n >= (prio === PRIO.warm ? WARM_CAP : DAILY_CAP)) return false;
    b.n++;
  }
  try { localStorage.setItem(BUDGET_KEY, JSON.stringify(b)); } catch { /* ignore */ }
  return true;
}
// 今日の10年分の取り込み枠が残っているか
export const initAvailable = () => budgetToday().i < INIT_CAP;
export function budgetStatus() {
  const b = budgetToday();
  return { used: b.n, cap: DAILY_CAP, over: b.n >= DAILY_CAP, init: b.i, initCap: INIT_CAP, initOver: b.i >= INIT_CAP, emerg: b.e || 0 };
}
// どの上限に達したかで文を変える（10年分の取り込み・裏での取得の上限は、表示中の銘柄の更新は続くので目立たせない）
const overError = (prio = PRIO.show, initial = false) => {
  const b = budgetToday();
  if (initial) return Object.assign(new Error(`今日の10年分の取り込み（${INIT_CAP}銘柄）は終わりました。続きは明日取り込みます`), { budget: true, quiet: true });
  if (b.n < DAILY_CAP) return Object.assign(new Error(`裏での取得は今日の分（${WARM_CAP}回）を使い切りました。表示中の銘柄は更新を続けます`), { budget: true, quiet: true });
  return Object.assign(new Error(`本日の通信上限（${DAILY_CAP}回）に達しました`), { budget: true });
};
/* 使う速さの目安：その時刻までに使ってよい回数（0時に40回（ただし80回までは延ばさない）、そこから24時に「上限−60回」まで一定の割合で増える）。
   これを超えて使っているときは、更新の間隔をその割合だけ延ばす（最大6倍）。24時間動かしても上限の手前で収まり、
   最後の60回は手での操作・読み上げの分として残る。ふつうの使い方ではほとんど超えない。30秒ごとに計算し直す */
const PACE_END = DAILY_CAP - 60;
let paceMemo = { at: 0, f: 1 };
export function paceFactor(now = Date.now()) {
  if (now - paceMemo.at < 30e3) return paceMemo.f;
  const b = budgetToday();
  const frac = ((now + 9 * 3600e3) % 86400e3) / 86400e3;
  // 米国の取引（日本時間の0時〜6時）は1日の始めにあるので、早い時間でも80回までは延ばさない
  const allow = Math.max(80, 40 + (PACE_END - 40) * frac);
  paceMemo = { at: now, f: b.n > allow ? Math.min(6, b.n / allow) : 1 };
  return paceMemo.f;
}

/* ======================= 通信の記録（画面の「通信状況」で表示） ======================= */
const LOG_MAX = 80;
const netLogList = [];
const netListeners = new Set();
const NET_DAY_KEY = 'tm.netcount.v1';
let netDay = { d: '', n: 0 };
try { netDay = JSON.parse(localStorage.getItem(NET_DAY_KEY)) || netDay; } catch { /* ignore */ }
let lastNetAt = 0;
export const onNetLog = (fn) => netListeners.add(fn);
export const netLog = () => netLogList;
// 通信の記録は、読み込み直し（12時間ごとの整備・版の更新）のあとも見られるように、直近40件を保存しておく
const NET_LOG_KEY = 'tm.netlog.v1';
try { for (const x of JSON.parse(localStorage.getItem(NET_LOG_KEY)) || []) if (x && x.t) netLogList.push(x); } catch { /* ignore */ }
function record(ev) {
  if (ev.code !== '—') { // 知らせ（「通信を控えます」など）は通信に数えない
    try { netDay = JSON.parse(localStorage.getItem(NET_DAY_KEY)) || netDay; } catch { /* ignore */ }
    const today = dayKey(Date.now());
    if (netDay.d !== today) netDay = { d: today, n: 0 };
    netDay.n++;
    // 今日の内訳（何のための通信か・失敗した回数）。上限に近づいた原因を、通信状況の画面で確かめられるように
    const by = netDay.by || (netDay.by = {});
    const k = (ev.what || 'その他').replace(/「.*」|（.*）/g, '') || 'その他'; // 「銘柄検索」「日足の更新」などにまとめる
    by[k] = (by[k] || 0) + 1;
    if (!ev.ok) netDay.ng = (netDay.ng || 0) + 1;
    try { localStorage.setItem(NET_DAY_KEY, JSON.stringify(netDay)); } catch { /* ignore */ }
  }
  lastNetAt = ev.t;
  netLogList.unshift(ev);
  if (netLogList.length > LOG_MAX) netLogList.pop();
  try { localStorage.setItem(NET_LOG_KEY, JSON.stringify(netLogList.slice(0, 40))); } catch { /* ignore */ }
  netListeners.forEach((f) => { try { f(ev); } catch { /* ignore */ } });
}
export function netStats() {
  const now = Date.now();
  const today = dayKey(now);
  return {
    lastMin: starts.filter((t) => now - t < 60e3).length,
    perMin: PER_MIN,
    today: netDay.d === today ? netDay.n : 0,
    by: netDay.d === today ? netDay.by || {} : {}, failed: netDay.d === today ? netDay.ng || 0 : 0,
    pace: paceFactor(now),
    active, queued: queue.length, lastAt: lastNetAt,
    pausedUntil: hold > now ? hold : 0,
  };
}

function fetchYahoo(path, ctx = {}, check = (j) => j && j.chart) {
  if (wiped) return Promise.reject(quietError('リセットしました', 'wiped'));
  if (!isLeader()) return Promise.reject(followerError());
  if (isOffline()) return Promise.reject(offlineError());
  // 通信を控えている間は、試す経路も2つまで（失敗が続いている相手に何度も頼まない）
  const order = cooling() ? routeOrder().slice(0, 2) : routeOrder();
  return new Promise((resolve, reject) => {
    let idx = 0, pending = 0, done = false, hit429 = false, n429 = 0, tries = 0;
    const errs = [], ctrls = [];
    const netFails = []; // 「接続不可」で失敗した経路（通信切れかどうかは最後に判断する）
    // 最後に：全部「接続不可」なら通信切れ（数えない）。そうでなければ、保留していた失敗を数える
    const giveUp = () => {
      finish();
      if (netFails.length && netFails.length === tries) {
        for (let i = 0; i < tries; i++) refundBudget(!!ctx.initial, !!ctx.emergency);
        netDownUntil = Date.now() + 30e3;
        reject(offlineError());
        return;
      }
      for (const r of netFails) { routeFail(r, 0); noteFailure(); }
      reject(new Error(errs.join(' / ') || '取得失敗'));
    };
    let hedge = null;
    const finish = () => { done = true; clearTimeout(hedge); ctrls.forEach((c) => c.abort()); };
    const launch = () => {
      if (done || idx >= order.length) return;
      if (!useBudget(ctx.prio, !!ctx.initial, !!ctx.emergency)) {
        if (pending === 0) { finish(); reject(overError(ctx.prio, !!ctx.initial)); }
        return;
      }
      tries++;
      const r = order[idx++];
      const url = `${YH[hostFlip++ % 2]}${path}${path.includes('?') ? '&' : '?'}_=${Math.floor(Date.now() / 30000)}`;
      const ctrl = new AbortController();
      ctrls.push(ctrl);
      const timer = setTimeout(() => ctrl.abort(), cfg.timeout);
      pending++;
      (async () => {
        let status = 0, retryAfter = 0;
        const t0 = Date.now();
        const ev = { t: t0, code: ctx.code || '', what: ctx.what || '', route: r.label, ok: false, ms: 0, note: '' };
        try {
          const res = await fetch(r.build(url), { signal: ctrl.signal, cache: 'no-store' });
          status = res.status;
          if (status === 429 || status === 503) retryAfter = retryAfterOf(res);
          if (!res.ok) throw new Error(status === 401 || status === 403 ? '拒否' : status === 429 ? '回数制限' : `HTTP ${status}`);
          const text = await res.text();
          // 中継によっては、回数制限を成功（200）の応答の文章で知らせてくる。その場合も 429 と同じに扱う
          if (/too many requests|rate.?limit(ed)?|quota exceeded/i.test(text.slice(0, 600)) && !/^\s*\{"(chart|spark|quotes|explains)"/.test(text)) {
            status = 429;
            throw new Error('回数制限');
          }
          const json = r.parse(text);
          if (!check(json)) throw new Error('応答形式不正');
          noteMarketTime(json?.chart?.result?.[0]?.meta?.regularMarketTime);
          ev.ok = true; ev.ms = Date.now() - t0;
          if (done) { ev.note = '別経路が先に応答'; record(ev); return; }
          record(ev);
          routeOk(r);
          finish();
          resolve(json);
        } catch (e) {
          const why = e.name === 'AbortError' ? (done ? '中止（別経路が応答）' : 'タイムアウト') : e instanceof SyntaxError ? '応答形式不正' : e.name === 'TypeError' ? '接続不可' : e.message;
          ev.ms = Date.now() - t0; ev.note = why;
          record(ev);
          if (done) return;
          if (e.name === 'TypeError' && !status) {
            netFails.push(r); // 接続不可：端末側の通信切れかもしれないので、数えるのは最後に判断
            if (typeof navigator !== 'undefined' && navigator.onLine === false) idx = order.length; // 明らかに切れていれば残りは試さない
          } else {
            // 404 は銘柄コード違いなので、中継の調子・相手の混雑とは数えない
            if (status !== 404) { routeFail(r, status, retryAfter, !hit429); noteFailure(); }
            if (status === 429) { hit429 = true; n429++; }
          }
          errs.push(`${r.label}: ${why}`);
        } finally {
          clearTimeout(timer);
          pending--;
          if (!done) {
            // 2つの経路で続けて回数制限を受けたら、残りの経路は試さない（相手側が混んでいるので引く）
            if (idx < order.length && n429 < 2) launch();
            else if (pending === 0) giveUp();
          }
        }
      })();
    };
    launch();
    // 遅いときは次の経路も並行して試す。ただし表示中の銘柄で、まだ何も表示できるデータが無いときだけ、かつ予備の経路が最近うまくいっている場合だけ
    // （保存済みのデータを表示できている更新・先読み・裏の取り込みは待てるので、同じデータを2回取らない）
    // 回数制限を受けた・全体を止めている・通信を控えている間は並行して送らない（失敗が続く相手に同じ頼みを重ねない）
    hedge = setTimeout(() => { if (ctx.prio === PRIO.show && ctx.urgent && !hit429 && !cooling() && order[idx] && order[idx].score >= 0.5) launch(); }, HEDGE_MS);
  });
}

/* ======================= 優先度付きキュー ======================= */
export const PRIO = { show: 0, prefetch: 1, warm: 2 };
// 通信量の上限（中継先・Yahoo から制限されないための安全装置）
//  - 同時通信は2本まで、開始間隔は1.5秒以上
//  - 1分間に開始する通信は12回まで（表示中の銘柄は優先。裏の先回り取得は4回まで）
const MAX_ACTIVE = 2;
const MIN_GAP_MS = 1500;
const PER_MIN = 12;
const PER_MIN_WARM = 4;
let active = 0, lastStart = 0;
const starts = [];
const queue = [];
let hold = 0; // 回数制限を受けたら全体を一時停止する時刻
export function pauseAll(ms) { hold = Math.max(hold, Date.now() + ms); saveCool(); }
loadCool();

function schedule(prio, fn, em = false) {
  return new Promise((resolve, reject) => {
    queue.push({ prio, fn, resolve, reject, t: Date.now(), em });
    queue.sort((a, b) => a.prio - b.prio || a.t - b.t);
    pump();
  });
}
function pump() {
  if (active >= MAX_ACTIVE || !queue.length) return;
  {
    // 上限に達したら、取りやめる（「最低限の更新」は別枠なので通す）
    const bs = budgetStatus();
    if (bs.over && bs.initOver) {
      for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].em) queue.splice(i, 1)[0].reject(overError(PRIO.show));
      if (!queue.length) return;
    }
  }
  const now = Date.now();
  if (lastStart > now) { lastStart = now; starts.length = 0; } // 端末の時計が戻ったとき、長く待ち続けないように
  if (softHold > now && queue[0].prio !== PRIO.show) {
    while (queue.length && queue[0].prio !== PRIO.show) queue.shift().reject(quietError('通信を控えています', 'cooling'));
    if (!queue.length) return;
  }
  while (starts.length && now - starts[0] > 60e3) starts.shift();
  const limit = queue[0].prio === PRIO.warm ? PER_MIN_WARM : PER_MIN;
  let wait = Math.max(lastStart + MIN_GAP_MS - now, hold - now);
  if (starts.length >= limit) wait = Math.max(wait, starts[0] + 60e3 - now);
  if (wait > 0) { clearTimeout(pump.t); pump.t = setTimeout(pump, wait + 5); return; }
  const job = queue.shift();
  active++;
  lastStart = now;
  starts.push(now);
  let released = false;
  const release = () => { if (released) return; released = true; active--; pump(); };
  // 通常は各通信のタイムアウトで必ず終わる。経路を順に試すと60秒を超えることがあるので、
  // 途中で打ち切って同時通信数の上限を超えないよう、見張りは長めにする（本当に止まったときだけ働く）
  const guard = setTimeout(() => { job.reject(new Error('処理が長すぎるため中断')); release(); }, 180e3);
  Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => { clearTimeout(guard); release(); });
  pump();
}
export function isIdle() { return active === 0 && queue.length === 0; }

/* ======================= 保存（メモリ + IndexedDB） ======================= */
let dbp = null;
const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);
function resetDb() { const old = dbp; dbp = null; old?.then((d) => { try { d?.close(); } catch { /* ignore */ } }); }
function db() {
  if (!dbp) {
    dbp = withTimeout(new Promise((res, rej) => {
      const r = indexedDB.open('trade-monitor', 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('series')) d.createObjectStore('series');
        // 目次：key -> 最終更新時刻（掃除のときに大きなデータを読まずに済むように）
        if (!d.objectStoreNames.contains('index')) d.createObjectStore('index');
      };
      r.onsuccess = () => {
        const d = r.result;
        d.onclose = resetDb;               // 接続が切れたら次回作り直す
        d.onversionchange = () => { d.close(); resetDb(); };
        res(d);
      };
      r.onerror = () => rej(r.error);
    }).catch(() => null), 4000, null);
  }
  return dbp;
}
let lastIdbError = '';
async function idb(mode, fn, store = 'series') {
  if (wiped) return null; // リセット後は保存先を作り直さない（すぐに読み込み直す）
  const d = await db();
  if (!d) { resetDb(); return null; }
  const op = new Promise((res) => {
    try {
      const q = fn(d.transaction(store, mode).objectStore(store));
      q.onsuccess = () => res(q.result ?? null);
      q.onerror = (e) => { lastIdbError = q.error?.name || ''; e.preventDefault?.(); res(null); };
    } catch (e) { lastIdbError = e?.name || ''; if (e?.name !== 'QuotaExceededError') resetDb(); res(null); }
  });
  // 応答が無いときは諦める（保存済みデータはメモリにもあるので表示は続けられる）
  const v = await withTimeout(op, 3000, undefined);
  if (v === undefined) { resetDb(); return null; }
  return v;
}
// 使った順に並べ、上限を超えたら古いものから捨てる Map（保存先には残っているので、必要になれば読み直す）
class LRU extends Map {
  constructor(max) { super(); this.max = max; }
  get(k) { if (!super.has(k)) return undefined; const v = super.get(k); super.delete(k); super.set(k, v); return v; }
  set(k, v) { super.delete(k); super.set(k, v); while (this.size > this.max) super.delete(this.keys().next().value); return this; }
}
const MEM_MAX = 60;
const mem = new LRU(MEM_MAX);
const memAt = new Map(); // key -> 保存先から読んだ（書いた）時刻（通信役でないタブが読み直す目安）
const keyOf = (code, kind) => `${cfg.demo ? 'demo|' : ''}${code}|${kind}`;
async function getStored(code, kind) {
  const k = keyOf(code, kind);
  if (mem.has(k) && (leader || Date.now() - (memAt.get(k) || 0) < 15e3)) return mem.get(k);
  const v = await idb('readonly', (s) => s.get(k));
  if (v) { mem.set(k, v); memAt.set(k, Date.now()); }
  return v ?? mem.get(k);
}
async function putStored(code, kind, v) {
  const k = keyOf(code, kind);
  mem.set(k, v);
  memAt.set(k, Date.now());
  if (cfg.demo) return;
  let ok = await idb('readwrite', (s) => s.put(v, k));
  if (ok == null && lastIdbError === 'QuotaExceededError') {
    // 保存領域がいっぱい：不要なデータを掃除してからもう一度だけ試す（だめでもメモリ上のデータで表示は続く）
    await maintain({ aggressive: true });
    ok = await idb('readwrite', (s) => s.put(v, k));
  }
  if (ok != null) idb('readwrite', (s) => s.put({ t: v.fetchedAt || Date.now(), s: approxBytes(v) }, k), 'index');
  // 新しく取得した現在値を知らせる（アラート判定用。追加の通信はしない）
  if (kind === 'base' && v.fetchedAt) {
    const q = quoteWithTime(v);
    if (q?.price != null) priceListeners.forEach((f) => { try { f(code, q.price, q); } catch { /* ignore */ } });
  }
}
// 保存データ1件のおおよその大きさ（バイト。足1本＝数値6つで約60バイトとして数える。中身を文字にして測るほどの手間はかけない）
const approxBytes = (v) => 200 + ((v?.bars?.length || 0) + (v?.wk?.length || 0) + (v?.mo?.length || 0)) * 60;
const stampOf = (x) => (typeof x === 'number' ? x : x?.t || 0); // 目次の値（旧版は時刻だけ、今は { t: 時刻, s: 大きさ }）
const priceListeners = new Set();
export const onPrice = (fn) => priceListeners.add(fn);
// 保存済みの現在値（通信しない。表示用の記憶領域も使わない）
// 保存済みの現在値・前日比・データの時刻（通信しない。表示用の記憶領域も使わない）
//  ※日足を丸ごと読むので、呼び出し側で結果を覚えておき、何度も呼ばないこと
export async function peekQuote(code) {
  const k = keyOf(code, 'base');
  return quoteWithTime(mem.has(k) ? mem.get(k) : await idb('readonly', (s) => s.get(k)));
}
function quoteWithTime(v) {
  const q = quoteOfBase(v);
  if (!q) return null;
  const last = v.bars[v.bars.length - 1];
  return { ...q, time: v.meta?.time || last?.[0] || null, fetchedAt: v.fetchedAt || 0 };
}
export async function clearCache() {
  mem.clear();
  derived.clear();
  await idb('readwrite', (s) => s.clear());
  await idb('readwrite', (s) => s.clear(), 'index');
}

/* ======================= 保存領域の掃除 =======================
   ・登録から外した銘柄のデータ：30日使わなければ削除（すぐ登録し直したときは差分だけで済むよう少し残す）
   ・5分足：3日以上更新していなければ削除（古い5分足は使わないため）
   ・旧版の形式のデータ・動作確認用のデータ：削除
   ・保存領域がいっぱいのとき：登録から外した銘柄をすべて削除し、それでも多ければ古いものから削除
   起動時と1日1回実行する。 */
let registered = () => [];
export function setRegistered(fn) { registered = fn; }
const KEEP_REMOVED_MS = 30 * 86400e3;
// 5分足は、連休・年末年始（最長で約1週間の休み）のあとも残しておく（3日で消すと、休み明けの取引開始前に表示しただけで取り直していた）
const KEEP_5M_MS = 10 * 86400e3;
const MAX_ENTRIES = 2200; // 999銘柄の日足＋5分足が収まる数
export async function maintain({ aggressive = false } = {}) {
  const keys = (await idb('readonly', (s) => s.getAllKeys())) || [];
  if (!keys.length) return { removed: 0, total: 0 };
  const stamps = new Map();
  const ikeys = await idb('readonly', (s) => s.getAllKeys(), 'index');
  const ivals = await idb('readonly', (s) => s.getAll(), 'index');
  // 目次（最後に使った日時）を読めなかったとき（保存領域が混んでいて3秒で打ち切った など）は、日時で消す判断をしない。
  // 読めないまま「日時0」として扱うと、登録していない指数（読み上げ・ティッカーで使うもの）を古いと誤って消し、10年分を取り直してしまうため
  const stampsOk = Array.isArray(ikeys) && Array.isArray(ivals) && ikeys.length === ivals.length;
  if (stampsOk) ikeys.forEach((k, i) => stamps.set(k, stampOf(ivals[i])));
  const reg = new Set(registered());
  const now = Date.now();
  const drop = [];
  const keepers = [];
  const fix = []; // 目次に日時が無いデータ（目次の書き込みが間に合わなかった など）：今の日時を書いておき、今回は消さない
  for (const k of keys) {
    const [code, kind, extra] = String(k).split('|');
    if (extra !== undefined || code === 'demo' || (kind !== 'base' && kind !== '5m')) { drop.push(k); continue; } // 旧形式・デモ
    if (!stampsOk) { if (aggressive && !reg.has(code)) drop.push(k); continue; } // 日時が分からない：いっぱいのときの、登録外の削除だけ
    if (!stamps.has(k)) { fix.push(k); keepers.push([k, now]); continue; }
    const at = stamps.get(k) || 0;
    if (kind === '5m' && now - at > KEEP_5M_MS) { drop.push(k); continue; }
    if (!reg.has(code) && (aggressive || now - at > KEEP_REMOVED_MS)) { drop.push(k); continue; }
    keepers.push([k, at]);
  }
  for (const k of fix) await idb('readwrite', (s) => s.put({ t: now, s: 0 }, k), 'index');
  const limit = aggressive ? Math.floor(MAX_ENTRIES * 0.8) : MAX_ENTRIES;
  if (stampsOk && keepers.length > limit) {
    keepers.sort((a, b) => a[1] - b[1]);
    drop.push(...keepers.slice(0, keepers.length - limit).map(([k]) => k));
  }
  for (const k of drop) {
    await idb('readwrite', (s) => s.delete(k));
    await idb('readwrite', (s) => s.delete(k), 'index');
    mem.delete(k);
  }
  return { removed: drop.length, total: keys.length - drop.length };
}
/* 内部のデータ量（通信状況の画面に表示）。目次（日時と大きさだけの小さなデータ）を読むだけで、株価データ本体は読まない。
   大きさを記録していない旧版のデータは、種類ごとの標準的な大きさで数える。ブラウザの設定などの保存分（localStorage）も足す */
export async function dataUsage() {
  let bytes = 0, stocks = 0;
  if (cfg.demo) {
    for (const [k, v] of mem) if (k.startsWith('demo|')) { bytes += approxBytes(v); if (k.endsWith('|base')) stocks++; }
  } else {
    const keys = (await idb('readonly', (s) => s.getAllKeys(), 'index')) || [];
    const vals = (await idb('readonly', (s) => s.getAll(), 'index')) || [];
    keys.forEach((k, i) => {
      const base = String(k).endsWith('|base');
      if (base) stocks++;
      bytes += vals[i]?.s || (base ? 70e3 : 20e3);
    });
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('tm.')) bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
    }
  } catch { /* ignore */ }
  return { bytes, stocks };
}
/* 保存データをすべて消す（リセット）。通信を止め、メモリの控えを捨て、保存先（IndexedDB）を丸ごと削除する。
   ほかのタブが接続していても、そのタブは接続を閉じる（onversionchange）ので削除できる。最長5秒で諦める */
let wiped = false;
export async function wipeAll() {
  wiped = true;
  for (const j of queue.splice(0)) j.reject(quietError('リセットしました', 'wiped'));
  mem.clear();
  derived.clear();
  memAt.clear();
  const d = await dbp?.catch?.(() => null);
  try { d?.close(); } catch { /* ignore */ }
  dbp = null;
  await withTimeout(new Promise((res) => {
    try {
      const r = indexedDB.deleteDatabase('trade-monitor');
      r.onsuccess = r.onerror = r.onblocked = () => res();
    } catch { res(); }
  }), 5000);
}
// 保存データをブラウザに自動で消されにくくする（対応ブラウザのみ）
navigator.storage?.persist?.().catch(() => {});

/* ======================= Yahoo 応答の整形 ======================= */
// 数値でない値（中継サーバーの不具合など）は空として扱う
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
function parseChart(json) {
  const r = json?.chart?.result?.[0];
  if (!r) {
    const e = new Error(`銘柄データなし（${json?.chart?.error?.description || json?.chart?.error?.code || '不明'}）`);
    e.noData = true;
    e.quiet = true;
    throw e;
  }
  const ts = r.timestamp || [];
  const q = r.indicators?.quote?.[0] || {};
  const m = r.meta || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = num(q.open?.[i]), h = num(q.high?.[i]), l = num(q.low?.[i]);
    let c = num(q.close?.[i]);
    if (num(ts[i]) == null) continue;
    // Yahoo は最新の足（取引中・引け直後）の終値だけ空のことがある。始値・高値・安値があり、
    // 現在値の時刻がその足の中なら、現在値を終値として使う（今日のローソク足が抜けないように）
    if (c == null && i === ts.length - 1 && o != null && num(m.regularMarketPrice) != null && (m.regularMarketTime || 0) >= ts[i]) c = m.regularMarketPrice;
    if (o == null || h == null || l == null || c == null) continue;
    bars.push([ts[i], o, Math.max(h, c), Math.min(l, c), c, num(q.volume?.[i]) || 0]);
  }
  bars.sort((a, b) => a[0] - b[0]);
  return { bars, meta: { price: num(m.regularMarketPrice), time: num(m.regularMarketTime), name: String(m.shortName || m.longName || '') } };
}

/* Yahoo のデータの誤りを直す：株式分割の直後などに、数日分だけ値の桁がずれていることがある
   （例：1306 は 2026-03-30・31 の2日だけ、分割後の約380円が約37円になっている）。
   前の足から急に2.5倍以上／0.4倍以下に飛び、3本以内に元の水準（±30%）へ戻る足を「桁ずれ」とみなし、
   ずれが10倍・1/10などのきりの良い倍率なら掛け直し、そうでなければその足を取り除く。
   本当の急騰・急落はふつう数日で元に戻らないので、巻き込まない。最新の足（まだ判断できない）は触らない。 */
function fixScaleGlitches(bars) {
  if (!bars || bars.length < 3) return { bars, changed: false };
  const out = bars.slice();
  let changed = false;
  for (let i = 1; i < out.length - 1; i++) {
    const ref = out[i - 1]?.[4];
    if (!ref || !out[i]) continue;
    const r = out[i][4] / ref;
    if (r > 0.4 && r < 2.5) continue;
    let j = i;
    while (j + 1 < out.length && j - i + 1 < 3) { const rj = out[j + 1][4] / ref; if (rj > 0.4 && rj < 2.5) break; j++; }
    if (j + 1 >= out.length) break;
    const back = out[j + 1][4] / ref;
    if (back < 0.7 || back > 1.43) continue; // 元の水準に戻らない → 本当の値動き
    const f = ref / out[i][4];
    const k = [10, 100, 1000, 0.1, 0.01, 0.001, 2, 3, 4, 5, 0.5, 0.25, 0.2].find((x) => Math.abs(f / x - 1) < 0.15);
    for (let n = i; n <= j; n++) {
      const b = out[n];
      out[n] = k ? [b[0], b[1] * k, b[2] * k, b[3] * k, b[4] * k, Math.round(b[5] / k)] : null;
    }
    changed = true;
    i = j;
  }
  // 1本の中で、始値・高値・安値だけが終値と桁違い（終値の2.5倍超／0.4倍未満）なら、その値だけ直す
  // （週足・月足で、桁ずれした日の始値・安値だけが残っている場合など。本当の値動きでこれほどのヒゲはまず出ない）
  for (let i = 0; i < out.length; i++) {
    const b = out[i];
    if (!b || !b[4]) continue;
    const c = b[4];
    const okv = (v) => v / c > 0.4 && v / c < 2.5;
    if (okv(b[1]) && okv(b[2]) && okv(b[3])) continue;
    const prev = out[i - 1]?.[4];
    const o = okv(b[1]) ? b[1] : prev && okv(prev) ? prev : c;
    const hi = okv(b[2]) ? b[2] : Math.max(o, c);
    const lo = okv(b[3]) ? b[3] : Math.min(o, c);
    out[i] = [b[0], o, Math.max(hi, o, c), Math.min(lo, o, c), c, b[5]];
    changed = true;
  }
  return { bars: changed ? out.filter(Boolean) : bars, changed };
}

// 同じ日のバーは1本にまとめる（新しい方を採用）
function dedupeDaily(bars) {
  const out = [];
  for (const b of bars) {
    const last = out[out.length - 1];
    if (last && dayKey(last[0] * 1000) === dayKey(b[0] * 1000)) out[out.length - 1] = b;
    else out.push(b);
  }
  return out;
}
function mergeTail(base, tail) {
  if (!tail.length) return base;
  const from = dayKey(tail[0][0] * 1000);
  return dedupeDaily(base.filter((b) => dayKey(b[0] * 1000) < from).concat(tail));
}

function aggregate(bars, keyFn) {
  const out = [];
  let cur = null, ck = null;
  for (const b of bars) {
    const k = keyFn(b[0]);
    if (k !== ck) { if (cur) out.push(cur); cur = [...b]; ck = k; continue; }
    cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.min(cur[3], b[3]); cur[4] = b[4]; cur[5] += b[5];
  }
  if (cur) out.push(cur);
  return out;
}
const weekKey = (t) => { const d = new Date((t + 9 * 3600) * 1000); return dayKey((t - ((d.getUTCDay() + 6) % 7) * 86400) * 1000); };
const monthKey = (t) => dayKey(t * 1000).slice(0, 7);

// 日足は直近約2年分だけ保存し、週足・月足は10年分の集計結果を保存する（保存容量を約1/3に）
// 長い移動平均を表示する設定なら、「2年」表示の左端でも線が欠けないだけの本数を残す（cfg.keepDaily。ふつうは520本のまま）
const KEEP_DAILY = 520;
function packBase(daily, prev, full) {
  const wkNew = aggregate(daily, weekKey);
  const moNew = aggregate(daily, monthKey);
  let wk = wkNew, mo = moNew;
  if (!full && prev) {
    // 継ぎ足し：手元の日足から作れる期間だけ差し替える（先頭の期間は途中からなので使わない）
    const splice = (old, fresh, keyFn) => {
      if (fresh.length < 2) return old || fresh;
      const from = keyFn(fresh[1][0]);
      return (old || []).filter((b) => keyFn(b[0]) < from).concat(fresh.slice(1));
    };
    const pw = prev.wk || aggregate(prev.bars, weekKey);
    const pm = prev.mo || aggregate(prev.bars, monthKey);
    wk = splice(pw, wkNew, weekKey);
    mo = splice(pm, moNew, monthKey);
  }
  return { bars: daily.slice(-Math.max(KEEP_DAILY, cfg.keepDaily || 0)), wk, mo };
}

const derived = new LRU(MEM_MAX * 2);
function deriveEntry(code, base, tf) {
  if (!base) return null;
  if (tf === '1d') return base;
  if (tf === '1wk' && base.wk) return { ...base, bars: base.wk };
  if (tf === '1mo' && base.mo) return { ...base, bars: base.mo };
  const slot = `${keyOf(code, 'base')}|${tf}`;
  const hit = derived.get(slot);
  if (hit && hit.at === base.fetchedAt && hit.n === base.bars.length) return hit.v;
  const bars = aggregate(base.bars, tf === '1wk' ? weekKey : monthKey);
  const v = { ...base, bars };
  derived.set(slot, { at: base.fetchedAt, n: base.bars.length, v });
  return v;
}

/* ======================= デモデータ ======================= */
function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let s = seed || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const tick = (p) => Math.round(p * 2) / 2;
function demoDaily(code) {
  const rnd = rng(hash(code));
  let p = 400 + rnd() * 6000;
  const bars = [];
  const today = dayKey(Date.now());
  for (let t = Date.UTC(2016, 0, 4); dayKey(t) <= today; t += 86400e3) {
    const dow = new Date(t).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const o = p * (1 + (rnd() - 0.5) * 0.01);
    const c = o * (1 + (rnd() - 0.495) * 0.035);
    const h = Math.max(o, c) * (1 + rnd() * 0.012);
    const l = Math.min(o, c) * (1 - rnd() * 0.012);
    bars.push([t / 1000, tick(o), tick(h), tick(l), tick(c), Math.round((0.5 + rnd() * 1.5) * 3e6)]);
    p = c;
  }
  return bars;
}
function demoIntraday(code) {
  const rnd = rng(hash(code + 'i'));
  const out = [];
  for (const d of demoDaily(code).slice(-5)) {
    let prev = d[1];
    const mins = [];
    for (let m = 540; m < 690; m += 5) mins.push(m);
    for (let m = 750; m < 930; m += 5) mins.push(m);
    mins.forEach((m, i) => {
      const target = d[1] + ((d[4] - d[1]) * (i + 1)) / mins.length;
      const c = tick(target * (1 + (rnd() - 0.5) * 0.004));
      out.push([d[0] + m * 60 - 9 * 3600, prev, tick(Math.max(prev, c) * 1.001), tick(Math.min(prev, c) * 0.999), c, Math.round(rnd() * 2e5)]);
      prev = c;
    });
  }
  return out;
}

/* ======================= 取得処理 ======================= */
const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// 日足（10年分）を最新化する。手元にあれば直近1か月分だけ取得して継ぎ足す。
function refreshBase(code, prio) {
  return once(keyOf(code, 'base'), () => schedule(prio, async () => {
    const now = Date.now();
    if (cfg.demo) {
      const v = { ...packBase(demoDaily(code), null, true), meta: { name: '' }, fetchedAt: now, fullAt: now };
      await putStored(code, 'base', v);
      return v;
    }
    const base = await getStored(code, 'base');
    const lastT = base?.bars?.length ? base.bars[base.bars.length - 1][0] * 1000 : 0;
    let full = !base || !base.bars?.length || fullDue(code, base, now) || now - lastT > 25 * 86400e3;
    // 定期の取り直しだけが理由なら、今日の取り込み枠が無いときは継ぎ足しで済ませる（取り直しは翌日以降）
    if (full && base?.bars?.length && base.fullAt && now - lastT <= 25 * 86400e3 && !initAvailable()) full = false;
    // 近似した始値の補正（約1か月ごと。補正が遅れて3か月近くたったときは3か月分）
    const fix = !full && fixDue(code, base, now) && initAvailable();
    // 継ぎ足しは通常「直近5日分」だけ（約1KB）。4日以上空いたときは1か月分
    const range = full ? '10y' : fix ? (now - base.approxSince < 28 * 86400e3 ? '1mo' : '3mo') : now - lastT < 4 * 86400e3 ? '5d' : '1mo';
    if (!full && !cfg.approxOpen && dataLive(now, mkt(code)) && !hasTodayBar(base)) noteExact(code, now);
    const why = !base?.bars?.length ? '日足10年分（初回）' : base.fullAt === 0 ? '日足10年分（分割・併合の反映）' : '日足10年分（定期の取り直し）';
    let parsed = parseChart(await fetchYahoo(`/v8/finance/chart/${enc(ySym(code))}?interval=1d&range=${range}&includeAdjustedClose=false`,
      { code, prio, initial: full || fix, urgent: !base?.bars?.length, what: full ? why : fix ? '日足の補正（近似した始値を正確な値に）' : `日足の更新（直近${range === '5d' ? '5日' : '1か月'}）` }));
    // 継ぎ足し分に含まれる確定済みの過去の終値が、保存済みと食い違えば分割・併合 → 10年分を取り直す
    if (!full && splitDetected(base.bars, parsed.bars.slice(0, -1).map((b) => [b[0], b[4]])) && takeSplitRefetch(code)) {
      full = true;
      parsed = parseChart(await fetchYahoo(`/v8/finance/chart/${enc(ySym(code))}?interval=1d&range=10y&includeAdjustedClose=false`,
        { code, prio, initial: true, what: '日足10年分（分割・併合を検知して取り直し）' }));
    }
    const daily = fixScaleGlitches(full ? dedupeDaily(parsed.bars) : mergeTail(base.bars, parsed.bars)).bars;
    const lastOld = base?.bars?.[base.bars.length - 1];
    const lastNew = daily[daily.length - 1];
    // 取引時間中に取っても当日の足が無い（まだ売買が無い）銘柄は、今日はまとめて取得で見張る（新しい足が出たら1銘柄ずつ取る）
    if (lastNew && dataLive(now, mkt(code)) && now - lastNew[0] * 1000 >= 20 * 3600e3) openTried.set(code, dayKey(now));
    // 値が前回と同じ（取引が無かった等）なら、保存済みのデータは書き換えず取得時刻だけ更新する
    // （補正のときは過去の足を直すので、最新の値が同じでも保存する）
    if (!full && !fix && lastOld && lastNew && base.bars.length && lastOld.join() === lastNew.join() && base.meta?.price === parsed.meta.price && (base.meta?.time ?? null) === (parsed.meta.time ?? null)) {
      return saveUnchanged(code, base, now);
    }
    const v = { ...packBase(daily, base, full), meta: parsed.meta, fetchedAt: now, fullAt: full ? now : base.fullAt,
      approxSince: full || fix ? null : base?.approxSince ?? null };
    await putStored(code, 'base', v);
    return v;
  }));
}

// 5分足を取った回数（日本時間0時区切り。タブをまたいで数える）
const I5_KEY = 'tm.i5.v1';
function i5Today() {
  const d = dayKey(Date.now());
  try { const v = JSON.parse(localStorage.getItem(I5_KEY)); if (v && v.d === d) return v; } catch { /* ignore */ }
  return { d, n: 0 };
}
// 今日まだ5分足を取れるか（1日の回数の上限に達していないか）
export const intradayAvailable = () => cfg.demo || i5Today().n < cfg.cap5;
function refreshIntraday(code, prio) {
  return once(keyOf(code, '5m'), () => schedule(prio, async () => {
    const now = Date.now();
    const bars = cfg.demo ? demoIntraday(code)
      : parseChart(await fetchYahoo(`/v8/finance/chart/${enc(ySym(code))}?interval=5m&range=5d`,
        { code, prio, urgent: !(await getStored(code, '5m'))?.bars?.length, what: '5分足' })).bars;
    // 5分足の1日の回数は、取れたときだけ数える（失敗した分で上限に早く届かないように）
    if (!cfg.demo) { const c = i5Today(); c.n++; try { localStorage.setItem(I5_KEY, JSON.stringify(c)); } catch { /* ignore */ } }
    const v = { bars, meta: {}, fetchedAt: now };
    await putStored(code, '5m', v);
    return v;
  }));
}

const kindOf = (tf) => (tf === '5m' ? '5m' : 'base');

// 保存済みデータ（古くても）をすぐ返す
// 保存済みのデータだけを読む（通信しない。表示用のメモリの控えも入れ替えない）。全銘柄一覧のチャート用
export async function peekBars(code, tf) {
  const k = keyOf(code, 'base');
  const base = mem.has(k) ? mem.get(k) : cfg.demo ? null : await idb('readonly', (s) => s.get(k));
  if (!base?.bars?.length) return null;
  if (tf === '1wk') return base.wk || aggregate(base.bars, weekKey);
  if (tf === '1mo') return base.mo || aggregate(base.bars, monthKey);
  return base.bars;
}

// 日足の保存データがある銘柄（チャート一覧で、描ける銘柄だけを並べるのに使う。キーの一覧だけを読むので軽い）
export async function storedCodes() {
  const out = new Set();
  const pre = cfg.demo ? 'demo|' : '';
  for (const [k, v] of mem) if (k.startsWith(pre) && k.endsWith('|base') && v?.bars?.length) out.add(k.slice(pre.length, -5));
  if (!cfg.demo) {
    const keys = (await idb('readonly', (s) => s.getAllKeys())) || [];
    for (const k of keys) if (typeof k === 'string' && k.endsWith('|base') && !k.startsWith('demo|')) out.add(k.slice(0, -5));
  }
  return out;
}

// 保存データのある「銘柄|種類」（base・5m）の一覧。キーだけを読むので軽い（裏の取り込みで、未取得の銘柄を探すのに使う）
export async function storedKeys() {
  const out = new Set();
  const pre = cfg.demo ? 'demo|' : '';
  for (const [k, v] of mem) if (k.startsWith(pre) && v?.bars?.length) out.add(k.slice(pre.length));
  if (!cfg.demo) {
    const keys = (await idb('readonly', (s) => s.getAllKeys())) || [];
    for (const k of keys) if (typeof k === 'string' && !k.startsWith('demo|')) out.add(k);
  }
  return out;
}

export async function cachedSet(code, tfs) {
  const entries = {};
  for (const tf of tfs) entries[tf] = deriveEntry(code, await getStored(code, kindOf(tf)), tf === '5m' ? '1d' : tf);
  entries.quote = quoteOfBase(await getStored(code, 'base'));
  return entries;
}

// 必要なデータを最新化する。キャッシュが有効なら通信しない。
// maxAgeMs を指定すると「その時間より新しければ取得しない」（裏での先回り取得用）
/* ======================= まとめて取得（最大20銘柄を1回の通信で更新） =======================
   Yahoo の spark 窓口で、現在値・当日の高値/安値・出来高・直近5日の終値をまとめて取る。
   当日の足は「始値」だけ取れないので、
     ・すでに当日の足を持っていれば（その日2回目以降）始値はそのまま使う
     ・持っていなければ：通常は1銘柄ずつ通常の方法で取得（正確）
                        表示対象が多いときは、最初の1分の値で近似（まとめて1回）
   過去の足が抜けている銘柄（久しぶりに表示する等）は、1銘柄ずつ通常の方法で不足分だけ取得する。 */
const BATCH_MAX = 20;
const batchWaiters = new Map(); // code -> 進行中のまとめて取得
const openCache = new LRU(400); // `${code}|${日付}` -> 近似の始値

function sparkResults(json) {
  const out = new Map();
  for (const r of json?.spark?.result || []) {
    const x = r?.response?.[0];
    if (x?.meta && x.timestamp?.length) out.set(r.symbol, x);
  }
  return out;
}

// 1銘柄分の spark の結果を、保存済みの日足に反映する。反映できなければ理由を返す
/* 株式分割・併合の検知
   Yahoo の過去の株価は、分割・併合があると分割後の基準に書き換わる。手元に保存した過去分は古い基準のままなので、
   そのまま継ぎ足すとチャートに段差ができる。新しく届いた「確定済みの過去の終値」と保存済みの終値を同じ日で比べ、
   3%以上食い違う日があれば分割・併合が起きたと判断して、その銘柄だけ10年分を取り直す（追加の通信は取り直しの1回だけ）。
   ※通常、確定済みの終値は変わらない（配当では close は調整されない）。
   ※保存済みの最後の1本は比べない。場中に取得したまま引け後に取り直していないと、終値ではなく場中の値が
     入っており、値動きの大きい日に分割と誤判定するため（分割なら、それより前の日でも同じようにずれる）。
   ※同じ銘柄の取り直しは1日1回まで（Yahoo 側のデータが一時的に食い違っても、何度も取り直さないため）。 */
const SPLIT_TOLERANCE = 0.03;
function splitDetected(storedBars, pairs) {
  // pairs: [[timestamp(秒), 終値], ...]（当日分は値が動くので含めない）
  if (!storedBars?.length || !pairs.length) return false;
  const byDay = new Map(storedBars.slice(-40, -1).map((b) => [dayKey(b[0] * 1000), b[4]]));
  for (const [t, c] of pairs) {
    const old = byDay.get(dayKey(t * 1000));
    if (old == null || c == null || !old || !c) continue;
    if (Math.abs(old / c - 1) > SPLIT_TOLERANCE) return true;
  }
  return false;
}
const SPLIT_KEY = 'tm.splitrefetch.v1';
// 今日まだ取り直していなければ true を返し、取り直した印を付ける
function takeSplitRefetch(code) {
  const today = dayKey(Date.now());
  let g = { d: '', codes: [] };
  try { g = JSON.parse(localStorage.getItem(SPLIT_KEY)) || g; } catch { /* ignore */ }
  if (g.d !== today) g = { d: today, codes: [] };
  if (g.codes.includes(code)) return false;
  g.codes.push(code);
  try { localStorage.setItem(SPLIT_KEY, JSON.stringify(g)); } catch { /* ignore */ }
  return true;
}
/* 10年分の定期的な取り直し：分割・併合は自動で検知できるので、念のため約半年に1回だけ。
   銘柄ごとに日をずらし（150〜209日）、多くの銘柄を同じ日に登録しても取り直しが1日に集中しないようにする。
   分割・併合を検知した銘柄（fullAt = 0）はすぐに取り直す。 */
function fullDue(code, b, now = Date.now()) {
  if (!b?.fullAt) return true;
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return now - b.fullAt > (cfg.fullDays + (h % 60)) * 86400e3;
}
const needsFull = (b, code) => !b?.bars?.length || fullDue(code, b);
/* 近似した始値の補正：表示対象が多いと当日の始値は近似になる（approxSince に最初に近似した時刻を記録）。
   近似してから約1か月たったら、直近1か月分の日足（1回約2.4KB）を取り、正確な始値に置き換える。
   10年分の取り込みと同じ別枠で数え、枠が無い日は翌日以降に回す。 */
function fixDue(code, b, now = Date.now()) {
  if (!b?.approxSince) return false;
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return now - b.approxSince > (cfg.fixDays + (h % 5)) * 86400e3;
}

function mergeSpark(base, x, approxOpen, code, prevOpen = false) {
  const ts = x.timestamp;
  const lastT = ts[ts.length - 1];
  const today = dayKey(lastT * 1000);
  const bars = base.bars;
  const last = bars[bars.length - 1];
  const lastDay = dayKey(last[0] * 1000);
  // 当日より前の足が手元にそろっているか（そろっていなければ通常の方法で不足分を取る）
  if (lastDay > today) return { need: 'gap' };
  if (ts.length >= 2 && lastDay < dayKey(ts[ts.length - 2] * 1000)) return { need: 'gap' };
  const m = x.meta;
  const closes = x.indicators?.quote?.[0]?.close || [];
  // 当日より前の終値（確定済み）を保存済みの値と比べて、分割・併合を検知
  if (splitDetected(bars, ts.slice(0, -1).map((t, i) => [t, closes[i]])) && takeSplitRefetch(code)) return { need: 'split' };
  const price = num(m.regularMarketPrice) ?? num(closes[closes.length - 1]);
  if (price == null) return { need: 'gap' };
  let open;
  let approx = false;
  if (lastDay === today) open = last[1];
  else if (approxOpen) { open = cfg.openMode === 'prev' ? last[4] : openCache.get(`${x.meta.symbol}|${today}`); approx = true; }
  if (open == null && prevOpen) { open = last[4]; approx = true; }
  if (open == null) return { need: 'open' };
  const high = Math.max(num(m.regularMarketDayHigh) ?? price, open, price);
  const low = Math.min(num(m.regularMarketDayLow) ?? price, open, price);
  const bar = [lastDay === today ? last[0] : lastT, open, high, low, price, num(m.regularMarketVolume) ?? (lastDay === today ? last[5] : 0)];
  let prevBars = bars;
  if (lastDay !== today && ts.length >= 2 && dayKey(ts[ts.length - 2] * 1000) === lastDay && closes[closes.length - 2] != null) {
    // 前日の足が場中の値のまま保存されていることがあるので、確定した終値で直す（前日比がずれないように）
    const c = closes[closes.length - 2];
    prevBars = bars.slice(0, -1).concat([[last[0], last[1], Math.max(last[2], c), Math.min(last[3], c), c, last[5]]]);
  }
  const daily = lastDay === today ? bars.slice(0, -1).concat([bar]) : prevBars.concat([bar]);
  return { daily, approx, meta: { ...base.meta, price, time: m.regularMarketTime ?? base.meta?.time } };
}

// 近似の始値：当日の1分足の最初の値（まとめて1回）
async function fetchApproxOpens(codes, prio) {
  if (!codes.length) return;
  const iv = ['1m', '5m', '15m'].includes(cfg.openMode) ? cfg.openMode : '1m';
  const json = await fetchYahoo(`/v7/finance/spark?symbols=${codes.map((c) => enc(ySym(c))).join(',')}&range=1d&interval=${iv}`,
    { code: `${codes.length}銘柄`, prio, what: '当日の始値（近似）' }, (j) => j && j.spark);
  for (const [sym, x] of sparkResults(json)) {
    const first = (x.indicators?.quote?.[0]?.close || []).find((v) => v != null);
    if (first == null) continue;
    const code = sym.endsWith('.T') ? sym.slice(0, -2) : sym;
    openCache.set(`${sym}|${dayKey(x.timestamp[0] * 1000)}`, first);
    openCache.set(`${ySym(code)}|${dayKey(x.timestamp[0] * 1000)}`, first);
  }
}

// codes をまとめて更新する。まとめて更新できなかった銘柄は Set で返す（呼び出し側が個別に取得）
// loose：当日の始値が無くても、前日の終値で代用して更新してよい銘柄（上部ティッカー用。現在値・前日比が分かればよいので、
//        始値のためだけに1銘柄ずつの通信をしない。代用した始値は約1か月後の補正で正確な値に直す）
const sending = new Map(); // まとめて取得で、いま通信中の銘柄 -> その通信が終わる Promise
async function runBatch(all, prio, loose = null, approx = false, extra = null) {
  const built = Date.now();
  let now = built, codes = all;
  const waits = new Set();
  let done;
  const mine = new Promise((r) => { done = r; });
  const json = await schedule(prio, async () => {
    // 順番を待つ間に、ほかの通信（ティッカーのまとめて更新・次の銘柄の先読みなど）で取れた・取っている銘柄は外す
    // （ほぼ同時に組まれた2つのまとめて取得で、同じ銘柄を続けて取らない）
    codes = [];
    for (const c of all) {
      if (sending.has(c)) { waits.add(sending.get(c)); continue; }
      if ((await getStored(c, 'base'))?.fetchedAt > built) continue;
      codes.push(c);
    }
    // 相乗りの銘柄（株価アラート）だけが残ったときは通信しない（アラートのためだけの通信はしない）
    if (!codes.length || (extra && codes.every((c) => extra.has(c)))) return null;
    for (const c of codes) sending.set(c, mine);
    now = Date.now();
    return fetchYahoo(`/v7/finance/spark?symbols=${codes.map((c) => enc(ySym(c))).join(',')}&range=5d&interval=1d`,
      { code: codes.length === 1 ? codes[0] : `${codes.length}銘柄`, prio, what: 'まとめて更新' }, (j) => j && j.spark);
  }).catch((e) => { for (const c of codes) if (sending.get(c) === mine) sending.delete(c); done(); throw e; });
  try {
    if (!json) return new Set();
    return await mergeBatch(codes, json, prio, loose, now, approx || cfg.approxOpen || exactUsedUp(now), extra);
  } finally {
    for (const c of codes) if (sending.get(c) === mine) sending.delete(c);
    done();
    await Promise.all(waits);
  }
}
async function mergeBatch(codes, json, prio, loose, now, approxOpen, extra = null) {
  const bases = new Map();
  for (const c of codes) bases.set(c, await getStored(c, 'base'));
  const results = sparkResults(json);
  const leftover = new Set();
  const needOpen = [];
  const pending = [];
  for (const c of codes) {
    const x = results.get(ySym(c));
    const base = bases.get(c);
    if (!x || !base?.bars?.length) { leftover.add(c); continue; }
    const ap = approxOpen || !!extra?.has(c); // 相乗りのアラートの銘柄は、正確に取る設定でも始値を近似する（上の addAlertDue）
    const m = mergeSpark(base, x, ap, c, !!loose?.has(c));
    if (m.need === 'open' && ap) { needOpen.push(c); pending.push([c, x, base]); continue; }
    if (m.need === 'split') {
      // 取り直すまでの間も表示は続けられるよう、データは残したまま「要取り直し」の印を付ける
      record({ t: Date.now(), code: c, what: '株式分割・併合を検知（次の表示で10年分を取り直し）', route: '—', ok: true, ms: 0, note: '' });
      await putStored(c, 'base', { ...base, fullAt: 0, fetchedAt: 0 });
      leftover.add(c);
      continue;
    }
    if (m.need) { leftover.add(c); continue; }
    await saveMerged(c, base, m, now);
  }
  if (needOpen.length) {
    // 始値（1日1回だけ必要）は、この先表示する銘柄の分もまとめて最大20銘柄で1回にする（通信回数を減らす）
    const today = dayKey(now);
    // 株価アラートの銘柄の始値も、空きがあれば一緒に（正確に取る設定のときは、アラートの銘柄の分だけ）
    for (const c of [...(approxOpen ? cfg.upcoming() : []), ...cfg.alertCodes()]) {
      if (needOpen.length >= BATCH_MAX) break;
      if (needOpen.includes(c) || openCache.get(`${ySym(c)}|${today}`) != null) continue;
      const b = await getStored(c, 'base');
      if (b?.bars?.length && !hasTodayBar(b) && dataLive(now, mkt(c))) needOpen.push(c);
    }
    try { await schedule(prio, () => fetchApproxOpens(needOpen, prio)); } catch { /* 取れなければ個別取得へ */ }
    for (const [c, x, base] of pending) {
      const m = mergeSpark(base, x, true, c);
      if (m.need) leftover.add(c); else await saveMerged(c, base, m, now);
    }
  }
  return leftover;
}

/* 値が前回と同じ（取引が無い・引けの後など）：中身はそのままで、取得した時刻だけを保存先にも書く。
   以前はメモリの控え（60件）だけを直していたため、控えから追い出されたり読み込み直したりすると「引けの後に未取得」に戻り、
   夜間・休日に同じ銘柄を何度も取り直して1日の上限に達していた */
async function saveUnchanged(code, base, now) {
  const k = keyOf(code, 'base');
  const { unchanged, ...v } = { ...base, fetchedAt: now };
  mem.set(k, { ...v, unchanged: true });
  memAt.set(k, Date.now());
  if (!cfg.demo && await idb('readwrite', (s) => s.put(v, k)) != null) idb('readwrite', (s) => s.put({ t: now, s: approxBytes(v) }, k), 'index');
  return mem.get(k);
}

async function saveMerged(code, base, m, now) {
  const last = base.bars[base.bars.length - 1];
  const nl = m.daily[m.daily.length - 1];
  // 値も時刻も同じときだけ「変わらず」（値が同じでも時刻が新しければ保存する。前日比が「−」のまま残らないように）
  if (last.join() === nl.join() && base.meta?.price === m.meta.price && (base.meta?.time ?? null) === (m.meta.time ?? null)) { await saveUnchanged(code, base, now); return; }
  await putStored(code, 'base', { ...packBase(m.daily, base, false), meta: m.meta, fetchedAt: now, fullAt: base.fullAt,
    approxSince: base.approxSince || (m.approx ? now : null) });
}

/* 1日の上限に達した日の「最低限の更新」：codes を20銘柄ずつまとめて更新する（別枠の回数を使う）。
   since 以降にすでに更新した銘柄は飛ばす（途中で止まっても、続きから再開できる）。
   通信を控えている・通信が切れている・通信役でないときは何もしない（次の機会に再挑戦）。
   全部終わったら true を返す。 */
export async function emergencyRefresh(codes, since) {
  if (cfg.demo || !isLeader() || isOffline() || cooling()) return false;
  const todo = [];
  const nd = noDataSet();
  for (const c of codes) {
    if (nd.has(c) || gaveUpToday(c)) continue;
    // 全銘柄を見るので、表示用のメモリの控え（60件）を入れ替えない読み方をする
    const k = keyOf(c, 'base');
    const b = mem.has(k) ? mem.get(k) : await idb('readonly', (s) => s.get(k));
    if (b?.bars?.length && !(b.fetchedAt >= since)) todo.push(c);
  }
  for (let i = 0; i < todo.length; i += BATCH_MAX) {
    const chunk = todo.slice(i, i + BATCH_MAX);
    const now = Date.now();
    const bases = new Map();
    for (const c of chunk) bases.set(c, await getStored(c, 'base'));
    let json;
    try {
      json = await schedule(PRIO.prefetch, () => fetchYahoo(
        `/v7/finance/spark?symbols=${chunk.map((c) => enc(ySym(c))).join(',')}&range=5d&interval=1d`,
        { code: `${chunk.length}銘柄`, prio: PRIO.prefetch, emergency: true, what: '上限後の最低限の更新' }, (j) => j && j.spark), true);
    } catch { return false; }
    const results = sparkResults(json);
    for (const c of chunk) {
      const x = results.get(ySym(c));
      const base = bases.get(c);
      if (!x || !base?.bars?.length) continue;
      const m = mergeSpark(base, x, true, c, true);
      if (m.need) continue; // 分割・抜けなどは、上限が戻ってから通常の方法で
      await saveMerged(c, base, m, now);
    }
  }
  return true;
}

// code の更新を、この先表示される銘柄と一緒にまとめて行う（最大20銘柄）
// 当日の足をすでに持っているか（最後の足が20時間以内に始まったもの＝直近の取引日の足）
const hasTodayBar = (b) => Date.now() - b.bars[b.bars.length - 1][0] * 1000 < 20 * 3600e3;
/* 正確モードで、当日の始値のために1銘柄ずつ取る必要があるか：その市場のデータが動いている間で、当日の足がまだ無く、
   今日まだ1銘柄ずつ確かめていない銘柄だけ。時間外（夜間・休日）や、確かめた後（まだ売買が無い銘柄）は、まとめて取得で更新する
   （まとめて取得で新しい日の足が見つかれば、そのとき1銘柄ずつ取る） */
const openTried = new Map(); // code -> 当日の足が無いことを確かめた日
/* 1銘柄ずつ取るのは1日に EXACT_PER_DAY 銘柄まで。取引時間の途中で開くと、表示するたびに1銘柄ずつ取って銘柄の数だけ
   通信が増えるため。超えた分はまとめて取得で更新し、始値は最初の1分の値で近似する（約1か月後に正確な値に直す） */
const EXACT_PER_DAY = 10;
let exactDay = { d: '', codes: new Set() };
function noteExact(code, now) {
  const d = dayKey(now);
  if (exactDay.d !== d) exactDay = { d, codes: new Set() };
  exactDay.codes.add(code);
}
const exactUsedUp = (now = Date.now()) => exactDay.d === dayKey(now) && exactDay.codes.size >= EXACT_PER_DAY;
const singleOpen = (c, b, now = Date.now()) => !cfg.approxOpen && !exactUsedUp(now) && dataLive(now, mkt(c)) && !hasTodayBar(b) && openTried.get(c) !== dayKey(now);

// 上部ティッカーの銘柄のうち、更新の時期が来ているもの（時期の半分を過ぎたものも、次の通信をまとめるために一緒に）を
// list に足す（最大20銘柄まで）。足した銘柄は tk にも入れる。due：時期が来ている銘柄があったか
async function addTickerDue(list, tk, now = Date.now()) {
  let due = false;
  for (const c of cfg.tickerCodes()) {
    if (list.length >= BATCH_MAX) break;
    if (list.includes(c) || batchWaiters.has(c) || inflight.has(keyOf(c, 'base')) || noDataToday(c) || gaveUpToday(c)) continue;
    const b = await getStored(c, 'base');
    if (!b?.bars?.length || needsFull(b, c)) continue; // まだデータの無い銘柄は、裏の取り込みで10年分を取る
    const ttl = ttlOf(c, b, now);
    if (isFresh(b.fetchedAt, ttl / 2, now, mkt(c))) continue;
    if (!isFresh(b.fetchedAt, ttl, now, mkt(c))) due = true;
    list.push(c);
    tk.add(c);
  }
  return due;
}
/* 株価アラートを ON にしている銘柄のうち、取引中で更新の時期（有効時間・最短5分）が来ているものを、
   まとめて取得の空きに入れる（1回に8銘柄まで）。銘柄が多いと自動切替で表示されるまで何時間もかかり、
   アラートの確認が遅れるため。アラートのためだけの通信はしない（通信回数は増えない。1銘柄あたり約1.2KB増える） */
const ALERT_SLOTS = 8, ALERT_SCAN = 40; // 1回に見る銘柄は40まで（アラートが多くても通信の準備が遅くならないように。見る位置は毎回ずらす）
let alertPos = 0;
async function addAlertDue(list, now = Date.now()) {
  const codes = cfg.alertCodes();
  const added = new Set();
  let n = 0, i = 0;
  for (; i < Math.min(codes.length, ALERT_SCAN); i++) {
    if (list.length >= BATCH_MAX || n >= ALERT_SLOTS) break;
    const c = codes[(alertPos + i) % codes.length];
    if (list.includes(c) || batchWaiters.has(c) || inflight.has(keyOf(c, 'base')) || !dataLive(now, mkt(c)) || noDataToday(c) || gaveUpToday(c)) continue;
    // 表示用のメモリの控え（60件）を入れ替えない読み方をする
    const k = keyOf(c, 'base');
    const b = mem.has(k) ? mem.get(k) : await idb('readonly', (st) => st.get(k));
    // 当日の始値を1銘柄ずつ正確に取る設定（通信する銘柄が50以下）でも、アラートの銘柄は1銘柄ずつ取らず、ここで一緒に更新する
    // （以前はここで外していたため、表示対象OFFでアラートだけの銘柄が、取引時間中ずっと更新されなかった）。
    // 始値は最初の1分の値で近似し（mergeBatch。アラートの銘柄だけで最大20銘柄を1回）、約1か月後に正確な値に直す
    if (!b?.bars?.length || needsFull(b, c)) continue;
    // 近似の始値を取る決まり（最初の1分・5分・15分の値）で、今日の始値がまだ無い銘柄は入れない（始値のための通信を増やさない）。
    // 始値は、ほかの銘柄の始値を取るときに一緒に取る（mergeBatch）
    if (cfg.approxOpen && cfg.openMode !== 'prev' && !hasTodayBar(b) && openCache.get(`${ySym(c)}|${dayKey(now)}`) == null) continue;
    if (isFresh(b.fetchedAt, Math.max(5 * 60e3, ttlOf(c, b, now)), now, mkt(c))) continue;
    list.push(c);
    added.add(c);
    n++;
  }
  if (codes.length) alertPos = (alertPos + i) % codes.length; // 次は、見ていない銘柄から
  return added;
}
/* 上部ティッカーの更新：表示する銘柄の通信が無い時間帯（夜間・一時停止中など）だけ、ティッカーの銘柄をまとめて1回で更新する。
   ふだんは個別銘柄の「まとめて取得」に相乗りするので、ここでは通信しないことが多い。
   更新の間隔は個別銘柄と同じ（銘柄数から決めた間隔。取引時間外の銘柄は取らない）。
   この先表示する銘柄で更新の時期が来ているものがあれば、同じ通信に入れる。 */
let tickerBusy = false;
// 失敗したら、次に試すまで少しずつ長く待つ（1分→3分→10分→30分→60分）。成功したら元に戻す
const TK_RETRY_MIN = [1, 3, 10, 30, 60];
let tkFail = { n: 0, until: 0 };
export async function refreshTicker() {
  if (tickerBusy || wiped || !isLeader() || isOffline() || cooling() || budgetStatus().over || Date.now() < tkFail.until) return;
  tickerBusy = true;
  try {
    const now = Date.now();
    const list = [], tk = new Set();
    if (!(await addTickerDue(list, tk, now))) return; // 時期が来た銘柄が無ければ通信しない
    if (cfg.demo) { for (const c of list) await refreshBase(c, PRIO.prefetch).catch(() => {}); return; }
    for (const c of cfg.upcoming().slice(0, cfg.liveAhead)) {
      if (list.length >= BATCH_MAX) break;
      if (list.includes(c) || batchWaiters.has(c)) continue;
      const b = await getStored(c, 'base');
      if (!b?.bars?.length || needsFull(b, c) || isFresh(b.fetchedAt, ttlOf(c, b, now), now, mkt(c))) continue;
      if (singleOpen(c, b, now)) continue;
      list.push(c);
    }
    const extra = await addAlertDue(list, now);
    const p = runBatch(list, PRIO.prefetch, tk, false, extra);
    for (const c of list) { const w = p.then((left) => left.has(c)); w.catch(() => {}); batchWaiters.set(c, w); }
    let left;
    try { left = await p; } finally { for (const c of list) batchWaiters.delete(c); }
    tkFail = { n: 0, until: 0 };
    // まとめて更新できなかったティッカーの銘柄（足りない日がある・分割など）は、1銘柄ずつ不足分を取る
    for (const c of left) if (tk.has(c)) await refreshBase(c, PRIO.prefetch).catch(() => {});
  } catch (e) {
    // 通信の失敗（中継がつながらない など）のときだけ間を空ける。上限・通信切れ・別のタブが通信役 などは次の機会に
    if (!e?.quiet && !e?.budget) { const n = Math.min(tkFail.n + 1, TK_RETRY_MIN.length); tkFail = { n, until: Date.now() + TK_RETRY_MIN[n - 1] * 60e3 }; }
  } finally {
    tickerBusy = false;
  }
}

/* 決まった数銘柄（読み上げの日経平均・TOPIX(ETF) など）を、まとめて1回の通信で最新にする。
   maxAgeMs より新しい（取引時間外はふだんの有効時間内の）銘柄は取らない。10年分が要る銘柄・まとめて取得で直せない銘柄だけ個別に取る */
export async function refreshNow(codes, maxAgeMs = 30e3) {
  if (wiped || isOffline() || cooling() || budgetStatus().over) return;
  const now = Date.now();
  const list = [], single = [], waits = [];
  for (const c of codes) {
    if (noDataToday(c) || gaveUpToday(c)) continue;
    if (batchWaiters.has(c)) { waits.push(batchWaiters.get(c).catch(() => {})); continue; }
    const b = await getStored(c, 'base');
    if (!b?.bars?.length || needsFull(b, c) || singleOpen(c, b, now)) { single.push(c); continue; }
    const fresh = dataLive(now, mkt(c)) ? now - b.fetchedAt < maxAgeMs : isFresh(b.fetchedAt, ttlFor(mkt(c), now), now, mkt(c));
    if (!fresh) list.push(c);
  }
  await Promise.all(waits);
  for (const c of single) await loadSet(c, ['1d'], { prio: PRIO.show, maxAgeMs }).catch(() => {});
  if (!list.length) return;
  if (cfg.demo) { for (const c of list) await refreshBase(c, PRIO.show).catch(() => {}); return; }
  let left;
  const p = runBatch(list, PRIO.show);
  for (const c of list) { const w = p.then((l) => l.has(c)); w.catch(() => {}); batchWaiters.set(c, w); }
  try { left = await p; } catch { left = new Set(list); } finally { for (const c of list) batchWaiters.delete(c); }
  for (const c of left) await refreshBase(c, PRIO.show).catch(() => {});
}

/* 決まった銘柄をまとめて最新にする（市場が開いたとき・全銘柄一覧を開いたとき）。20銘柄ずつ1回の通信で、最大 max 銘柄。
   有効時間内の銘柄・10年分が要る銘柄・今日データなし／失敗続きの銘柄は取らない（ほかで取っている途中の銘柄も）。
   当日の始値はまとめて取れないので、最初の1分の値で近似する（20銘柄で1回。約1か月後の補正で正確な値に直す）。
   まとめて直せなかった銘柄は、表示するときにいつもの方法で取る。通信した回数を返す */
export async function refreshBatch(codes, { prio = PRIO.prefetch, max = 100, bg = false } = {}) {
  // bg：急がない更新（全銘柄一覧を開いたとき）。裏での取得の枠（290回）を使い切ったら取らない（表示用の70回を残す）
  const capped = () => budgetStatus().over || (bg && budgetStatus().used >= WARM_CAP);
  if (wiped || cfg.demo || !isLeader() || isOffline() || cooling() || capped()) return 0;
  const now = Date.now();
  const todo = [];
  for (const c of codes) {
    if (todo.length >= max) break;
    if (todo.includes(c) || batchWaiters.has(c) || sending.has(c) || inflight.has(keyOf(c, 'base')) || noDataToday(c) || gaveUpToday(c)) continue;
    const k = keyOf(c, 'base');
    // たくさんの銘柄を見るので、表示用のメモリの控え（60件）を入れ替えない読み方をする
    const b = mem.has(k) ? mem.get(k) : await idb('readonly', (s) => s.get(k));
    if (!b?.bars?.length || needsFull(b, c) || isFresh(b.fetchedAt, ttlOf(c, b, now), now, mkt(c))) continue;
    todo.push(c);
  }
  let n = 0;
  for (let i = 0; i < todo.length; i += BATCH_MAX) {
    if (i && capped()) break;
    const chunk = todo.slice(i, i + BATCH_MAX);
    const p = runBatch(chunk, prio, null, true);
    for (const c of chunk) { const w = p.then((left) => left.has(c)); w.catch(() => {}); batchWaiters.set(c, w); }
    try { await p; n++; } catch { break; } finally { for (const c of chunk) batchWaiters.delete(c); }
  }
  return n;
}

async function refreshViaBatch(code, prio) {
  if (batchWaiters.has(code)) return batchWaiters.get(code);
  const now = Date.now();
  const own = await getStored(code, 'base');
  // 正確モードで当日の足が無い（その日初めての更新）なら、まとめて取得では始値が取れないので個別に取得
  if (needsFull(own, code)) return true;
  if (singleOpen(code, own, now)) return true;
  const list = [code];
  let pos = 0;
  for (const c of cfg.upcoming()) {
    if (list.length >= BATCH_MAX) break;
    pos++;
    // 取引時間中は、2分以内に表示する銘柄だけ（それより先の銘柄は、表示するころには古くなって取り直すことになるため）。
    // 時間外は値が変わらないので、20銘柄まとめて取っておく
    if (pos > cfg.liveAhead && dataLive(now, mkt(c))) continue;
    if (list.includes(c) || batchWaiters.has(c)) continue;
    const b = await getStored(c, 'base');
    // 有効時間の半分を過ぎた銘柄も一緒に（表示するころには古くなっていることが多い。更新の時期がそろい、1〜2銘柄だけの通信が続かない）
    if (!b?.bars?.length || isFresh(b.fetchedAt, ttlOf(c, b, now) / 2, now, mkt(c))) continue;
    if (needsFull(b, c)) continue; // 10年分の取り直しが必要な銘柄は、表示するときに個別に取得する
    if (singleOpen(c, b, now)) continue; // その銘柄を表示するときに個別に取得する
    list.push(c);
  }
  // 上部ティッカーの銘柄も、更新の時期が来ていれば同じ通信に入れる（ティッカーのためだけの通信を減らす）
  const tk = new Set();
  await addTickerDue(list, tk, now);
  const extra = await addAlertDue(list, now);
  const p = runBatch(list, prio, tk, false, extra);
  // 一緒に更新を待っている銘柄用。まとめて取得が失敗しても「誰も受け取らない失敗」にならないよう、受け取り口を付けておく
  for (const c of list) { const w = p.then((left) => left.has(c)); w.catch(() => {}); batchWaiters.set(c, w); }
  try { await p; } finally { for (const c of list) batchWaiters.delete(c); }
  return (await p).has(code);
}

/* Yahoo に「データなし」と言われた銘柄（上場廃止・コード違いなど）は、その日は再挑戦しない（ページを読み込み直しても）。
   翌日に1回だけ試し直す。登録し直したときは記録を消す。 */
const NODATA_KEY = 'tm.nodata.v1';
function noDataMap() { try { return JSON.parse(localStorage.getItem(NODATA_KEY)) || {}; } catch { return {}; } }
export function noDataToday(code) { return noDataMap()[code] === dayKey(Date.now()); }
// 今日「データなし」の銘柄をまとめて（一覧を描くときに1回だけ読む）
export function noDataSet() { const today = dayKey(Date.now()); return new Set(Object.entries(noDataMap()).filter(([, d]) => d === today).map(([c]) => c)); }
function setNoData(code, on) {
  const m = noDataMap();
  const today = dayKey(Date.now());
  for (const k of Object.keys(m)) if (m[k] !== today) delete m[k];
  if (on) m[code] = today; else delete m[code];
  try { localStorage.setItem(NODATA_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
export const clearNoData = (code) => { if (noDataMap()[code]) setNoData(code, false); };

// 失敗が続く銘柄（上場廃止・コード違いなど）は、間隔を空けてから再挑戦する
const FAIL_KEY = 'tm.fail.v1';
const FAIL_GIVEUP = 5; // その日に続けてこの回数失敗したら、その日は取りに行かない
const failures = new Map(); // code -> { n, at, until, d, msg, error }
// 読み込み直し（12時間ごと・版の更新）でも、待ち時間と回数を引き継ぐ。前日以前の記録は捨てる
(function loadFailures() {
  try {
    const today = dayKey(Date.now());
    for (const [code, f] of Object.entries(JSON.parse(localStorage.getItem(FAIL_KEY)) || {})) {
      if (f.d === today) failures.set(code, { ...f, error: new Error(f.msg || '取得失敗') });
    }
  } catch { /* ignore */ }
})();
let failSaveTimer = null;
function saveFailures() {
  clearTimeout(failSaveTimer);
  failSaveTimer = setTimeout(() => {
    const today = dayKey(Date.now());
    const o = {};
    for (const [code, f] of failures) if (f.d === today) o[code] = { n: f.n, at: f.at, until: f.until, d: f.d, msg: String(f.error?.message || '').slice(0, 200) };
    try { localStorage.setItem(FAIL_KEY, JSON.stringify(o)); } catch { /* ignore */ }
  }, 1000);
}
export function failureOf(code) { return failures.get(code) || null; }
// 今日はもう取りに行かない銘柄（その日に続けて5回失敗）
export function gaveUpToday(code) { const f = failures.get(code); return !!f && f.d === dayKey(Date.now()) && f.n >= FAIL_GIVEUP; }
export function gaveUpSet() { const today = dayKey(Date.now()); return new Set([...failures].filter(([, f]) => f.d === today && f.n >= FAIL_GIVEUP).map(([c]) => c)); }
export function clearFailure(code) { if (failures.delete(code)) saveFailures(); }

const glitchChecked = new Set();
async function repairStored(code) {
  if (glitchChecked.has(code) || cfg.demo) return;
  glitchChecked.add(code);
  const cur = await getStored(code, 'base');
  if (!cur?.bars?.length) return;
  const fx = fixScaleGlitches(cur.bars);
  const wkBad = fixScaleGlitches(cur.wk).changed, moBad = fixScaleGlitches(cur.mo).changed;
  if (!fx.changed && !wkBad && !moBad) return;
  // 日足を直し、週足・月足は日足のある期間（約2年）を作り直す。それより古い週足・月足に残っていれば、10年分を取り直す
  let v = { ...cur, ...packBase(fx.bars, cur, false) };
  if (fixScaleGlitches(v.wk).changed || fixScaleGlitches(v.mo).changed) v = { ...v, fullAt: 0 };
  record({ t: Date.now(), code, what: 'データの桁ずれ（Yahoo の誤り）を直しました', route: '—', ok: true, ms: 0, note: '' });
  derived.clear();
  await putStored(code, 'base', v);
}

export async function loadSet(code, tfs, { force = false, onEntry = null, prio = PRIO.show, maxAgeMs = null } = {}) {
  await repairStored(code);
  const entries = await cachedSet(code, tfs);
  let fetched = false, error = null, changed = false;
  const kinds = [...new Set(tfs.map(kindOf))];
  const market = mkt(code);
  if (!force && noDataToday(code)) return { entries, fetched, error: quietError('Yahoo にこの銘柄のデータがありません', 'noData'), skipped: true };
  if (!force && gaveUpToday(code)) return { entries, fetched, error: quietError('失敗が続いたため、今日はこの銘柄を取りに行きません', 'gaveUp'), skipped: true };
  const f = failures.get(code);
  // 表示中の銘柄は最短1分、裏の取得は 2,4,8…最大30分 空ける
  if (f && !force && Date.now() < (prio === PRIO.show ? Math.min(f.until, f.at + 60e3) : f.until)) {
    return { entries, fetched, error: f.error, skipped: true };
  }
  for (const kind of kinds) {
    const cur = await getStored(code, kind);
    const fresh = maxAgeMs != null && dataLive(Date.now(), market)
      ? cur && Date.now() - cur.fetchedAt < maxAgeMs
      : cur && isFresh(cur.fetchedAt, kind === '5m' ? Math.max(cfg.ttl5Ms, 5 * 60e3) * paceFactor() : ttlOf(code, cur), Date.now(), market);
    if (!force && fresh) continue;
    // 5分足は1日の上限を超えたら取りに行かない（保存済みの5分足があればそれで表示）
    if (kind === '5m' && !force && !cfg.demo && i5Today().n >= cfg.cap5) continue;
    try {
      let v;
      if (kind === 'base' && cur?.bars?.length && !force && !cfg.demo && !fullDue(code, cur) && !(fixDue(code, cur) && initAvailable())) {
        // まとめて取得で更新。できなかった場合（当日の始値が無い・過去の足が抜けている）だけ個別に取得
        let left = true;
        try { left = await refreshViaBatch(code, prio); } catch (e) { if (e.budget || e.quiet) throw e; }
        // まとめて更新できた銘柄は、メモリの控えから受け取る（ほかの処理で控えから追い出されていたら保存先から読む）
        if (!left) v = mem.get(keyOf(code, 'base')) ?? await getStored(code, 'base');
        if (left || !v) v = await refreshBase(code, prio);
      } else {
        v = kind === 'base' ? await refreshBase(code, prio) : await refreshIntraday(code, prio);
      }
      for (const tf of tfs) if (kindOf(tf) === kind) entries[tf] = deriveEntry(code, v, tf === '5m' ? '1d' : tf);
      if (kind === 'base') entries.quote = quoteOfBase(v);
      if (!v.unchanged) changed = true;
      fetched = true;
      if (onEntry) onEntry({ ...entries });
    } catch (e) {
      error = e;
    }
  }
  if (error?.noData) setNoData(code, true);
  if (error && !error.budget && !error.quiet) {
    const n = (failures.get(code)?.n || 0) + 1;
    const today = dayKey(Date.now());
    const prev = failures.get(code);
    const m = prev && prev.d === today ? n : 1; // 日をまたいだら数え直す
    failures.set(code, { n: m, at: Date.now(), until: Date.now() + Math.min(30, 2 ** m) * 60e3, d: today, error });
    saveFailures();
    if (m === FAIL_GIVEUP) record({ t: Date.now(), code, what: `失敗が${FAIL_GIVEUP}回続いたため、今日はこの銘柄を取りに行きません`, route: '—', ok: true, ms: 0, note: '' });
  } else if (fetched) {
    if (failures.delete(code)) saveFailures();
    clearNoData(code);
  }
  return { entries, fetched, changed, error };
}

// 現在値・前日比：取得済みの日足から計算する（追加の通信はしない）
//  現在値 = Yahoo の最新値（無ければ最後の日足の終値）
//  前日終値 = 最新値と同じ日の足があればその1本前、無ければ最後の足の終値
function quoteOfBase(base) {
  const b = base?.bars;
  if (!b?.length) return null;
  const last = b[b.length - 1];
  const price = base.meta?.price ?? last[4];
  // 最新値の時刻が最後の日足の開始から24時間以内なら「同じ日の足」（米国株は日本と日付がずれるため時刻差で判定）
  const t = base.meta?.time || last[0];
  const sameSession = t >= last[0] && t - last[0] < 86400;
  const prev = sameSession ? b[b.length - 2]?.[4] : last[4];
  // time：最終約定の時刻（取引開始後に今日のデータが届いたかの判定に使う） ／ fetchedAt：取得した時刻（特別気配の判定に使う）
  const extra = { time: t, fetchedAt: base.fetchedAt || 0 };
  if (price == null || prev == null) return { price, chg: null, pct: null, ...extra };
  return { price, chg: price - prev, pct: prev ? ((price - prev) / prev) * 100 : null, ...extra };
}

const searchCache = new LRU(50); // 検索語 -> { at, json }
export async function searchRemote(q) {
  if (cfg.demo) return [];
  const key = q.trim().toLowerCase();
  const hit = searchCache.get(key);
  if (!(hit && Date.now() - hit.at < 10 * 60e3) && !isLeader()) throw followerError();
  const json = hit && Date.now() - hit.at < 10 * 60e3 ? hit.json : await schedule(PRIO.show, () => fetchYahoo(
    `/v1/finance/search?q=${enc(q)}&quotesCount=15&newsCount=0&lang=ja-JP&region=JP`,
    { code: '', prio: PRIO.show, what: `銘柄検索「${q}」` }, (j) => j && Array.isArray(j.quotes)));
  if (!hit || hit.json !== json) searchCache.set(key, { at: Date.now(), json });
  return (json.quotes || [])
    .filter((x) => typeof x.symbol === 'string' && /^(EQUITY|ETF)$/.test(x.quoteType || '')
      && (x.symbol.endsWith('.T') || /^[A-Z][A-Z0-9]{0,5}(-[A-Z])?$/.test(x.symbol)))
    .map((x) => {
      const jp = x.symbol.endsWith('.T');
      return { code: jp ? x.symbol.slice(0, -2) : x.symbol, name: x.shortname || x.longname || '', market: jp ? '東証' : '米国' };
    });
}

// 動作確認用（通常の画面からは使わない）
export const _debug = { mem, keyOf };
