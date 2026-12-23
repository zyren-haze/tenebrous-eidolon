/* 默认版（中文）专用：分块备份的「导入」端。
   App 原生按块把 zip 里的内容喂进来，这边只留当前这一个文件，不会把内存撑爆。
   导出端在 bundle 里已经换成同一套分块写法。 */
(function () {
  const DB_NAME = 'selene-db'
  const STORE = 'kv'
  const MEDIA = 'media'

  function openDB() {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open(DB_NAME, 2)
      req.onupgradeneeded = function () {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
        if (!db.objectStoreNames.contains(MEDIA)) db.createObjectStore(MEDIA)
      }
      req.onsuccess = function () { resolve(req.result) }
      req.onerror = function () { reject(req.error) }
    })
  }

  function kvPut(db, store, value, key) {
    return new Promise(function (resolve, reject) {
      const t = db.transaction(store, 'readwrite')
      t.objectStore(store).put(value, key)
      t.oncomplete = function () { resolve(true) }
      t.onerror = function () { reject(t.error) }
    })
  }

  function kvClear(db, store) {
    return new Promise(function (resolve) {
      const t = db.transaction(store, 'readwrite')
      t.objectStore(store).clear()
      t.oncomplete = function () { resolve(true) }
      t.onerror = function () { resolve(false) }
    })
  }

  function b64ToU8(b64) {
    const bin = atob(b64)
    const u = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    return u
  }

  function b64ToText(b64) {
    const bin = atob(String(b64 || '').replace(/\s/g, ''))
    const u = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    return new TextDecoder('utf-8').decode(u)
  }

  /* 页面上没有现成的 toast 接口，自己做一个，样式跟着页面走 */
  function tip(text) {
    try {
      let el = document.getElementById('selene-bk-tip')
      if (!el) {
        el = document.createElement('div')
        el.id = 'selene-bk-tip'
        el.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);max-width:80%;' +
          'padding:10px 16px;border-radius:12px;background:rgba(30,30,34,.88);color:#fff;font-size:14px;' +
          'line-height:1.5;z-index:99999;text-align:center;transition:opacity .25s;'
        document.body.appendChild(el)
      }
      el.textContent = text
      el.style.opacity = '1'
      clearTimeout(el.__timer)
      el.__timer = setTimeout(function () { el.style.opacity = '0' }, 3200)
    } catch (e) {}
  }

  let job = null

  function getJob() {
    if (!job) job = { state: null, pending: {}, chain: Promise.resolve(), cleared: false }
    return job
  }

  window.__seleneBackupDone = function (ok) {
    if (!ok) tip('没存成，再试一次')
  }

  window.__seleneBackupState = function (b64) {
    const it = getJob()
    try { it.state = JSON.parse(b64ToText(b64)) } catch (e) { it.state = null }
    tip('正在读备份…')
    if (!it.cleared) {
      it.cleared = true
      it.chain = it.chain.then(async function () {
        try {
          const db = await openDB()
          await kvClear(db, MEDIA)
        } catch (e) {}
      })
    }
  }

  window.__seleneBackupMediaChunk = function (key, mime, b64, last) {
    const it = getJob()
    if (!key) return
    let slot = it.pending[key]
    if (!slot) { slot = { parts: [], type: mime || '' }; it.pending[key] = slot }
    if (b64) {
      try { slot.parts.push(b64ToU8(b64)) } catch (e) {}
    }
    if (last) {
      const parts = slot.parts
      const type = slot.type
      delete it.pending[key]
      it.chain = it.chain.then(async function () {
        try {
          const db = await openDB()
          await kvPut(db, MEDIA, new Blob(parts, { type: type || 'application/octet-stream' }), key)
        } catch (e) {}
      })
    }
  }

  window.__seleneBackupImportDone = function (ok) {
    const it = getJob()
    it.chain.then(async function () {
      if (!ok || !it.state || !it.state.state) {
        tip(ok ? '备份里没有内容' : '导入失败，文件可能坏了')
        return
      }
      try {
        const db = await openDB()
        await kvPut(db, STORE, JSON.stringify(it.state.state), 'state')
        if (it.state.state.daily) await kvPut(db, STORE, JSON.stringify(it.state.state.daily), 'daily')
        tip('导入完成，马上重启一下')
        setTimeout(function () { location.reload() }, 900)
      } catch (e) {
        tip('导入失败：写不进去')
      }
    })
    job = null
  }
})();
