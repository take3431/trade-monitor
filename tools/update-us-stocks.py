#!/usr/bin/env python3
"""NASDAQ Trader の銘柄一覧（NASDAQ・NYSE・NYSE American・NYSE Arca・Cboe 上場の全銘柄）から
data/us-stocks.json（米国株・ETF の検索候補）を作り直す。

使い方（月1回程度）:
    python3 tools/update-us-stocks.py          # 一覧を作り直す（上場廃止になった銘柄は消える）
    python3 tools/update-us-stocks.py --add    # 今の一覧はそのままにして、無い銘柄だけを足す

・ティッカーと英語の会社名を収録（日本語名のある主要銘柄は js/us-names.js が優先）
・テスト銘柄・ワラント・ライツ・ユニット・優先株（$ 付き）などは除く
・並び順の目安（時価総額）は、NASDAQ のスクリーナーの一覧（US-Stock-Symbols のミラー）から取る。取れなければ無しで作る
"""
import json
import pathlib
import re
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SYMDIR = 'https://www.nasdaqtrader.com/dynamic/SymDir/'
CAPS = 'https://raw.githubusercontent.com/rreichel3/US-Stock-Symbols/main/{0}/{0}_full_tickers.json'
UA = {'User-Agent': 'Mozilla/5.0 (trade-monitor tools)'}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90).read().decode('utf-8', 'replace')


def symdir(name):
    # nasdaqtrader.com に直接つながらない環境では、読み取り用の中継（r.jina.ai）を通す
    for url in (SYMDIR + name, 'https://r.jina.ai/' + SYMDIR + name):
        try:
            text = get(url)
        except Exception as e:  # noqa: BLE001
            print('  取得失敗', url, e)
            continue
        lines = text.splitlines()
        start = next((i for i, l in enumerate(lines) if l.startswith(('Symbol|', 'ACT Symbol|'))), None)
        if start is not None:
            return [l.split('|') for l in lines[start + 1:] if '|' in l and not l.startswith('File Creation Time')]
    raise SystemExit(f'{name} を取得できませんでした')


EXCH = {'N': 'NYSE', 'A': 'NYSE American', 'P': 'NYSE Arca', 'Z': 'Cboe', 'V': 'IEX'}
SKIP_NAME = re.compile(r'\b(warrants?|rights?|units?|subordinated|debentures?|notes due|preferred|depositary shares,? each representing)\b', re.I)
# 上の言葉を含んでいても、ふつうの銘柄として扱うもの：外国企業の ADR（American Depositary Shares, each representing …）と、
# LP（Common Units representing Limited Partner Interests など）・信託の持分（ワラント・優先株などは除く）
KEEP_NAME = re.compile(r'american deposit[ao]ry|common units?\b|limited partner|units of beneficial interest|beneficial unit|(l\.?p\.?|trust)\s+units?$', re.I)
DROP_NAME = re.compile(r'\b(warrants?|rights?|preferred|debentures?|subordinated|notes due|units?,? \(?(each )?consist)', re.I)


def skip(name):
    return bool(SKIP_NAME.search(name)) and not (KEEP_NAME.search(name) and not DROP_NAME.search(name))


# 名前の後ろの、株式の種類の説明（"Common Stock" "- Class A Ordinary Shares" など）は省く
TAIL = re.compile(r'\s*(-\s*)?(\b(class [a-z]\b\s*)?(common stock|common shares|ordinary shares?|american deposit[ao]ry (?:shares?|receipts?)|'
                  r'shares of beneficial interest|units of beneficial interest|common units?|limited partnership units?|operating partnership units|beneficial unit certificates|depositary (?:units?|receipts?|shares?)|ads|sponsored adr)\b.*)$', re.I)


def clean_name(name, etf):
    n = re.sub(r'\s+', ' ', name).strip()
    if not etf:
        n2 = TAIL.sub('', n).strip(' -,')
        if len(n2) >= 2:
            n = n2
    return n


def main():
    rows = {}
    # NASDAQ：Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares
    for r in symdir('nasdaqlisted.txt'):
        if len(r) < 7 or r[3] == 'Y':
            continue
        rows[r[0]] = (r[1], 'NASDAQ', r[6] == 'Y')
    # その他：ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol
    for r in symdir('otherlisted.txt'):
        if len(r) < 8 or r[6] == 'Y':
            continue
        rows.setdefault(r[0], (r[1], EXCH.get(r[2], '米国'), r[4] == 'Y'))
    caps = {}
    for ex in ('nasdaq', 'nyse', 'amex'):
        try:
            for x in json.loads(get(CAPS.format(ex))):
                try:
                    caps[x['symbol'].replace('/', '-').replace('^', '-P')] = float(x.get('marketCap') or 0)
                except ValueError:
                    pass
        except Exception as e:  # noqa: BLE001
            print('  時価総額の一覧を取得できませんでした', ex, e)
    out = []
    for sym, (name, ex, etf) in rows.items():
        y = sym.replace('.', '-')  # クラス株（BRK.B）は Yahoo の表記（BRK-B）に
        if not re.fullmatch(r'[A-Z][A-Z0-9]{0,5}(-[A-Z])?', y):
            continue  # 優先株（$）・ワラント（+）などの表記
        if not etf and skip(name):
            continue
        if re.search(r'\b(warrant|rights?)\b', name, re.I) and etf is False:
            continue
        out.append([y, clean_name(name, etf), ex, 1 if etf else 0, caps.get(sym.replace('.', '-'), 0)])
    # 時価総額の大きい順。並び順そのものを順位として使う
    out.sort(key=lambda x: (-x[4], x[0]))
    # 小さくするため、上場先は番号で持つ（ETF は +10）。並びは時価総額の大きい順（ETF・不明は後ろ）
    ex_list = ['NASDAQ', 'NYSE', 'NYSE American', 'NYSE Arca', 'Cboe', 'IEX', '米国']
    data = {'asof': time.strftime('%Y%m%d'), 'ex': ex_list,
            'list': [[x[0], x[1], ex_list.index(x[2]) + (10 if x[3] else 0)] for x in out]}
    dest = ROOT / 'data' / 'us-stocks.json'
    if '--add' in sys.argv:  # 無い銘柄だけを、時価総額の順でひとつ上の銘柄の後ろに入れる
        merged = json.loads(dest.read_text(encoding='utf-8'))['list']
        have = {x[0] for x in merged}
        fresh, prev = data['list'], None
        for x in fresh:
            if x[0] not in have:
                at = next((i for i, m in enumerate(merged) if m[0] == prev), -1) + 1
                merged.insert(at, x)
                print('  追加', x[0], x[1], data['ex'][x[2] % 10], 'ETF' if x[2] >= 10 else '')
            prev = x[0]
        data['list'] = merged
    dest.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{len(data["list"])}銘柄（ETF {sum(x[2] >= 10 for x in data["list"])}）→ {dest}（{dest.stat().st_size // 1024}KB）')


main()
