#!/usr/bin/env python3
"""読み上げ用の音声部品（voice/*.mp3）を作る。

声：VOICEVOX（VOICEVOX CORE）の「No.7」アナウンス（スタイル ID 30）。ニュースのような落ち着いた読み方の声。
    クレジット「VOICEVOX:No.7」が必要（アプリの設定画面の下とREADMEに記載）。個人の非商用での利用は可。
    規約：https://voiceseven.com/#j0200 ／ VOICEVOX 音声モデル利用規約（voicevox_vvm の TERMS.txt）

準備（VOICEVOX_DIR に次の3つを置く。どれも GitHub の公式リリースから取れる）
    voicevox_onnxruntime-linux-x64-1.23.2/   VOICEVOX/onnxruntime-builder のリリース
    open_jtalk_dic_utf_8-1.11/               r9y9/open_jtalk のリリース（v1.11.1）
    models/6.vvm                             VOICEVOX/voicevox_vvm のリリース（0.17.1）
    pip install voicevox_core-0.17.1-cp310-abi3-manylinux_2_34_x86_64.whl numpy   # VOICEVOX/voicevox_core のリリース。ffmpeg と node も必要
    VOICEVOX_DIR=… python3 tools/gen-voice.py

端末の音声合成（speechSynthesis）は、日本語の声が入っていない端末（Amazon の Fire タブレットなど）や、
iPhone のマナーモードでは声が出ないことがある。そこで、声をあらかじめ音声ファイルにしておき、
アプリの中でつなぎ合わせて、ふつうの音声（audio 要素）として再生する。

聞き取りやすくするための工夫
  ・数字を細かく切らない。「ごまんいっせん」「にひゃくさんじゅうよえん」「れいてんろくにーパーセント」のように、
    ひと息で読むまとまりごとに1つの部品にする（つなぎ目が数字の途中に来ないので、抑揚が自然になる）
  ・数字のうち後ろに続きがある部品（「ごまんいっせん」「れいてんろくにーパーセント」など）と「上がりました」などは、
    続けて読んだ文（例：「5万1千500円。」「0.62パーセント上がりました。」）を合成して、その部分だけを切り出す。
    文の途中の抑揚のまま切り出すので、つないだときに読点や文の終わりのような切れ目が入らない
  ・数字が細かく区切られて読まれる所（「ろく／にーパーセント」「じゅう／にまん」）は、ひとつのまとまり（アクセント句）にまとめる
  ・続けて読む部品どうし（「ごまんいっせん」＋「じゅうよえん」、「れいてんろくにーパーセント」＋「上がりました」）は、
    切り出した所の前後を少し（各4ms）重ねて作り、アプリでは間を空けずに重ねてつなぐ（つなぎ目で声が途切れない）
  ・「X万Y千」のあとに続く「Z円」「Zドル」は、文の途中の読み方の部品（yc・dc）を使う。
    「5万1千Z円。」を続けて合成して、「Z円」の部分だけを切り出したもの（文の始めの読み方だと、つなぎ目で詰まって聞こえる）
  ・前後の無音は、弱い子音（「す」「ふ」など）を削らないよう控えめに削る
  ・部品ごとの音量（実効値）をそろえる（つないだときに声の大きさが揺れない）
  ・24kHz（VOICEVOX の声の標本化周波数）・48kbps の MP3

部品（すべてモノラルの MP3）
  p_*.mp3        決まった言い回し（「本日の取引が終わりました」など）
  k{X}_{Y}.mp3   X万Y千（続きあり）。X=0〜19、Y=0〜9（0_0 は無し）  例：k5_1 =「ごまんいっせん」、k0_1 =「せん」
  ky{X}_{Y}.mp3  X万Y千円（下3桁が0のとき）                          例：ky5_0 =「ごまんえん。」
  y{Z}.mp3       Z円（0〜999）                                       例：y234 =「にひゃくさんじゅうよえん。」
  yc{Z}.mp3      Z円（1〜999。X万Y千のあとに続けて読む形）            例：yc14 =（ごまんいっせん）「じゅうよえん。」
  dc{Z}.mp3      Zドル（1〜999。X万Y千のあとに続けて読む形）
  dt{M}_{D}.mp3  「本日M月D日、」、dw{0-6}.mp3「〇曜日です。」、g_*.mp3 祝日・記念日・新年のお知らせ（文は js/greeting.js）
  q{S}.mp3       Sパーセント（0〜9.99 は小数2桁まで、10〜29.9 は小数1桁まで、30〜99 は整数。「.」は「_」）
                                                                     例：q0_62 =「れいてんろくにーパーセント」
"""
import json
import multiprocessing
import pathlib
import subprocess
import sys

