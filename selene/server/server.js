/**
 * Selene 开通服务
 *
 * 跑法：
 *   ADMIN_KEY=自己设一串密码 node server.js
 *   可选环境变量：
 *     PORT     默认 8080
 *     PRICE    默认 6
 *     DATA     数据目录，默认 ./data
 *
 * 接口：
 *   POST /api/order        {deviceId, note}  -> 建单，返回 orderId
 *   GET  /api/order?id=    -> {status:'pending'|'paid', code, expireAt}
 *   GET  /admin?key=       -> 管理页（手机浏览器打开，看到账的单一键发码）
 *   POST /api/confirm      {orderId, key}    -> 发码
 *   GET  /healthz          -> ok
 *
 * 卡密和 App 里那套算法一致：20 bit 序号 + 80 bit HMAC，一张 30 天。
 */

const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const PORT = Number(process.env.PORT || 8080)
const PRICE = String(process.env.PRICE || '6')
const DATA = process.env.DATA || path.join(__dirname, 'data')
let ADMIN_KEY = process.env.ADMIN_KEY || ''

if (!ADMIN_KEY) {
  ADMIN_KEY = crypto.randomBytes(6).toString('hex')
  console.log('')
  console.log('  没设 ADMIN_KEY，这次临时用：' + ADMIN_KEY)
  console.log('  正式跑的时候请加上 ADMIN_KEY=你的一串密码')
  console.log('')
}

fs.mkdirSync(DATA, { recursive: true })

const ORDERS_FILE = path.join(DATA, 'orders.json')
const COUNTER_FILE = path.join(DATA, 'counter.json')

// ---------- 卡密 ----------
const S1 = '7d1c4e93b5a20f68'
const S2 = 'c0e37a94d12b58f6'
const SECRET = Buffer.from(S1 + S2, 'hex')
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const SEQ_BITS = 20
const SIG_BYTES = 10
const DAYS = 30

function bitsToB32(bits) {
  let out = ''
  for (let i = 0; i < bits.length; i += 5) {
    let v = 0
    for (let j = 0; j < 5; j++) v = (v << 1) | (bits[i + j] || 0)
    out += B32[v]
  }
  return out
}

function makeCode(seq) {
  const sig = crypto.createHmac('sha256', SECRET).update(`B|${seq}`, 'utf8').digest()
  const bits = []
  for (let j = SEQ_BITS - 1; j >= 0; j--) bits.push((seq >> j) & 1)
  for (const b of sig.subarray(0, SIG_BYTES)) for (let j = 7; j >= 0; j--) bits.push((b >> j) & 1)
  return bitsToB32(bits).replace(/(.{4})(?=.)/g, '$1-')
}

// ---------- 存储 ----------
let orders = {}
let counter = { next: 1 }

try {
  orders = JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8'))
} catch (e) {}
try {
  counter = JSON.parse(fs.readFileSync(COUNTER_FILE, 'utf8'))
} catch (e) {}

function persist() {
  try {
    fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders))
    fs.writeFileSync(COUNTER_FILE, JSON.stringify(counter))
  } catch (e) {
    console.error('写盘失败', e.message)
  }
}

function nextSeq() {
  const n = counter.next
  counter.next = n + 1
  return n
}

// ---------- 工具 ----------
function json(res, code, body) {
  const s = JSON.stringify(body)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Cache-Control': 'no-store'
  })
  res.end(s)
}

function html(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = ''
    req.on('data', (c) => {
      buf += c
      if (buf.length > 1e6) req.destroy()
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(buf || '{}'))
      } catch (e) {
        resolve({})
      }
    })
  })
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}

