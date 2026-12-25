/* Service Worker：app shell 離線快取。
   策略沿用 taigibible 參考專案：
   - 同網域 shell：network-first（更新即生效），離線用快取
   - 經文/計劃 JSON：network-first + 快取 fallback（載過的書卷可離線）
   - 音訊不下載快取（遵守遠東福音會音訊只串流不複製的限制） */
'use strict';

const VERSION = 'v0.063';
const SHELL = 'shell-' + VERSION;
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'markdown.js', 'store.js', 'gateway.js', 'data.js', 'parser.js', 'stats.js', 'sync.js', 'audio.js',
  'manifest.webmanifest', 'icon.svg',
  'data/plans/annual_2027.json', 'data/plans/eight_month_2027.json',
  'data/bible/catalog.json', 'data/audio_fbc_map.json', 'data/audio_mp3_map.json',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== location.origin) return; // Apps Script / 音訊等跨域請求一律走網路

  e.respondWith(
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
      if (r.ok) {
        const cp = r.clone();
        caches.open(SHELL).then(c => c.put(e.request, cp));
      }
      return r;
    }).catch(() =>
      caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))
    )
  );
});