import io
import os
import wave

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'voice'
VV = pathlib.Path(os.environ.get('VOICEVOX_DIR', ROOT / 'voicevox'))
STYLE = 30         # No.7 アナウンス
SPEED = 0.95       # 少しゆっくり（離れた所からでも聞き取りやすく）
SR = 24000         # VOICEVOX の声の標本化周波数
BITRATE = '48k'

PHRASES = {
    'intro_am': '前場の取引が終わりました。',
    'intro_pm': '本日の取引が終わりました。',
    'head_now': '本日の日経平均は、ただいま、',
    'head_last': '日経平均の終値は、',
    'head_am': '日経平均の前場終値は、',
    'head_pm': '本日の日経平均終値は、',
    'zen_plus': '前日比プラス、',
    'zen_minus': '前日比マイナス、',
    'up_past': '上がりました。',
    'down_past': '下がりました。',
    'up_now': '上がっています。',
    'down_now': '下がっています。',
    'same_past': '前日と変わりませんでした。',
    'same_now': '前日と変わらずです。',
    'topix': 'トピックスは、',
    'g250': 'グロース250は、',
    # 米国市場の指数（日本の取引日の朝に、前日の米国市場の結果を読む）
    'us_prev': '前回のアメリカ市場は、',
    'us_dow': 'ニューヨークダウは、',
    'us_sp': 'エスアンドピーゴヒャクは、',
    'us_nasdaq': 'ナスダック総合指数は、',
    'us_ndx': 'ナスダック100は、',
    'us_sox': 'ソックス指数は、',
    'us_rut': 'ラッセル2000は、',
    'us_vix': 'ビックス指数は、',
    # 個別株
    'st_intro': '登録銘柄の値動きをお知らせします。',
}


def pct_key(v):
    """パーセントの値 → 部品名の数字部分（アプリの voice.js の pctKey と同じ決まり）"""
    s = f'{v:.2f}' if v < 10 else f'{v:.1f}'
    s = s.rstrip('0').rstrip('.') if '.' in s else s
    return s


# 部品の作り方：(文, 切り出す範囲, まとめ方)
#   範囲 'all'：全体 ／ 'head'：最後の句（例の「500円」「上がりました」）より前 ／ 'tail'：「上がりました」などの句から後ろ
#   まとめ方 'num'：万・千・「〜てん」までをそれぞれ1つのアクセント句に、残りの数字も1つに
VERB_CTX = '0.5パーセント'
CONT_HEAD = '5万1千'   # yc・dc（続けて読む下3桁）を切り出すときの前の部分
XF = 0.008             # 続けて読む部品どうしを重ねる長さ（秒）。voice.js の XF と同じ


def clips():
    out = {}
    for k, v in PHRASES.items():
        if k in ('up_past', 'down_past', 'up_now', 'down_now'):
            out[f'p_{k}'] = (VERB_CTX + v, 'tail', None)
        else:
            out[f'p_{k}'] = (v, 'all', None)
    for x in range(0, 20):
        for y in range(0, 10):
            if x == 0 and y == 0:
                continue
            head = (f'{x}万' if x else '') + (('千' if not x and y == 1 else f'{y}千') if y else '')  # 1,205円は「せんにひゃく…」
            out[f'k{x}_{y}'] = (head + '500円。', 'head', 'num')
            out[f'ky{x}_{y}'] = (head + '円。', 'all', 'num')
    for z in range(0, 1000):
        out[f'y{z}'] = (f'{z}円。', 'all', None)
    for z in range(1, 1000):   # X万Y千のあとに続く形（下3桁）。「5万1千Z円。」から「Z円」を切り出す
        out[f'yc{z}'] = ((CONT_HEAD, f'{z}円。'), 'tail', 'cont')
    seen = set()
    for i in range(0, 1000):           # 0.00〜9.99
        seen.add(pct_key(i / 100))
    for i in range(100, 300):          # 10.0〜29.9
        seen.add(pct_key(i / 10))
    for s in sorted(seen, key=float):
        out['q' + s.replace('.', '_')] = (f'{s}パーセント上がりました。', 'head', 'num')
    for i in range(30, 100):           # 30〜99（整数）
        out[f'q{i}'] = (f'{i}パーセント上がりました。', 'head', 'num')
    # 米ドル：Z ドル（0〜999）、X万Y千ドル（下3桁が0のとき）、小数のドル（0.01〜9.99 は小数2桁、10.0〜99.9 は小数1桁）
    for z in range(0, 1000):
        out[f'd{z}'] = (f'{z}ドル。', 'all', None)
    for z in range(1, 1000):
        out[f'dc{z}'] = ((CONT_HEAD, f'{z}ドル。'), 'tail', 'cont')
    for x in range(0, 20):
        for y in range(0, 10):
            if x == 0 and y == 0:
                continue
            head = (f'{x}万' if x else '') + (('千' if not x and y == 1 else f'{y}千') if y else '')
            out[f'kd{x}_{y}'] = (head + 'ドル。', 'all', 'num')
    for s in sorted({dollar_key(i / 100) for i in range(1, 1000)} | {dollar_key(i / 10) for i in range(100, 1000)}, key=float):
        out['dd' + s.replace('.', '_')] = (f'{s}ドル。', 'all', 'num')
    return out


