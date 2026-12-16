#!/usr/bin/env python3
"""読み上げ用の音声部品（voice/*.mp3）を作る。

    pip install pyopenjtalk-plus numpy     # ffmpeg も必要
    python3 tools/gen-voice.py

端末の音声合成（speechSynthesis）は、日本語の声が入っていない端末（Amazon の Fire タブレットなど）や、
iPhone のマナーモードでは声が出ないことがある。そこで、声をあらかじめ音声ファイルにしておき、
アプリの中でつなぎ合わせて、ふつうの音声（audio 要素）として再生する。

声：Open JTalk（修正BSD）＋ HTS 音声「Mei」（MMDAgent、名古屋工業大学、CC BY 3.0）

部品（すべて 24kHz・モノラルの MP3。前後の無音は削る）
  p_*.mp3   決まった言い回し（「本日の取引が終わりました」など）
  m{k}.mp3  k万（1〜199）            例：m5 =「ごまん」
  h{n}.mp3  n×100（1〜99）           例：h34 =「さんぜんよんひゃく」
  t{n}.mp3  1〜99                   例：t23 =「にじゅうさん」
  pi{n}.mp3 小数の整数部＋「てん」（0〜30）例：pi1 =「いってん」
  pd{s}.mp3 小数部の数字（1〜2桁）      例：pd62 =「ろくに」
"""
import pathlib
import subprocess
import sys

import numpy as np
import pyopenjtalk

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'voice'
SPEED = 0.97

PHRASES = {
    'intro_am': '前場の取引が終わりました。',
    'intro_pm': '本日の取引が終わりました。',
    'head_now': '本日の日経平均は、ただいま、',
    'head_last': '日経平均の終値は、',
    'head_am': '日経平均の前場終値は、',
    'head_pm': '本日の日経平均終値は、',
    'yen': '円',
    'zen': '前日比',
    'plus': 'プラス',
    'minus': 'マイナス',
    'pct': 'パーセント',
    'pct_de': 'パーセントで、',
    'ten': 'てん',
    'zero': 'ゼロ',
    'up_past': '上がりました。',
    'down_past': '下がりました。',
    'up_now': '上がっています。',
    'down_now': '下がっています。',
    'same_past': '前日と変わりませんでした。',
    'same_now': '前日と変わらずです。',
    'topix': 'トピックスは、',
}


def kana(text):
    return pyopenjtalk.g2p(text, kana=True)


def clips():
    out = dict((f'p_{k}', v) for k, v in PHRASES.items())
    for k in range(1, 200):
        out[f'm{k}'] = f'{k}万'
    for n in range(1, 100):
        out[f'h{n}'] = str(n * 100)
    for n in range(1, 100):
        out[f't{n}'] = str(n)
    for n in range(0, 31):
        r = kana(f'{n}.1')            # 例：イッテンイチ → イッテン
        out[f'pi{n}'] = r[:r.rindex('テン') + 2]
    for s in [str(d) for d in range(1, 10)] + [f'{a}{b}' for a in range(10) for b in range(1, 10)]:
        r = kana(f'0.{s}')            # 例：レイテンロクニー → ロクニー
        out[f'pd{s}'] = r[r.index('テン') + 2:]
    return out


def trim(x, sr):
    a = np.abs(x)
    th = max(a.max() * 0.02, 30)
    idx = np.where(a > th)[0]
    if not len(idx):
        return x
    pad = int(sr * 0.012)
    return x[max(0, idx[0] - pad): idx[-1] + pad]


def main():
    OUT.mkdir(exist_ok=True)
    items = clips()
    only = set(sys.argv[1:])
    for name, text in items.items():
        if only and name not in only:
            continue
        x, sr = pyopenjtalk.tts(text, speed=SPEED)
        x = trim(x, sr)
        pcm = np.clip(x, -32768, 32767).astype(np.int16).tobytes()
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(sr), '-ac', '1', '-i', 'pipe:0',
                        '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '40k', str(OUT / f'{name}.mp3')],
                       input=pcm, check=True)
    total = sum(f.stat().st_size for f in OUT.glob('*.mp3'))
    print(f'{len(items)}個 → {OUT}（合計 {total // 1024}KB）')


main()