// ---------- 管理页 ----------
function adminPage(key) {
  const list = Object.values(orders)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 120)
  const pending = list.filter((o) => o.status === 'pending').length
  const paid = Object.values(orders).filter((o) => o.status === 'paid').length

  const rows = list.map((o) => {
    const when = new Date(o.createdAt)
    const t = `${when.getMonth() + 1}/${when.getDate()} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
    const isPending = o.status === 'pending'
    return `<div class="row ${isPending ? 'pending' : 'done'}">
      <div class="left">
        <div class="id">${esc(o.id)}</div>
        <div class="meta">${t} · ${esc(o.deviceId || '无编号')} · ${esc(o.note || '')}</div>
        ${o.code ? `<div class="code">${esc(o.code)}</div>` : ''}
      </div>
      <div class="right">
        ${isPending
          ? `<button onclick="confirmOrder('${esc(o.id)}',this)">已收款</button>`
          : `<span class="tag">已发</span>`}
      </div>
    </div>`
  }).join('')

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>开通管理</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:#0d0f14;color:#eef1f6;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;padding:20px 14px 40px}
h1{font-size:17px;margin:0 0 4px;font-weight:600}
.sub{font-size:11px;color:#8e95a5;margin-bottom:18px}
.stats{display:flex;gap:8px;margin-bottom:16px}
.stat{flex:1;background:#171a22;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:12px;text-align:center}
.stat b{display:block;font-size:20px;margin-bottom:2px}
.stat span{font-size:10px;color:#8e95a5}
.row{display:flex;gap:10px;align-items:center;background:#171a22;border:1px solid rgba(255,255,255,.07);border-radius:13px;padding:12px;margin-bottom:8px}
.row.pending{border-color:rgba(255,196,120,.35)}
.row.done{opacity:.55}
.left{flex:1;min-width:0}
.id{font-size:10px;color:#8e95a5;letter-spacing:.06em}
.meta{font-size:11px;margin-top:3px;word-break:break-all}
.code{font-size:12px;margin-top:5px;letter-spacing:.06em;color:#a9c4e2;font-variant-numeric:tabular-nums}
.right{flex:none}
button{background:linear-gradient(135deg,#c3d2e4,#8ea5bf);color:#141a24;border:none;border-radius:10px;padding:9px 13px;font-size:12px;font-weight:600}
button:disabled{opacity:.5}
.tag{font-size:10px;color:#8e95a5}
.empty{text-align:center;color:#8e95a5;font-size:12px;padding:36px 0}
</style></head><body>
<h1>开通管理</h1>
<div class="sub">看到账提醒了就来这里点一下，用户那边会自动开通</div>
<div class="stats">
  <div class="stat"><b>${pending}</b><span>待确认</span></div>
  <div class="stat"><b>${paid}</b><span>已开通</span></div>
</div>
<div id="list">${rows || '<div class="empty">还没有人下单</div>'}</div>
<script>
async function confirmOrder(id, btn){
  if(!confirm('确认收到 '+${JSON.stringify(PRICE)}+' 元了吗？')) return
  btn.disabled = true; btn.textContent = '处理中'
  try{
    const r = await fetch('/api/confirm',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({orderId:id, key:${JSON.stringify(key)}})
    })
    const j = await r.json()
    if(j.ok){ location.reload() }
    else { alert(j.error || '失败'); btn.disabled=false; btn.textContent='已收款' }
  }catch(e){ alert('网络不通'); btn.disabled=false; btn.textContent='已收款' }
}
setTimeout(()=>location.reload(), 20000)
</script></body></html>`
}

// ---------- 服务 ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Max-Age': '86400'
    })
    return res.end()
  }

  if (url.pathname === '/healthz') return json(res, 200, { ok: true, price: PRICE })

  // 建单
  if (url.pathname === '/api/order' && req.method === 'POST') {
    const body = await readBody(req)
    const deviceId = String(body.deviceId || '').slice(0, 32)
    const note = String(body.note || '').slice(0, 100)
    const id = crypto.randomBytes(4).toString('hex').toUpperCase()
    orders[id] = {
      id,
      deviceId,
      note,
      status: 'pending',
      code: '',
      price: PRICE,
      createdAt: Date.now(),
      paidAt: 0
    }
    persist()
    console.log(`[新单] ${id} 设备 ${deviceId || '-'}`)
    return json(res, 200, { ok: true, orderId: id, price: PRICE })
  }

  // 查单
  if (url.pathname === '/api/order' && req.method === 'GET') {
    const id = String(url.searchParams.get('id') || '').toUpperCase()
    const o = orders[id]
    if (!o) return json(res, 404, { ok: false, error: '没有这个单' })
    if (o.status === 'paid') {
      return json(res, 200, { ok: true, status: 'paid', code: o.code, price: o.price })
    }
    return json(res, 200, { ok: true, status: 'pending', price: o.price })
  }

  // 确认收款并发码
  if (url.pathname === '/api/confirm' && req.method === 'POST') {
    const body = await readBody(req)
    if (String(body.key || '') !== ADMIN_KEY) return json(res, 403, { ok: false, error: '密码不对' })
    const o = orders[String(body.orderId || '').toUpperCase()]
    if (!o) return json(res, 404, { ok: false, error: '没有这个单' })
    if (o.status === 'paid') return json(res, 200, { ok: true, code: o.code })
    o.code = makeCode(nextSeq())
    o.status = 'paid'
    o.paidAt = Date.now()
    persist()
    console.log(`[发卡] ${o.id} -> ${o.code}`)
    return json(res, 200, { ok: true, code: o.code })
  }

  if (url.pathname === '/admin') {
    if (url.searchParams.get('key') !== ADMIN_KEY) return html(res, 403, '<h3>密码不对</h3>')
    return html(res, 200, adminPage(ADMIN_KEY))
  }

  json(res, 404, { ok: false, error: 'not found' })
})

server.listen(PORT, () => {
  console.log('')
  console.log('  Selene 开通服务已启动')
  console.log('  端口 ' + PORT + ' · 单价 ' + PRICE + ' 元 / 30 天')
  console.log('  管理页 http://本机IP:' + PORT + '/admin?key=' + ADMIN_KEY)
  console.log('')
})