def dollar_key(v):
    """小数のドル → 部品名の数字部分（voice.js の dollarTokens と同じ決まり。10未満は小数2桁、10以上は小数1桁。末尾の0は読まない）"""
    s = f'{v:.2f}' if v < 10 else f'{v:.1f}'
    return s.rstrip('0').rstrip('.') if '.' in s else s


# ---------------- 銘柄名（個別株の読み上げ用。「トヨタ自動車は、」のように読む） ----------------
NAME_BITRATE = '32k'


def name_key(code):
    """銘柄コード → 部品名（voice.js の nameClip と同じ決まり。英数字と - 以外は _ と16進2桁にする）"""
    return 'n_' + ''.join(c if c.isalnum() or c == '-' else f'_{ord(c):02x}' for c in code)


# 銘柄名によく出る英単語の読み（ここに無い英字は、VOICEVOX が1文字ずつ読む。ETF・MSCI などの略語はそれで自然）
EN_WORDS = {
    'NEXT': 'ネクスト', 'FUNDS': 'ファンズ', 'Fund': 'ファンド', 'iFreeETF': 'アイフリーイーティーエフ', 'iFree': 'アイフリー',
    'MAXIS': 'マクシス', 'REIT': 'リート', 'NZAM': 'エヌザム', 'NOTES': 'ノーツ', 'TOPIX': 'トピックス', 'SPDR': 'スパイダー',
    'One': 'ワン', 'WisdomTree': 'ウィズダムツリー', 'NASDAQ': 'ナスダック', 'FTSE': 'フッツィー', 'Holdings': 'ホールディングス',
    'HOLDINGS': 'ホールディングス', 'Direxion': 'ディレクシオン', 'Japan': 'ジャパン', 'JAPAN': 'ジャパン', 'Nifty': 'ニフティ',
    'GROUP': 'グループ', 'Group': 'グループ', 'Core': 'コア', 'Prime': 'プライム', 'DAX': 'ダックス', 'Ex': 'エクス',
    'Financials': 'フィナンシャルズ', 'KOKUSAI': 'コクサイ', 'Global': 'グローバル', 'Technologies': 'テクノロジーズ',
    'technologies': 'テクノロジーズ', 'COMPANY': 'カンパニー', 'NOMURA': 'ノムラ', 'KOSPI': 'コスピ', 'Morningstar': 'モーニングスター',
    'DIGITAL': 'デジタル', 'TECH': 'テック', 'FANG': 'ファング', 'TOKYO': 'トーキョー', 'BASE': 'ベース', 'MIRARTH': 'ミラース',
    'and': 'アンド', 'iBoxx': 'アイボックス', 'Veritas': 'ベリタス', 'In': 'イン', 'Silico': 'シリコ', 'Solution': 'ソリューション',
    'Work': 'ワーク', 'robot': 'ロボット', 'home': 'ホーム', 'GAIA': 'ガイア', 'Cocolive': 'ココリブ', 'Lib': 'リブ', 'Umios': 'ウミオス',
    'VRAIN': 'ブレイン', 'JESCO': 'ジェスコ', 'TANAKEN': 'タナケン', 'is': 'イズ', 'S&P': 'エスアンドピー', 'M&A': 'エムアンドエー',
    'QQQ': 'トリプルキュー', 'State': 'ステート', 'Street': 'ストリート', 'Exchange': 'エクスチェンジ', 'Bitcoin': 'ビットコイン',
}


