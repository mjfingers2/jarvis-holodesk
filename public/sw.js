/**
 * 홈 화면에 깔았을 때(PWA) 쓰는 아주 얇은 서비스 워커.
 * 화면 껍데기(html·css·js)만 들고 있다가 인터넷이 끊기면 그걸 내준다.
 * 큰 것들(27MB wasm, mediapipe 모델)과 /api/ 는 일부러 손대지 않는다 — 저장 공간을 통째로 먹기 때문.
 */
const CACHE = 'jarvis-shell-v1';

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

/** 껍데기만 받는다: 페이지 이동과 같은 출처의 css·js. 나머지는 그냥 지나간다. */
function isShell(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/')) return false;
  if (url.pathname.startsWith('/mediapipe/')) return false;
  if (url.pathname.startsWith('/download/')) return false;
  if (url.pathname.endsWith('.wasm')) return false;
  return request.mode === 'navigate' || ['style', 'script'].includes(request.destination);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!isShell(request)) return;

  // 새것 먼저, 끊겼을 때만 들고 있던 것.
  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE);
          void cache.put(request, fresh.clone());
        }
        return fresh;
      } catch (err) {
        const hit = await caches.match(request);
        if (hit) return hit;
        if (request.mode === 'navigate') {
          const shell = await caches.match('/app/');
          if (shell) return shell;
        }
        throw err;
      }
    })(),
  );
});
