// Минимальный Service Worker: кэширует только оболочку (index.html и /assets/*),
// данные API и файлы никогда не кэшируются.
const CACHE_NAME = 'veza-lkout-shell-v1';
const SHELL_URLS = ['/', '/index.html'];

const OFFLINE_HTML = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ВЕЗА — кабинет проектировщика — нет связи</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      background: #0f172a; color: #e2e8f0; padding: 24px;
    }
    .card {
      max-width: 420px; width: 100%; background: #1e293b; border: 1px solid #334155;
      border-radius: 16px; padding: 28px; text-align: center;
    }
    h1 { margin: 0 0 10px; font-size: 20px; font-weight: 600; color: #f8fafc; }
    p { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #94a3b8; }
    button {
      appearance: none; border: 0; border-radius: 10px; padding: 10px 20px;
      background: #2b7a34; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer;
    }
    button:hover { filter: brightness(1.08); }
  </style>
</head>
<body>
  <div class="card">
    <h1>Нет связи с сервером</h1>
    <p>Проверьте подключение к сети или убедитесь, что сервер «ВЕЗА — кабинет проектировщика» запущен.</p>
    <button type="button" onclick="location.reload()">Повторить</button>
  </div>
</body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function shouldBypass(request, url) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('range')) return true;
  if (url.origin !== self.location.origin) return true;
  const p = url.pathname;
  if (
    p.startsWith('/api/') ||
    p === '/api' ||
    p.startsWith('/socket.io/') ||
    p.startsWith('/chat_files/') ||
    p.startsWith('/mail_sig/') ||
    p.startsWith('/uploads/') ||
    p.startsWith('/files/') ||
    p === '/sw.js' ||
    p === '/manifest.webmanifest' ||
    /\/(download|upload|export)(\/|$)/i.test(p)
  ) {
    return true;
  }
  return false;
}

function isAttachment(res) {
  const cd = res.headers.get('content-disposition') || '';
  return /attachment/i.test(cd);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (shouldBypass(req, url)) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !isAttachment(res)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() =>
          caches.match('/index.html').then((cached) =>
            cached || new Response(OFFLINE_HTML, {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
            })
          )
        )
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok && !isAttachment(res)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        });
      })
    );
  }
});