# 英字の読み（tools/name-words.json：単語・社名 → カタカナ）。ここに無い英字は略語として1文字ずつ読む（ETF・NTT・KDDI など）
WORDS = {**json.loads((ROOT / 'tools/name-words.json').read_text()), **EN_WORDS}
# 漢字の社名で、VOICEVOX が読み違える銘柄の読み（tools/name-fixes.json：銘柄コード → 読み）
FIXES = json.loads((ROOT / 'tools/name-fixes.json').read_text())
# 記号・数字を含む決まった書き方（先に置き換える）
SPECIAL = [('No.1', 'ナンバーワン'), ('1st', 'ファースト'), ('C3.ai', 'シースリーエーアイ'), ('e.l.f.', 'エルフ'), ('e.l.f', 'エルフ'),
           ('jig.jp', 'ジグジェイピー'), ('Laboro.AI', 'ラボロエーアイ'), ('S&P', 'エスアンドピー'), ('M&A', 'エムアンドエー'), ('AT&T', 'エーティーアンドティー')]


def kana_words(t):
    import re
    for a, b in SPECIAL:
        t = t.replace(a, b)
    t = re.sub(r'\b(?:[A-Za-z]\.){1,3}[A-Za-z]?\.?', lambda m: m.group(0).replace('.', ''), t)  # J.P. → JP（1文字ずつ）

    def word(m):
        w = m.group(0)
        if w in WORDS:
            return WORDS[w]
        if w.upper() in WORDS and len(w) > 3:
            return WORDS[w.upper()]
        return w
    t = re.sub(r"[A-Za-z][A-Za-z'’]*", word, t).replace('&', 'アンド')
    return re.sub(r'(?<=[ァ-ヶー])\.(?=[^0-9]|$)', '', t)


def spoken_name(name, kana='', code=''):
    """読み上げる銘柄名：読み違える銘柄は FIXES の読み。かっこ書き（「（ADR）」など）を除き、英字は WORDS で読みに直す。
    英字を含む名前は、読み（カタカナ）が英字を含まなければそちらを読む"""
    import re
    import unicodedata
    if code in FIXES:
        return FIXES[code]
    strip = lambda t: re.sub(r'[（(][^）)]*[）)]', '', t).strip()
    n = strip(name)
    k = strip(kana.split('|')[0]) if kana else ''
    if re.search('[A-Za-zＡ-Ｚａ-ｚ]', n) and k and not re.search('[A-Za-zＡ-Ｚａ-ｚ]', k):
        return k
    return kana_words(unicodedata.normalize('NFKC', n))


# お知らせの声の調子：(スタイル ID, 速さ, 高さ, 抑揚)。祝日は柔らかく、新年は明るく弾んで
TONES = {'warm': (29, 1.0, 0.0, 1.15), 'joy': (29, 1.06, 0.03, 1.4), 'joy0': (29, 1.0, 0.04, 1.5), 'joy1': (29, 1.05, 0.05, 1.55), 'joy2': (29, 1.1, 0.03, 1.45)}
# お知らせの文のうち、VOICEVOX が読み違える所の読み
SAY_FIXES = [('日本国憲法', 'ニホンコクケンポウ'), ('日本の', 'ニホンの'), ('少しだけ体を', '少しだけカラダを')]


def greetings():
    """日付・曜日・祝日・新年のお知らせ（文は js/greeting.js にある。node で読み出す）"""
    js = (ROOT / 'js/greeting.js').as_uri()
    r = subprocess.run(['node', '--input-type=module', '-e', f"import('{js}').then((m) => console.log(JSON.stringify(m.greetingClips())))"], capture_output=True, text=True, check=True)
    out = {}
    for name, text, tone in json.loads(r.stdout):
        for a, b in SAY_FIXES:
            text = text.replace(a, b)
        out[name] = (text, 'all', tone if tone in TONES else None)
    return out


