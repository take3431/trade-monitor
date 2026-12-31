/* 祝日・記念日・新年のお知らせ（朝8:30。新年だけは1月1日の0:00ちょうど）と、そのときだけのチャイム
   ・祝日の名前と日付は、祝日法の決まり（固定日・ハッピーマンデー・春分/秋分の計算・振替休日・国民の休日）から求める（2100年まで。通信しない）
   ・読む言葉は年ごとに変わる（祝日・記念日は3通りを順番に。新年は年ごとに別の言葉と別のメロディー）
   ・米国市場の読み上げと一緒の日は「本日11月3日、火曜日、文化の日です。〜」と日付にまとめる（「本日」「今日は」を続けて言わない）
   ・声の部品（voice/g_*.mp3・gm_*.mp3・dt*.mp3・dw*.mp3・dwc*.mp3）は、このファイルの文から tools/gen-voice.py で作る。文を変えたら作り直す */
const pad = (n) => String(n).padStart(2, '0');
const dowOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
export const LAST_YEAR = 2100;

/* ---------------- 祝日（tools/gen-holidays.py と同じ決まり。土日に当たるものも含む） ---------------- */
const nthMonday = (y, m, n) => 1 + ((8 - dowOf(y, m, 1)) % 7) + 7 * (n - 1);
const equinox = (y, a, b) => Math.floor((y < 2100 ? a : b) + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
const holidayCache = new Map();
export function jpHolidays(y) { // Map 'MM-DD' -> 祝日の種類
  if (holidayCache.has(y)) return holidayCache.get(y);
  const h = new Map();
  const set = (m, d, k) => h.set(`${pad(m)}-${pad(d)}`, k);
  set(1, 1, 'ganjitsu'); set(1, nthMonday(y, 1, 2), 'seijin'); set(2, 11, 'kenkoku'); set(2, 23, 'tenno');
  set(3, equinox(y, 20.8431, 21.8510), 'shunbun'); set(4, 29, 'showa'); set(5, 3, 'kenpo'); set(5, 4, 'midori'); set(5, 5, 'kodomo');
  set(7, nthMonday(y, 7, 3), 'umi'); set(8, 11, 'yama'); set(9, nthMonday(y, 9, 3), 'keiro'); set(9, equinox(y, 23.2488, 24.2488), 'shubun');
  set(10, nthMonday(y, 10, 2), 'sports'); set(11, 3, 'bunka'); set(11, 23, 'kinro');
  const next = (k, n) => { const [m, d] = k.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return `${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
  const dow = (k) => { const [m, d] = k.split('-').map(Number); return dowOf(y, m, d); };
  for (const k of [...h.keys()]) { const a = next(k, 1); if (h.has(next(k, 2)) && !h.has(a) && dow(a) !== 0) h.set(a, 'kokumin'); } // 祝日にはさまれた平日
  for (const k of [...h.keys()]) if (dow(k) === 0) { let n = next(k, 1); while (h.has(n)) n = next(n, 1); h.set(n, 'furikae'); } // 日曜の祝日の振替
  holidayCache.set(y, h);
  return h;
}
// 記念日（毎年同じ日。市場が開いている日にもある）
const EVENTS = { '02-14': 'valentine', '03-03': 'hina', '03-14': 'white', '07-07': 'tanabata', '10-31': 'halloween', '12-24': 'eve', '12-25': 'xmas', '12-31': 'omisoka' };

/* ---------------- 読む言葉 ---------------- */
// 祝日：「本日は〇〇です。」＋ ひとこと
const HOLIDAY_SAY = {
  seijin: ['成人の日', ['新成人の皆さん、おめでとうございます。', '大人への第一歩を、みんなでお祝いしましょう。', 'はたちの頃の夢を思い出してみませんか。']],
  kenkoku: ['建国記念の日', ['日本の誕生をお祝いしましょう。', 'この国の歩みに思いをはせましょう。', '日本の好きなところを、一つ思い浮かべてみましょう。']],
  tenno: ['天皇誕生日', ['お誕生日を心からお祝いしましょう。', '皇居の一般参賀でも知られる日です。', '穏やかな一日になりますように。']],
  shunbun: ['春分の日', ['昼と夜の長さがほぼ同じになります。', '自然をたたえ、生き物を大切にする日です。', 'ぼたもちでひと休みしませんか。']],
  showa: ['昭和の日', ['懐かしい昭和の歌を聴いてみませんか。', '激動の昭和に思いをはせましょう。', 'ゴールデンウィークを楽しみましょう。']],
  kenpo: ['憲法記念日', ['1947年の今日、日本国憲法が施行されました。', '暮らしを支える憲法に感謝しましょう。', '平和な毎日を大切にしましょう。']],
  midori: ['みどりの日', ['自然の恵みに感謝しましょう。', '深呼吸して新緑を楽しみましょう。', '緑を眺めて目を休めましょう。']],
  kodomo: ['こどもの日', ['こいのぼりのように元気に過ごしましょう。', 'かしわもちで、健やかな成長をお祝いしましょう。', '実は、お母さんに感謝する日でもあります。']],
  umi: ['海の日', ['海の恵みに感謝しましょう。', '波の音を思い浮かべてひと息つきましょう。', '暑い季節です。水分補給も、お忘れなく。']],
  yama: ['山の日', ['山の恵みに感謝しましょう。', '漢字の八は、山の形に似ていますね。', 'おいしい空気を思い切り吸い込みましょう。']],
  keiro: ['敬老の日', ['人生の先輩にありがとうを伝えましょう。', 'おじいちゃん、おばあちゃんに電話してみませんか。', 'よく笑って元気に過ごしましょう。']],
  shubun: ['秋分の日', ['ご先祖様に感謝しましょう。', 'おはぎのおいしい季節ですね。', 'これから、夜が少しずつ長くなります。']],
  sports: ['スポーツの日', ['少しだけ体を動かして、リフレッシュしましょう。', '1964年の、東京オリンピックにちなんだ祝日です。', 'まずは軽く肩を回してみましょう。']],
  bunka: ['文化の日', ['芸術の秋を楽しみましょう。', '1946年の今日、日本国憲法が公布されました。', '好きな本を一冊開いてみませんか。']],
  kinro: ['勤労感謝の日', ['働くすべての人に感謝しましょう。', 'いつものお仕事、お疲れさまです。', '実りの秋に感謝しましょう。']],
  kokumin: ['国民の休日', ['祝日にはさまれた、うれしいお休みです。', 'のんびり過ごしましょう。', 'オセロのように、休みに変わった一日です。']],
  furikae: ['振替休日', ['ゆっくり過ごしましょう。', '得した気分で楽しみましょう。', '明日に備えてひと休みしましょう。']],
};
const EVENT_SAY = {
  valentine: ['バレンタインデー', ['今日はバレンタインデー。ありがとうを伝えるすてきな日に。', '今日はバレンタインデー。甘いチョコでひと休みしましょう。', '今日はバレンタインデー。心もほんのり温まりますように。']],
  hina: ['ひな祭り', ['今日はひな祭り。健やかな成長をお祝いしましょう。', '今日はひな祭り。ひなあられはいかがですか？', '今日はひな祭り。春は、もうすぐそこです。']],
  white: ['ホワイトデー', ['今日はホワイトデー。お返しの準備はできましたか？', '今日はホワイトデー。感謝の気持ちを贈りましょう。', '今日はホワイトデー。優しい気持ちで過ごしましょう。']],
  tanabata: ['七夕', ['今日は七夕。願い事は決まりましたか？', '今日は七夕。今夜は、天の川が見えますように。', '今日は七夕。あなたの願いがかないますように。']],
  halloween: ['ハロウィン', ['ハッピーハロウィン！お菓子がないと、いたずらしちゃいますよ。', 'ハッピーハロウィン！甘いお菓子をお忘れなく。', 'ハッピーハロウィン！かぼちゃのランタンが笑っています。']],
  eve: ['クリスマスイブ', ['今日はクリスマスイブ。すてきな夜になりますように。', '今日はクリスマスイブ。サンタさんもそろそろ出発です。', '今日はクリスマスイブ。トナカイの足音が聞こえてきそうです。']],
  xmas: ['クリスマス', ['メリークリスマス！笑顔あふれる一日になりますように。', 'メリークリスマス！サンタさんのプレゼントは届きましたか？', 'メリークリスマス！温かい一日になりますように。']],
  omisoka: ['大晦日', ['今日はおおみそか。今年も一年、お疲れさまでした。', '今日はおおみそか。年越しそばを食べて、良いお年を。', '今日はおおみそか。今夜は、除夜の鐘に耳を澄ませましょう。']],
};
// 新年：「ハッピーニューイヤー！」＋「2027年、ひつじどし。〜」。干支は12年、言葉はその2通りで24年ひと回り（年の数字は毎年違う）
const ETO = [ // 西暦 % 12 = 4 がねずみ年
  ['ねずみどし', ['チュウっと注目の一年に！', '小さな一歩を大きな幸せに！']], ['うしどし', ['モーっとすてきな一年に！', '一歩一歩、大きな実りへ！']],
  ['とらどし', ['何でもトライの一年に！', '夢に向かってひとっ跳び！']], ['うさぎどし', ['ぴょんと、飛躍の一年に！', '幸せへ、大きくジャンプ！']],
  ['たつどし', ['ぐんぐん昇る一年に！', '夢よ、大空へ舞い上がれ！']], ['へびどし', ['にょろっと、幸運を引き寄せる一年に！', '新しい自分に生まれ変わる一年に！']],
  ['うまどし', ['何でもうまくいく一年に！', '夢へ、駆け抜ける一年に！']], ['ひつじどし', ['ふわふわ、幸せいっぱいの一年に！', 'ふんわり笑顔の一年に！']],
  ['さるどし', ['ウキウキの一年に！', '困りごとがさる一年に！']], ['とりどし', ['幸せをとりこむ一年に！', '大きく羽ばたく一年に！']],
  ['いぬどし', ['ワンダフルな一年に！', 'ワンランクアップの一年に！']], ['いのししどし', ['夢へまっしぐら！', '元気いっぱい、突き進む一年に！']],
];
const HNY = 'ハッピーニューイヤー！';
function newYearText(y) {
  const [name, says] = ETO[(y - 4) % 12];
  return `${y}年、${name}。${says[Math.floor((y - 4) / 12) % 2]}`;
}
const DOW = ['日', '月', '火', '水', '木', '金', '土'];

// 日付にまとめて読むときの続き：「文化の日です。芸術の秋を楽しみましょう。」。「ハッピーハロウィン！」のように日を言わないひとことは、そのまま使うので null
const joinedText = (key, v) => (HOLIDAY_SAY[key] ? `${HOLIDAY_SAY[key][0]}です。${HOLIDAY_SAY[key][1][v]}`
  : /^今日は/.test(EVENT_SAY[key][1][v]) ? EVENT_SAY[key][1][v].replace(/^今日は(.+?)。/, '$1です。') : null);

/* その日のお知らせ。無ければ null。返す値：{ key, label, id, clips（声の部品）, lines（部品を使えないときに読む文）, joined（日付にまとめるときの { clip, text }。無ければ null）, chime（playVoice に渡すチャイム） } */
export function greetingOf(y, m, d) {
  if (y > LAST_YEAR) return null;
  const k = `${pad(m)}-${pad(d)}`, id = `gr|${y}-${k}`;
  if (k === '01-01') {
    return { key: 'newyear', label: 'ハッピーニューイヤー！', id, clips: ['g_hny', 0.35, `g_ny${y}`], lines: [HNY, newYearText(y)], chime: () => renderChime('newyear', y) };
  }
  const v = y % 3, hol = jpHolidays(y).get(k), ev = EVENTS[k];
  const key = hol || ev;
  if (!key) return null;
  const text = hol ? `本日は${HOLIDAY_SAY[key][0]}です。${HOLIDAY_SAY[key][1][v]}` : EVENT_SAY[key][1][v];
  const season = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][m - 1];
  const jt = joinedText(key, v);
  return { key, joined: jt && { clip: `gm_${key}_${v}`, text: jt }, label: hol ? `本日は${HOLIDAY_SAY[key][0]}です` : `${EVENT_SAY[key][0]}です`, id, clips: [`g_${key}_${v}`], lines: [text], chime: () => renderChime(hol ? season : key, y) };
}
// 今日の日付と曜日：「本日12月30日、」「水曜日です。」
// g：その日のお知らせ（greetingOf）。日付とひとまとめにする（「本日11月3日、」「火曜日、」「文化の日です。〜」）
export const datePlan = (p, g = null) => (g?.joined ? [[`dt${p.m}_${p.d}`, 0.16, `dwc${p.dow}`, 0.16, g.joined.clip]]
  : [[`dt${p.m}_${p.d}`, 0.16, `dw${p.dow}`], ...(g ? [g.clips] : [])]);
export const dateText = (p, g = null) => (g?.joined ? [`本日${p.m}月${p.d}日、${DOW[p.dow]}曜日、${g.joined.text}`]
  : [`本日${p.m}月${p.d}日、${DOW[p.dow]}曜日です。`, ...(g ? g.lines : [])]);

// 用意する声の部品の一覧（tools/gen-voice.py が読む）。[部品名, 文, 声の調子]
export function greetingClips() {
  const out = [];
  for (let m = 1; m <= 12; m++) for (let d = 1; d <= new Date(Date.UTC(2028, m, 0)).getUTCDate(); d++) out.push([`dt${m}_${d}`, `本日${m}月${d}日、`, 'date']);
  DOW.forEach((w, i) => out.push([`dw${i}`, `${w}曜日です。`, 'dow'], [`dwc${i}`, `${w}曜日、`, 'dowc']));
  for (const [k, [name, says]] of Object.entries(HOLIDAY_SAY)) says.forEach((s, i) => out.push([`g_${k}_${i}`, `本日は${name}です。${s}`, 'warm']));
  for (const [k, [, says]] of Object.entries(EVENT_SAY)) says.forEach((s, i) => out.push([`g_${k}_${i}`, s, 'warm']));
  for (const k of [...Object.keys(HOLIDAY_SAY), ...Object.keys(EVENT_SAY)]) for (let v = 0; v < 3; v++) { const t = joinedText(k, v); if (t) out.push([`gm_${k}_${v}`, t, 'warm']); }
  out.push(['g_hny', HNY, 'joy']);
  for (let y = 2027; y <= LAST_YEAR; y++) out.push([`g_ny${y}`, newYearText(y), 'joy']);
  return out;
}

/* ---------------- チャイム ----------------
   ふだんの合図とは別の音。どれも2〜3秒、中くらいの高さの柔らかい音で、音量も声より控えめ。余韻に声を重ねて、間を空けない。
   祝日は季節ごと（春＝琴・夏＝風鈴・秋＝木琴・冬＝オルゴール）、記念日はその日らしい音、新年は年ごとに違うメロディー。
   メロディーは自作か、著作権の切れた古い曲（さくらさくら・きよしこの夜・ジングルベル）の一節。 */
const SR = 24000;
const hz = (n) => 440 * 2 ** ((n - 69) / 12); // 音の高さ（69 = ラ 440Hz）
// 楽器：[倍音, 大きさ, 消えるまでの秒数]、a＝立ち上がり（秒）
const INST = {
  box: { a: 0.006, p: [[1, 1, 1.7], [1.0025, 0.2, 1.7], [2, 0.14, 0.45], [3, 0.03, 0.2]] },          // オルゴール
  koto: { a: 0.004, p: [[1, 1, 1.3], [2, 0.42, 0.7], [3, 0.2, 0.4], [4, 0.08, 0.25], [5, 0.04, 0.15]] }, // 琴・ハープ
  wood: { a: 0.005, p: [[1, 1, 0.75], [3.93, 0.1, 0.14], [2, 0.05, 0.3]] },                              // 木琴
  bell: { a: 0.008, p: [[1, 1, 2.2], [1.003, 0.35, 2.2], [2.0, 0.16, 1.1], [2.76, 0.08, 0.6]] },        // 鈴・風鈴
  pad: { a: 0.22, p: [[1, 1, 2.6], [1.004, 0.5, 2.6], [0.5, 0.25, 2.6]] },                              // ふわっとした伴奏
  gong: { a: 0.03, p: [[1, 1, 3.4], [1.006, 0.5, 3.4], [2.0, 0.3, 2.2], [2.72, 0.16, 1.4], [4.1, 0.05, 0.7]] }, // 遠くの鐘
};
function add(out, inst, note, t0, amp) {
  const { a, p } = INST[inst], f = hz(note), s0 = Math.round(t0 * SR);
  const len = Math.max(...p.map((x) => x[2]));
  for (let i = 0; i < len * SR && s0 + i < out.length; i++) {
    const t = i / SR;
    let v = 0;
    for (const [mul, vol, d] of p) if (t < d) v += vol * Math.exp(-4.6 * t / d) * Math.sin(2 * Math.PI * f * mul * t);
    out[s0 + i] += v * amp * (t < a ? t / a : 1);
  }
}
// そりの鈴（シャンシャン）：高い鈴の音をごく小さく
function sleigh(out, t0, amp) {
  const s0 = Math.round(t0 * SR);
  for (let i = 0; i < 0.16 * SR && s0 + i < out.length; i++) {
    const t = i / SR;
    let v = 0;
    for (const f of [3150, 3720, 4390, 5210]) v += Math.sin(2 * Math.PI * f * t + f);
    out[s0 + i] += v * amp * Math.exp(-30 * t) * Math.min(1, t / 0.004);
  }
}
// n：[楽器, 音の高さ, 始まり（秒）, 大きさ]、lead：声を重ね始める所（秒）
const seq = (inst, notes, step, amp = 0.8, t0 = 0) => notes.map((n, i) => (n == null ? null : [inst, n, t0 + i * step, amp])).filter(Boolean);
const CHIMES = {
  spring: { lead: 1.45, n: [['koto', 69, 0, 0.8], ['koto', 69, 0.32, 0.8], ['koto', 71, 0.64, 0.95], ['koto', 57, 0.64, 0.4], ['koto', 64, 0.7, 0.3]] },       // さくら
  summer: { lead: 1.35, n: [['bell', 83, 0, 0.45], ['bell', 88, 0.16, 0.5], ['bell', 86, 0.62, 0.4], ['bell', 79, 0.74, 0.4], ['pad', 67, 0, 0.3]] },         // 風鈴
  autumn: { lead: 1.2, n: [...seq('wood', [65, 69, 72, 77, 72, 81], 0.14), ['pad', 65, 0.1, 0.25]] },                                                     // 木琴
  winter: { lead: 1.4, n: [...seq('box', [79, 76, 72, 76, 79, 84], 0.17, 0.7), ['pad', 60, 0, 0.3]] },                                                   // 雪のようなオルゴール
  valentine: { lead: 1.35, n: [...seq('box', [72, 76, 79, 83, 88], 0.16, 0.7), ['pad', 60, 0, 0.4], ['pad', 67, 0, 0.3]] },
  white: { lead: 1.35, n: [...seq('box', [88, 83, 79, 76, 84], 0.16, 0.7), ['pad', 65, 0, 0.4], ['pad', 72, 0, 0.25]] },
  hina: { lead: 1.4, n: [...seq('koto', [81, 77, 76, 72, 71], 0.09, 0.6), ['koto', 69, 0.62, 0.9], ['koto', 64, 0.64, 0.5], ['koto', 57, 0.66, 0.5]] },        // 琴の「コロリン シャン」
  tanabata: { lead: 1.4, n: [...seq('box', [67, 72, 74, 76, 79, 84, 86, 88], 0.105, 0.55), ['bell', 91, 0.9, 0.3], ['pad', 60, 0, 0.35]] },                   // 流れ星
  halloween: { lead: 1.45, n: [...seq('wood', [57, 64, 60, 64], 0.18, 0.9), ...seq('wood', [69, 68, 69, 72], 0.11, 0.75, 0.74), ['wood', 57, 1.22, 0.9]] },  // そっと忍び足
  eve: { lead: 1.7, n: [['box', 79, 0, 0.8], ['box', 81, 0.42, 0.6], ['box', 79, 0.58, 0.7], ['box', 76, 0.9, 0.9], ['pad', 60, 0, 0.4], ['pad', 67, 0, 0.3]] }, // きよしこの夜
  xmas: { lead: 2.35, bells: [0, 0.34, 0.68, 1.02, 1.36, 1.7, 2.04], n: [...seq('box', [76, 76, 76, null, 76, 76, 76, null, 76, 79, 72, 74], 0.17, 0.75), ['box', 76, 2.04, 0.9], ['pad', 60, 0, 0.3], ['pad', 60, 1.36, 0.3]] }, // ジングルベル
  omisoka: { lead: 1.7, n: [['gong', 45, 0, 0.9], ['pad', 57, 0.3, 0.25], ['box', 76, 0.9, 0.3], ['box', 81, 1.15, 0.3]] },                              // 遠くの除夜の鐘
};
// 新年：かけ上がるメロディー7通り × 高さ5通り × 楽器3通り（組み合わせは105年間かぶらない）。最後は和音で「ジャーン」
const NY_RUN = [
  [0, 4, 7, 12, 7, 12, 16], [0, 7, 4, 12, 9, 16, 14], [0, 2, 4, 7, 9, 12, 14], [7, 4, 7, 12, 11, 12, 16],
  [0, 5, 9, 12, 9, 14, 17], [4, 7, 12, 7, 14, 12, 19], [0, 4, 0, 7, 4, 12, 16],
];
function newYearChime(y) {
  const root = [65, 67, 68, 70, 72][y % 5], inst = ['box', 'wood', 'koto'][y % 3];
  const n = [];
  NY_RUN[y % 7].forEach((s, i) => {
    n.push([inst, root + s, i * 0.12, 0.5 + i * 0.07], ['bell', root + s + 12, i * 0.12, 0.12 + i * 0.03]); // だんだん大きく。1オクターブ上の鈴を重ねて明るく
    if (i % 2 === 0) n.push(['wood', root - 12 + (i % 4 ? 7 : 0), i * 0.12, 0.35]);
  });
  const at = 0.94;
  [[-12, 0.35], [0, 0.55], [4, 0.55], [7, 0.55], [12, 0.75], [16, 0.35]].forEach(([s, v], i) => n.push([i === 0 ? 'pad' : 'bell', root + s, at + i * 0.012, v]));
  [16, 19, 24, 28].forEach((s, i) => n.push(['box', root + s, at + 0.1 + i * 0.08, 0.38])); // きらきら
  // 声のあとに、小さく「きらりん」
  return { lead: 1.5, n, bells: [0, 0.24, 0.48, 0.72, at, at + 0.12, at + 0.24], tail: [12, 16, 19, 24, 28].map((s, i) => ['box', root + s, i * 0.085, 0.5]) };
}
function mix(notes, bells, sec) {
  const x = new Float32Array(Math.round(SR * sec));
  for (const [inst, note, t, amp] of notes) add(x, inst, note, t, amp);
  for (const t of bells || []) sleigh(x, t, 0.05);
  // ふわっとした響き（やまびこを少し）
  const dry = Float32Array.from(x);
  for (const [dt, g] of [[0.13, 0.18], [0.29, 0.09]]) { const o = Math.round(dt * SR); for (let i = o; i < x.length; i++) x[i] += dry[i - o] * g; }
  const fade = Math.round(SR * 0.3); // 最後は無音まで消す
  for (let i = 0; i < fade; i++) x[x.length - 1 - i] *= i / fade;
  let max = 0;
  for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i]));
  if (max > 0) for (let i = 0; i < x.length; i++) x[i] /= max;
  return x;
}
// { pcm, lead（声の始まり・秒）, gain（声は0.9）, tail（声のあとに重ねる音） }
export function renderChime(key, y) {
  const c = key === 'newyear' ? newYearChime(y) : CHIMES[key];
  if (!c) return null;
  const end = Math.max(...c.n.map((x) => x[2]));
  return { pcm: mix(c.n, c.bells, end + 2.4), lead: c.lead, gain: key === 'newyear' ? 0.64 : 0.42, tail: c.tail ? mix(c.tail, null, 1.9) : null };
}
