const CACHE_VERSION = "alameeere-week-v2";
const CACHE_NAME = CACHE_VERSION;
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
const CORE = ["./", "./index.html", "./manifest.json", "./icons/icon.svg"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(CORE))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function isTmdbApi(url) {
  return url.hostname === "api.themoviedb.org" && url.pathname.startsWith("/3/");
}

function isCacheableSameOrigin(url, request) {
  if (url.origin !== self.location.origin || request.method !== "GET") return false;
  // لا نخزن ملفات الفيديو أو روابط التشغيل أو الطلبات الديناميكية غير المعروفة.
  return !/\.(m3u8|mp4|m4v|ts|mkv|mpd|mp3|aac|webm)(?:$|\?)/i.test(url.href);
}

async function readFresh(cache, request) {
  const cached = await cache.match(request);
  if (!cached) return null;

  const savedAt = Number(cached.headers.get("X-Alameeere-Cached-At") || 0);
  if (!savedAt || Date.now() - savedAt > CACHE_TTL) {
    await cache.delete(request);
    return null;
  }
  return cached;
}

async function saveWithTimestamp(cache, request, response) {
  if (!response || !response.ok || response.type === "opaque") return;
  const headers = new Headers(response.headers);
  headers.set("X-Alameeere-Cached-At", String(Date.now()));
  const body = await response.clone().arrayBuffer();
  await cache.put(request, new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  }));
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const cacheableLocal = isCacheableSameOrigin(url, request);
  const cacheableTmdb = isTmdbApi(url);

  if (!cacheableLocal && !cacheableTmdb) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await readFresh(cache, request);

    // ملفات الموقع: استخدم الكاش أولاً، مع تحديثه عند توفر الشبكة.
    if (cacheableLocal) {
      if (cached) {
        fetch(request).then(response => saveWithTimestamp(cache, request, response)).catch(() => {});
        return cached;
      }
      try {
        const response = await fetch(request);
        await saveWithTimestamp(cache, request, response);
        return response;
      } catch (error) {
        return new Response("المحتوى غير متاح حالياً. اتصل بالإنترنت ثم أعد المحاولة.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    }

    // بيانات TMDB: الشبكة أولاً، والكاش لمدة تصل إلى 7 أيام عند انقطاع الإنترنت.
    try {
      const response = await fetch(request);
      await saveWithTimestamp(cache, request, response);
      return response;
    } catch (error) {
      if (cached) return cached;
      return new Response(JSON.stringify({ error: "لا يوجد اتصال بالإنترنت ولا توجد بيانات محفوظة لهذا الطلب." }), {
        status: 503,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }
  })());
});