def names():
    import re
    out = {}
    jp = json.loads((ROOT / 'data/jp-stocks.json').read_text())['list']
    for code, v in jp.items():
        t = spoken_name(v[0], v[2] if len(v) > 2 else '', code)
        if t:
            out[name_key(code)] = (t + 'は、', 'all', None, NAME_BITRATE)
    us = (ROOT / 'js/us-names.js').read_text()
    for code, ja in re.findall(r"""^\s+['"]?([A-Z][A-Z0-9.-]*)['"]?: \[['"]([^'"]+)['"]""", us, re.M):
        t = spoken_name(ja, '', code)
        if t:
            out[name_key(code)] = (t + 'は、', 'all', None, NAME_BITRATE)
    # 指数・先物・為替・暗号資産（js/names.js の INDICES）
    idx = (ROOT / 'js/names.js').read_text()
    for code, ja in re.findall(r"""^  '([^']+)': \['([^']+)'""", idx, re.M):
        t = spoken_name(ja, '', code)
        if t:
            out[name_key(code)] = (t + 'は、', 'all', None, NAME_BITRATE)
    return out


def trim(x, sr, cut_start=False, cut_end=False):
    """前後の無音を削る。弱い子音を残すため、しきい値は低め・余白は前20ms・後40ms。
    切り出した側（cut_start・cut_end）は、つなぐときに重ねるので、削らず・音量の変化も付け直さない"""
    a = np.abs(x)
    win = int(sr * 0.01)
    env = np.convolve(a, np.ones(win) / win, mode='same')
    th = max(env.max() * 0.006, 8)
    idx = np.where(env > th)[0]
    if not len(idx):
        return x
    s = 0 if cut_start else max(0, idx[0] - int(sr * 0.02))
    e = len(x) if cut_end else min(len(x), idx[-1] + int(sr * 0.04))
    y = x[s:e].copy()
    f = min(len(y) // 4, int(sr * 0.006))
    if f:
        ramp = np.linspace(0, 1, f)
        if not cut_start:
            y[:f] *= ramp
        if not cut_end:
            y[-f:] *= ramp[::-1]
    return y


syn = None
RATE = SR / 256    # VOICEVOX の1フレーム（音の長さは、音素ごとにフレーム数に丸めて合成される）


def init():
    global syn
    from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile
    ort = Onnxruntime.load_once(filename=str(VV / 'voicevox_onnxruntime-linux-x64-1.23.2/lib/libvoicevox_onnxruntime.so.1.23.2'))
    syn = Synthesizer(ort, OpenJtalk(str(VV / 'open_jtalk_dic_utf_8-1.11')), cpu_num_threads=1)
    with VoiceModelFile.open(str(VV / 'models/6.vvm')) as m:
        syn.load_voice_model(m)


def ptext(p):
    return ''.join(m.text for m in p.moras)


def is_tail(p):
    """「上がりました」などの句（数字の後ろの部分）か"""
    return ptext(p).startswith(('アガ', 'サガ'))


def merge_num(aps):
    """数字の句をまとめる：「〜マン」まで・「〜テン」まで・それより後ろ の3つ（あるものだけ）。それより後ろの句（「500円」「上がりました」）はそのまま"""
    from voicevox_core import AccentPhrase
    n = len(aps)
    while n and (is_tail(aps[n - 1]) or ptext(aps[n - 1]) == 'ゴヒャクエン'):
        n -= 1
    groups, cur = [], []
    for i in range(n):
        cur.append(aps[i])
        t = ptext(aps[i])
        if t.endswith('マン') or t.endswith('テン'):
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    out = []
    for g in groups:
        if len(g) == 1:
            out.append(g[0])
            continue
        moras = [m for p in g for m in p.moras]
        accent = sum(len(p.moras) for p in g[:-1]) + g[-1].accent   # 最後の語のアクセントの位置
        out.append(AccentPhrase(moras=moras, accent=accent, pause_mora=g[-1].pause_mora))
    return out + list(aps[n:])


def frames(length):
    return round(length * RATE)


def mora_frames(m):
    return frames(m.consonant_length or 0) + frames(m.vowel_length)


def pause_len(p):
    pm = p.pause_mora
    if pm is None:
        return 0
    return pm['vowel_length'] if isinstance(pm, dict) else pm.vowel_length


def scale(p, k):
    for m in p.moras:
        if m.consonant_length:
            m.consonant_length *= k
        m.vowel_length *= k
    pm = p.pause_mora
    if isinstance(pm, dict):
        pm['vowel_length'] *= k
    elif pm is not None:
        pm.vowel_length *= k


def render(item):
    from voicevox_core import AudioQuery
    name, spec = item
    text, part, how = spec[:3]
    bitrate = spec[3] if len(spec) > 3 else BITRATE
    style, speed, pitch, inton = TONES.get(how, (STYLE, SPEED, 0.0, 1.0))
    if how == 'cont':
        # 前の部分（「5万1千」）と続きの部分（「Z円。」）の句を並べ、全体で抑揚・長さを付け直して、続きの部分を切り出す
        head = merge_num(syn.create_accent_phrases(text[0], STYLE))
        for p in head:
            p.pause_mora = None
        tail = syn.create_accent_phrases(text[1], STYLE)
        aps = syn.replace_mora_data(head + tail, STYLE)
        cut_at = len(head)
    else:
        aps = syn.create_accent_phrases(text, style)
        if how == 'num':
            aps = syn.replace_mora_data(merge_num(aps), STYLE)   # まとめた句の抑揚・長さを付け直す
    for p in aps:
        scale(p, 1 / speed)    # 話す速さは長さで決める（切り出す位置をフレーム単位で正確に出すため）
    q = AudioQuery.from_accent_phrases(aps)
    q.speed_scale = 1.0
    q.pitch_scale = pitch
    q.intonation_scale = inton
    q.pre_phoneme_length = 0.1
    q.post_phoneme_length = 0.1
    q.output_sampling_rate = SR
    wav = syn.synthesis(q, style)
    with wave.open(io.BytesIO(wav)) as w:                           # 16bit・モノラルの WAV
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').astype(np.float64)
    if part != 'all':
        # 切り出す位置：「500円」や「上がりました」の句の始まり
        if how == 'cont':
            cut = cut_at
        else:
            cut = next(i for i, p in enumerate(aps) if (is_tail(p) if part == 'tail' or text.endswith('ました。') else ptext(p) == 'ゴヒャクエン'))
        f = frames(q.pre_phoneme_length) + sum(sum(mora_frames(m) for m in p.moras) + frames(pause_len(p)) for p in aps[:cut])
        at = f * 256
        # 切り出す所の前後 XF/2 ずつを、だんだん小さく（大きく）して残す。アプリでは XF だけ重ねてつなぐ
        fade = int(sr * XF)
        if part == 'head':
            x = x[:at + fade // 2].copy()
            x[-fade:] *= np.linspace(1, 0, fade)
        else:
            x = x[at - fade // 2:].copy()
            x[:fade] *= np.linspace(0, 1, fade)
    x = trim(x, sr, cut_start=part == 'tail', cut_end=part == 'head')
    # 声の大きさをそろえる：声のある部分の実効値を一定に。ピークは 0.95 まで
    voiced = x[np.abs(x) > np.abs(x).max() * 0.05]
    rms = np.sqrt(np.mean(voiced ** 2)) if len(voiced) else 1
    x = x * (3200 / max(rms, 1e-9))
    peak = np.abs(x).max()
    if peak > 31000:
        x *= 31000 / peak
    pcm = np.clip(x, -32768, 32767).astype('<i2').tobytes()
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(sr), '-ac', '1', '-i', 'pipe:0',
           '-c:a', 'libmp3lame', '-b:a', bitrate, '-map_metadata', '-1', '-write_xing', '0',
           str(OUT / f'{name}.mp3')]
    subprocess.run(cmd, input=pcm, check=True)
    return name


def main():
    OUT.mkdir(exist_ok=True)
    items = list(clips().items()) + list(greetings().items()) + list(names().items())
    keep = {f'{n}.mp3' for n, _ in items}
    for f in OUT.glob('*.mp3'):        # 使わなくなった部品は消す
        if f.name not in keep:
            f.unlink()
    # すでにある部品は作り直さない（FORCE=1 のときは全部作り直す。声や読み方の決まりを変えたとき）
    if os.environ.get('FORCE') != '1':
        items = [it for it in items if not (OUT / f'{it[0]}.mp3').exists()]
    # ONLY=接頭辞（例：ONLY=d,dd,kd,p_）で、その部品だけを作る
    only = [x for x in os.environ.get('ONLY', '').split(',') if x]
    if only:
        items = [it for it in items if any(it[0].startswith(o) for o in only)]
    print(f'{len(items)} clips to make', file=sys.stderr)
    with multiprocessing.Pool(int(os.environ.get('PROCS', '0')) or None, initializer=init) as pool:
        for i, _ in enumerate(pool.imap_unordered(render, items, chunksize=16), 1):
            if i % 200 == 0:
                print(f'{i}/{len(items)}', file=sys.stderr)
    total = sum(f.stat().st_size for f in OUT.glob('*.mp3'))
    print(f'{len(items)} clips, {total / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
