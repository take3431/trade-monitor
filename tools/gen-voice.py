#!/usr/bin/env python3
"""読み上げ用の音声部品（voice/*.mp3）を作る。

    pip install pyopenjtalk-plus numpy     # ffmpeg も必要
    python3 tools/gen-voice.py

端末の音声合成（speechSynthesis）は、日本語の声が入っていない端末（Amazon の Fire タブレットなど）や、
iPhone のマナーモードでは声が出ないことがある。そこで、声をあらかじめ音声ファイルにしておき、
アプリの中でつなぎ合わせて、ふつうの音声（audio 要素）として再生する。

声：Open JTalk（修正BSD）＋ HTS 音声「Mei」（MMDAgent、名古屋工業大学、CC BY 3.0）

聞き取りやすくするための工夫
  ・数字を細かく切らない。「ごまんいっせん」「にひゃくさんじゅうよえん」「れいてんろくにーパーセント」のように、
    ひと息で読むまとまりごとに1つの部品にする（つなぎ目が数字の途中に来ないので、抑揚が自然になる）
  ・続きがある部品は読点「、」付きで作る（文の終わりのように声が下がりきらない）
  ・前後の無音は、弱い子音（「す」「ふ」など）を削らないよう控えめに削る
  ・部品ごとの音量（実効値）をそろえる（つないだときに声の大きさが揺れない）
  ・32kHz・48kbps の MP3（以前の 24kHz・40kbps より、さ行などの子音がはっきりする）

部品（すべてモノラルの MP3）
  p_*.mp3        決まった言い回し（「本日の取引が終わりました」など）
  k{X}_{Y}.mp3   X万Y千（続きあり）。X=0〜19、Y=0〜9（0_0 は無し）  例：k5_1 =「ごまんいっせん、」
  ky{X}_{Y}.mp3  X万Y千円（下3桁が0のとき）                          例：ky5_0 =「ごまんえん。」
  y{Z}.mp3       Z円（0〜999）                                       例：y234 =「にひゃくさんじゅうよえん。」
  q{S}.mp3       Sパーセント（0〜9.99 は小数2桁まで、10〜29.9 は小数1桁まで。「.」は「_」）
                                                                     例：q0_62 =「れいてんろくにーパーセント」
"""
import multiprocessing
import pathlib
import subprocess
import sys

import numpy as np
import pyopenjtalk

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'voice'
SPEED = 0.95       # 少しゆっくり（離れた所からでも聞き取りやすく）
OUT_SR = 32000     # 出力の標本化周波数（アプリの voice.js の SR と同じにする）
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
}


def pct_key(v):
    """パーセントの値 → 部品名の数字部分（アプリの voice.js の pctKey と同じ決まり）"""
    s = f'{v:.2f}' if v < 10 else f'{v:.1f}'
    s = s.rstrip('0').rstrip('.') if '.' in s else s
    return s


def clips():
    out = {f'p_{k}': v for k, v in PHRASES.items()}
    for x in range(0, 20):
        for y in range(0, 10):
            if x == 0 and y == 0:
                continue
            head = (f'{x}万' if x else '') + (f'{y}千' if y else '')
            out[f'k{x}_{y}'] = head + '、'
            out[f'ky{x}_{y}'] = head + '円。'
    for z in range(0, 1000):
        out[f'y{z}'] = f'{z}円。'
    seen = set()
    for i in range(0, 1000):           # 0.00〜9.99
        seen.add(pct_key(i / 100))
    for i in range(100, 300):          # 10.0〜29.9
        seen.add(pct_key(i / 10))
    for s in sorted(seen, key=float):
        out['q' + s.replace('.', '_')] = f'{s}パーセント'
    return out


def trim(x, sr):
    """前後の無音を削る。弱い子音を残すため、しきい値は低め・余白は前20ms・後40ms"""
    a = np.abs(x)
    win = int(sr * 0.01)
    env = np.convolve(a, np.ones(win) / win, mode='same')
    th = max(env.max() * 0.006, 8)
    idx = np.where(env > th)[0]
    if not len(idx):
        return x
    s = max(0, idx[0] - int(sr * 0.02))
    e = min(len(x), idx[-1] + int(sr * 0.04))
    y = x[s:e].copy()
    f = min(len(y) // 4, int(sr * 0.006))
    if f:
        ramp = np.linspace(0, 1, f)
        y[:f] *= ramp
        y[-f:] *= ramp[::-1]
    return y


def render(item):
    name, text = item
    x, sr = pyopenjtalk.tts(text, speed=SPEED)
    x = trim(x.astype(np.float64), sr)
    # 声の大きさをそろえる：声のある部分の実効値を一定に。ピークは 0.95 まで
    voiced = x[np.abs(x) > np.abs(x).max() * 0.05]
    rms = np.sqrt(np.mean(voiced ** 2)) if len(voiced) else 1
    x = x * (3200 / max(rms, 1e-9))
    peak = np.abs(x).max()
    if peak > 31000:
        x *= 31000 / peak
    pcm = np.clip(x, -32768, 32767).astype('<i2').tobytes()
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(sr), '-ac', '1', '-i', 'pipe:0',
           '-ar', str(OUT_SR), '-c:a', 'libmp3lame', '-b:a', BITRATE, '-map_metadata', '-1', '-write_xing', '0',
           str(OUT / f'{name}.mp3')]
    subprocess.run(cmd, input=pcm, check=True)
    return name


def main():
    OUT.mkdir(exist_ok=True)
    items = list(clips().items())
    keep = {f'{n}.mp3' for n, _ in items}
    for f in OUT.glob('*.mp3'):        # 使わなくなった部品は消す
        if f.name not in keep:
            f.unlink()
    with multiprocessing.Pool() as pool:
        for i, _ in enumerate(pool.imap_unordered(render, items, chunksize=16), 1):
            if i % 200 == 0:
                print(f'{i}/{len(items)}', file=sys.stderr)
    total = sum(f.stat().st_size for f in OUT.glob('*.mp3'))
    print(f'{len(items)} clips, {total / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
