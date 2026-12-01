/* MATK Academy · Fatimid Treasures — Service Worker. VERSION is replaced at build time. */
'use strict';
const VER = 'v43-6-screen-audio';
const SHELL = 'matk-shell-' + VER;      // versioned: index.html, manifest, icons, assets.json
const ASSETS = 'matk-assets-v42-rights-v1';        // content-addressed media (file names are hashes) — survives updates
const CORE = ["index.html", "manifest.webmanifest", "icon180.png", "icon192.png", "icon512.png", "assets.json", "matk-whatsapp-preview.jpg", "rights.html", "rights-ui.js", "game-ios-v43-6.min.js", "offline-v43-1.js", "compat-v43-2.js", "input-v43-2.js"];
const INDEX = new URL('index.html', self.registration.scope).href;

/* A response that came through a redirect (e.g. Cloudflare Pages: /index.html -> /) must never be stored or returned as-is:
   the browser rejects it for a navigation request (redirect mode 'manual'): "a redirected response was used for a request whose redirect mode is not follow".
   We rebuild it as a clean, non-redirected 200 response. */
async function clean(res) {
  if (!res) return res;
  if (!res.redirected && res.type !== 'opaqueredirect' && !(res.status >= 300 && res.status < 400)) return res;
  const body = await res.clone().blob();
  const h = new Headers(res.headers); h.delete('location');
  return new Response(body, { status: 200, statusText: 'OK', headers: h });
}

self.addEventListener('install', e => {
  // Build the new shell cache completely; if anything fails the install fails and the old version keeps working.
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    for (const f of CORE) {
      const res = await fetch(new Request(new URL(f, self.registration.scope).href, { cache: 'reload' }));
      if (!res.ok) throw new Error('core file failed: ' + f + ' ' + res.status);
      await c.put(new URL(f, self.registration.scope).href, await clean(res));
    }
    self.skipWaiting();   // fixed shell takes over at once; child progress lives in localStorage, which is never touched here
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('matk-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'SKIP_WAITING') self.skipWaiting();
  if (d.type === 'PRUNE' && Array.isArray(d.keep)) {
    e.waitUntil((async () => {
      const keep = new Set(d.keep.map(u => new URL(u, self.registration.scope).href));
      const c = await caches.open(ASSETS);
      for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
    })());
  }
});

function rangeResponse(req, res) {
  return res.clone().arrayBuffer().then(buf => {
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
    if (!m) return res;
    const size = buf.byteLength;
    let start = m[1] === '' ? Math.max(0, size - parseInt(m[2], 10)) : parseInt(m[1], 10);
    let end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    if (start >= size || start > end) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream', 'Content-Length': String(end - start + 1), 'Content-Range': 'bytes ' + start + '-' + end + '/' + size, 'Accept-Ranges': 'bytes' }
    });
  });
}

async function fromCaches(url) {
  const a = await caches.open(ASSETS);
  let r = await a.match(url);
  if (r) return r;
  const s = await caches.open(SHELL);
  return clean(await s.match(url));
}

async function assetResponse(req) {
  let res = await fromCaches(req.url);
  if (!res) {
    try {
      const net = await fetch(req.url);               // full file, never a partial range
      if (net.ok && net.status === 200) {
        const buf = await net.arrayBuffer();
        const out = () => new Response(buf, { headers: { 'Content-Type': net.headers.get('Content-Type') || 'application/octet-stream', 'X-Matk-Size': String(buf.byteLength) } });
        (await caches.open(ASSETS)).put(req.url, out()).catch(() => {});
        res = out();
      } else res = net;
    } catch (err) { return new Response('', { status: 504, statusText: 'offline' }); }
  }
  return req.headers.has('range') ? rangeResponse(req, res) : res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;
  if (req.mode === 'navigate' && (u.pathname === new URL(self.registration.scope).pathname || u.href.split('?')[0] === INDEX)) {
    e.respondWith((async () => {
      const s = await caches.open(SHELL);
      const hit = await clean(await s.match(INDEX));
      if(hit)return hit;
      try{return await clean(await fetch(req));}catch(err){return new Response('<meta charset="utf-8"><p>افتح اللعبة مع الإنترنت أولًا. Open the game online first.</p>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8'}})}
    })());
    return;
  }
  if (u.pathname.endsWith('/assets.json')) {          // network first, cached copy as fallback
    e.respondWith((async () => {
      const s = await caches.open(SHELL);
      try { const n = await fetch(new Request(req.url, { cache: 'no-store' })); if (n.ok) { const c = await clean(n); s.put(req.url, c.clone()); return c; } } catch (err) {}
      return clean(await s.match(req.url)) || new Response('{}', { status: 504 });
    })());
    return;
  }
  e.respondWith(assetResponse(req));
});
