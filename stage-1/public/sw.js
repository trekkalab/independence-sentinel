/**
 * The Independence Sentinel — Service Worker (PWA Install + Web Push Notifications)
 */
const CACHE_NAME = 'sentinel-static-v2'
const PRECACHE_URLS = [
  '/tokens.css?v=20261215f',
  '/site.css?v=20261215e',
  '/fonts/newsreader-latin-800-normal.woff2',
  '/fonts/newsreader-latin-400-normal.woff2',
  '/fonts/inter-latin-700-normal.woff2',
  '/favicon.svg',
  '/images/icons/icon-192.png',
  '/images/icons/badge-96.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Never intercept or cache API calls, private /editor, or dynamic event detail pages (21+ gate safety)
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/editor') ||
    url.pathname.startsWith('/admin') ||
    url.pathname.startsWith('/events/')
  ) {
    return
  }

  // Static fonts and icons: cache-first
  if (url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/images/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(CACHE_NAME).then((c) => c.put(req, copy))
            }
            return res
          })
      )
    )
    return
  }

  // HTML navigations: network-first with friendly offline fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(
        () =>
          new Response(
            '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — The Independence Sentinel</title><style>body{margin:0;padding:40px 20px;background:#f4ede0;color:#181512;font-family:Georgia,serif;text-align:center}.card{max-width:440px;margin:40px auto;padding:28px;background:#fbf7ef;border:2px solid #181512}a{color:#785a24;font-family:sans-serif;font-weight:700}</style></head><body><div class="card"><h1>You are offline</h1><p>Reconnect to the internet to load the latest events from The Independence Sentinel.</p><p><a href="/">Try again</a></p></div></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          )
      )
    )
  }
})

self.addEventListener('push', (event) => {
  let data = {
    title: 'The Independence Sentinel',
    body: 'New local events are up on The Independence Sentinel.',
    url: '/events',
    tag: 'sentinel-update',
  }

  if (event.data) {
    try {
      const parsed = event.data.json()
      data = Object.assign(data, parsed || {})
    } catch (_err) {
      const text = event.data.text()
      if (text) data.body = text
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/images/icons/icon-192.png',
      badge: '/images/icons/badge-96.png',
      tag: data.tag || 'sentinel-update',
      renotify: true,
      data: { url: data.url || '/' },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawUrl = (event.notification.data && event.notification.data.url) || '/'
  const targetUrl = new URL(rawUrl, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url === targetUrl && 'focus' in client) {
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
    })
  )
})
