#!/usr/bin/env python3
"""JPX（日本取引所グループ）公表の「東証上場銘柄一覧」から data/jp-stocks.json を作り直す。

使い方（月1回程度。JPX は毎月初めに前月末時点の一覧を公開します）:
    pip install openpyxl pykakasi
    python3 tools/update-jp-stocks.py          # 一覧を作り直す（上場廃止になった銘柄は消える）
    python3 tools/update-jp-stocks.py --add    # 今の一覧はそのままにして、無い銘柄だけを足す

JPX の一覧は前月末の時点なので、そのあとに上場した銘柄は「新規上場会社情報」「ETF・ETN の新規上場」
「TOKYO PRO Market の新規上場」のページから足します（上場日が7日先までのもの）。
読みがな（ひらがな検索用）は pykakasi で自動生成します。読みが複数ある語（日本＝ニホン/ニッポン 等）は両方入れます。
"""
import datetime, html, io, json, pathlib, re, sys, unicodedata, urllib.request
import openpyxl
import pykakasi
from jp_aliases import with_aliases  # 通称・略称（NEC、ホンダ 等）

_kks = pykakasi.kakasi()
# 読みが分かれやすい語は別の読みも入れておく
# (漢字, 読み, 別の読み)
ALT = [("日本", "ニッポン", "ニホン"), ("日本", "ニホン", "ニッポン"), ("大和", "ヤマト", "ダイワ"), ("大和", "ダイワ", "ヤマト")]


def reading(name):
    r = "".join(x["kana"] for x in _kks.convert(name))
    r = unicodedata.normalize("NFKC", r).upper()
    variants = {r}
    for kanji, a, b in ALT:
        if kanji in name and a in r:
            variants.add(r.replace(a, b))
    return "|".join(sorted(variants))


URL = "https://www.jpx.co.jp/markets/statistics-equities/misc/tvdivq0000001vg2-att/data_j.xlsx"
MARKET = {
    "プライム（内国株式）": "P", "プライム（外国株式）": "P",
    "スタンダード（内国株式）": "S", "スタンダード（外国株式）": "S",
    "グロース（内国株式）": "G", "グロース（外国株式）": "G",
    "ETF・ETN": "E", "PRO Market": "PRO", "出資証券": "O",
    "REIT・ベンチャーファンド・カントリーファンド・インフラファンド": "R",
}

data = urllib.request.urlopen(URL, timeout=60).read()
rows = list(openpyxl.load_workbook(io.BytesIO(data), read_only=True).active.iter_rows(values_only=True))[1:]
out = {}
for r in rows:
    code = str(r[1]).strip().upper()
    name = unicodedata.normalize("NFKC", str(r[2])).strip()
    # 規模（TOPIX の規模区分）：検索結果で大きな会社を上に出すために使う
    size = {"TOPIX Core30": 0, "TOPIX Large70": 1, "TOPIX Mid400": 2, "TOPIX Small 1": 3, "TOPIX Small 2": 4}.get(str(r[9]).strip(), 5)
    out[code] = [name, MARKET.get(r[3], ""), with_aliases(code, reading(name)), size]


# 前月末の一覧のあとに上場した銘柄
JPX = "https://www.jpx.co.jp"
NEW_PAGES = [("/listing/stocks/new/index.html", None), ("/equities/products/etfs/issues/index.html", "E"),
             ("/equities/products/tpm/issues/index.html", "PRO")]
NEW_MARKET = {"プライム": "P", "スタンダード": "S", "グロース": "G"}


def cells(tr):
    return [unicodedata.normalize("NFKC", re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", c)))).strip()
            for c in re.findall(r"<t[dh].*?</t[dh]>", tr, re.S)]


def new_listings():
    limit = (datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))) + datetime.timedelta(7)).strftime("%Y/%m/%d")
    for path, market in NEW_PAGES:
        req = urllib.request.Request(JPX + path, headers={"User-Agent": "Mozilla/5.0 (trade-monitor tools)"})
        trs = [cells(t) for t in re.findall(r"<tr.*?</tr>", urllib.request.urlopen(req, timeout=60).read().decode("utf-8"), re.S)]
        n = 0
        for i, c in enumerate(trs):
            if len(c) < 4 or not re.match(r"\d{4}/\d\d/\d\d", c[0]):
                continue
            k = 3 if market == "E" else 1  # ETF のページは 上場日・指数・コード・名称 の順
            code, name = c[2].upper(), c[k]
            if not re.fullmatch(r"\d[0-9A-Z]\d[0-9A-Z]", code):
                continue
            n += 1
            name = re.sub(r"\s*(iNAV|代表者インタビュー)\b.*$", "", name)
            name = re.sub(r"\s*\(株\)\s*", "", name).strip()
            # 市場区分は、株式のページでは次の行の先頭にある
            m = market or NEW_MARKET.get(trs[i + 1][0] if i + 1 < len(trs) and trs[i + 1] else "", "")
            if name and m and c[0][:10] <= limit:
                yield code, name, m
        if not n:
            print(f"  注意：{path} から新規上場を読み取れませんでした（ページの作りが変わった可能性）")


for code, name, m in new_listings():
    if code not in out:
        out[code] = [name, m, with_aliases(code, reading(name)), 5]
dest = pathlib.Path(__file__).resolve().parent.parent / "data" / "jp-stocks.json"
if "--add" in sys.argv:
    old = json.loads(dest.read_text(encoding="utf-8"))["list"]
    print("追加：", *(f"{c} {v[0]}" for c, v in out.items() if c not in old), sep="\n  ")
    out = dict(sorted({**out, **old}.items()))
dest.write_text(json.dumps({"asof": str(rows[0][0]), "list": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{len(out)} 銘柄（{rows[0][0]} 時点）を {dest} に書き出しました")
