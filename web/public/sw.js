// Service Worker von My Bot: macht die Web-App installierbar, hält die Oberfläche offline bereit und zeigt Push-Hinweise an.
// Daten (API): immer frisch vom Server. Nur wenn das Netz fehlt, zeigt die App den zuletzt geladenen Stand der Chats,
// damit sie offline nicht leer ist (gelöscht beim Abmelden, siehe api.logout).
const CACHE = 'mybot-shell-v1'
const DATA = 'mybot-data-v1'
/** Was offline lesbar bleibt: Liste, Bots, Einstellungen, Chats (ohne Live-Strom), Heute, Routinen */
const OFFLINE_API = /^\/api\/(session|conversations|bots|settings|sections|providers|today|routines|chats\/[\w-]+)$/

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/'])).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) {
    if (!OFFLINE_API.test(url.pathname)) return
    // Erst das Netz; klappt das nicht, der zuletzt gemerkte Stand (Chats ohne Abfrage-Teil, damit jeder Ausschnitt passt)
    const key = url.pathname.startsWith('/api/chats/') ? url.origin + url.pathname : request.url
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(DATA).then((cache) => cache.put(key, copy))
          }
          return response
        })
        .catch(() => caches.open(DATA).then((cache) => cache.match(key)).then((cached) => cached || Response.error())),
    )
    return
  }

  // Seitenaufrufe: immer frisch laden, bei fehlender Verbindung die zuletzt gesehene Oberfläche zeigen
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put('/', copy))
          return response
        })
        .catch(() => caches.match('/')),
    )
    return
  }

  // Dateien mit Hash im Namen (JS, CSS) ändern sich nie: erst aus dem Zwischenspeicher, sonst laden und merken
  if (url.pathname.startsWith('/assets/') || /\.(png|webmanifest)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(CACHE).then((cache) => cache.put(request, copy))
            }
            return response
          }),
      ),
    )
  }
})

// Push-Hinweise vom Server: { title, body, chatId, approvalMessageId? }
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'My Bot', body: event.data ? event.data.text() : '' }
  }
  const tag = data.approvalMessageId || data.chatId || undefined
  // Zahl am App-Symbol (ungelesene Chats), wo das Gerät es kann (iPhone ab iOS 16.4 als Web-App)
  if (typeof data.badge === 'number' && self.navigator.setAppBadge) {
    ;(data.badge > 0 ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {})
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'My Bot', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag,
      // Ein neuer Hinweis im selben Chat ersetzt den alten, soll aber trotzdem wieder Ton und Banner auslösen
      // (ohne „renotify“ wurde er still ausgetauscht und wirkte wie verloren).
      renotify: !!tag,
      data: { chatId: data.chatId || null },
    }),
  )
})

// Browser/iOS hat die Push-Anmeldung erneuert: neue Anmeldung beim Server eintragen, alte austragen.
self.addEventListener('pushsubscriptionchange', (event) => {
  const post = (path, body) =>
    fetch(path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription
      let sub = event.newSubscription
      if (!sub) {
        const key = old && old.options.applicationServerKey ? old.options.applicationServerKey : (await (await fetch('/api/push/key', { credentials: 'include' })).json()).key
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      }
      await post('/api/push/subscribe', { subscription: sub.toJSON() })
      if (old && old.endpoint !== sub.endpoint) await post('/api/push/unsubscribe', { endpoint: old.endpoint })
    })().catch(() => {}),
  )
})

// Klick auf einen Hinweis: App öffnen (oder nach vorne holen) und den Chat zeigen
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const chatId = event.notification.data && event.notification.data.chatId
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows[0]
      if (open) {
        open.postMessage({ type: 'open-chat', chatId })
        return open.focus()
      }
      return self.clients.openWindow(chatId ? `/?chat=${encodeURIComponent(chatId)}` : '/')
    }),
  )
})
