// TRADE MONITOR 用の専用中継（Cloudflare Workers・無料枠で動作）。現在は未使用。
// 使うとき:
//   1) Cloudflare で Workers を新規作成 → このコードを貼り付けてデプロイ
//   2) js/data.js の cfg の proxy に  'https://<あなたのworker>.workers.dev/?url={url}'  を入れる
//      （fallback: true のままなら、専用中継が失敗したときだけ公開の中継を使う）
//   3) index.html の Content-Security-Policy の connect-src に  https://<あなたのworker>.workers.dev  を足す
// Yahoo Finance 以外への中継と、下のサイト以外からの利用は拒否します。
const ALLOW_ORIGIN = 'https://take3431.github.io';
const ALLOW_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

export default {
  async fetch(req) {
    const cors = {
      'Access-Control-Allow-Origin': ALLOW_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    };
    if (req.headers.get('Origin') !== ALLOW_ORIGIN) return new Response('forbidden', { status: 403, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const target = new URL(req.url).searchParams.get('url');
    if (!target) return new Response('missing url', { status: 400, headers: cors });
    let u;
    try { u = new URL(target); } catch { return new Response('bad url', { status: 400, headers: cors }); }
    if (u.protocol !== 'https:' || !ALLOW_HOSTS.includes(u.hostname)) {
      return new Response('forbidden', { status: 403, headers: cors });
    }
    const get = (url) => fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      cf: { cacheTtl: 30, cacheEverything: true },
    });
    let r = await get(u.toString());
    // query1 が回数制限(429)等で失敗したら query2 で再試行
    if (!r.ok && u.hostname === 'query1.finance.yahoo.com') {
      u.hostname = 'query2.finance.yahoo.com';
      r = await get(u.toString());
    }
    const h = new Headers(cors);
    h.set('Content-Type', r.headers.get('Content-Type') || 'application/json');
    h.set('Cache-Control', 'public, max-age=30');
    return new Response(r.body, { status: r.status, headers: h });
  },
};
