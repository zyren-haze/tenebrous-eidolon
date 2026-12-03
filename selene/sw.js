const CACHE = 'selene-v15'
self.addEventListener('install', e => {
  self.skipWaiting()
})
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return
  const url = new URL(e.request.url)
  if (url.origin !== location.origin) return
  // 页面导航永远先走网络，断网才回缓存；避免更新后还看到旧页面
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request, { cache: 'no-cache' })
        .then(resp => {
          const copy = resp.clone()
          caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {})
          return resp
        })
        .catch(() => caches.match('./index.html'))
    )
    return
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).then(resp => {
      const copy = resp.clone()
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {})
      return resp
    }))
  )
})
