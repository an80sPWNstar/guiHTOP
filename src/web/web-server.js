// Read-only HTTP server the desktop app embeds so a LAN browser can view the
// dashboard. It serves the renderer's static files, the api functions as JSON,
// and live data as Server-Sent Events. No route changes anything.

const http = require('http')
const fs = require('fs')
const net = require('net')
const path = require('path')

const MAX_CLIENTS = 16
const MAX_CONNECTIONS = 128
const HEARTBEAT_MS = 20000
const HEARTBEAT_LINE = ': hb\n\n'
const SSE_RETRY_MS = 3000
// A stalled phone must not grow memory without bound; past this it is dropped.
const MAX_BUFFERED_BYTES = 1024 * 1024
const DEFAULT_BIND = '0.0.0.0'
const INDEX_PATH = '/renderer/index.html'
const STATIC_DIRS = ['renderer', 'styles', 'assets']
const LOCAL_SUFFIXES = ['local', 'lan', 'home', 'internal', 'localdomain', 'home.arpa']
const HOST_REFUSED = 'forbidden: open this page by IP address or by this machine\'s name\n'

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
])

// Pure. With no password, refusing unknown Host names blocks DNS rebinding.
function hostAllowed(hostHeader, hostname) {
  if (!hostHeader) return false
  const host = stripPort(hostHeader.toLowerCase())
  if (!host) return false
  if (net.isIP(host) || host === 'localhost') return true
  const self = String(hostname || '').toLowerCase()
  if (!self) return false
  // Not any "<hostname>.<anything>": that would admit hostname.evil.com, which an
  // attacker can register. Only suffixes that never resolve on the public internet.
  return host === self || LOCAL_SUFFIXES.some(suffix => host === `${self}.${suffix}`)
}

// Bracketed IPv6 ("[::1]:17582") keeps its address; anything else loses ":port".
function stripPort(hostHeader) {
  if (hostHeader.startsWith('[')) {
    const end = hostHeader.indexOf(']')
    return end < 0 ? '' : hostHeader.slice(1, end)
  }
  const colon = hostHeader.indexOf(':')
  return colon < 0 ? hostHeader : hostHeader.slice(0, colon)
}

// Pure. One SSE event. JSON.stringify never emits a raw newline, so data is one line.
function frame(channel, payload) {
  return `event: ${channel}\ndata: ${JSON.stringify(payload === undefined ? null : payload)}\n\n`
}

function messageOf(err) {
  return (err && err.message) || String(err)
}

function sendText(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  })
  res.end(body)
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Content-Length': 0 })
  res.end()
}

function isStaticPath(pathname) {
  return STATIC_DIRS.some(dir => pathname.startsWith(`/${dir}/`))
}

function serveStatic(req, res, pathname, root) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return sendText(res, 400, 'bad request\n')
  }
  // A colon is a drive letter or an NTFS stream name on Windows; no served file has one.
  if (/[\0\\:]/.test(decoded)) return sendText(res, 400, 'bad request\n')

  // Containment: the resolved file must stay inside the top directory it was requested from.
  const topDir = path.join(root, pathname.split('/')[1])
  const full = path.join(root, decoded)
  if (!full.startsWith(topDir + path.sep)) return sendText(res, 403, 'forbidden\n')

  const type = MIME.get(path.extname(full).toLowerCase())
  if (!type) return sendText(res, 404, 'not found\n')

  // fs.stat and createReadStream only: the packaged app reads these through Electron's asar-aware fs.
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return sendText(res, 404, 'not found\n')
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    })
    if (req.method === 'HEAD') return res.end()
    const stream = fs.createReadStream(full)
    stream.on('error', () => res.destroy())
    stream.pipe(res)
  })
}

function serveApi(res, name, api, log) {
  const known = Object.prototype.hasOwnProperty.call(api, name) && typeof api[name] === 'function'
  if (!known) return sendText(res, 404, 'not found\n')
  let body
  try {
    const value = api[name]()
    // Inside the guard: a value JSON cannot hold (a cycle, a BigInt) must be a 500, not an uncaught throw.
    body = JSON.stringify(value === undefined ? null : value)
  } catch (err) {
    log(`api ${name} failed: ${messageOf(err)}`)
    return sendText(res, 500, 'internal error\n')
  }
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

// heartbeatMs and maxConnections are options only so a test need not wait 20 seconds or open 129 sockets.
function createWebServer({
  root, hostname, api = {}, getSnapshot = () => [], log = () => {},
  heartbeatMs = HEARTBEAT_MS, maxConnections = MAX_CONNECTIONS,
}) {
  const clients = new Set()
  let server = null
  let port = null
  let error = null
  let heartbeat = null

  function safeFrame(channel, payload) {
    try {
      return frame(channel, payload)
    } catch (err) {
      log(`cannot frame ${channel}: ${messageOf(err)}`)
      return null
    }
  }

  function snapshotText() {
    try {
      const pairs = getSnapshot()
      if (!Array.isArray(pairs)) return ''
      return pairs.map(([channel, payload]) => safeFrame(channel, payload) || '').join('')
    } catch (err) {
      log(`snapshot failed: ${messageOf(err)}`)
      return ''
    }
  }

  // Write to one client, dropping it if it has stopped reading.
  function sendTo(res, text) {
    if (res.destroyed || res.writableEnded) {
      clients.delete(res)
      return
    }
    res.write(text)
    if (res.writableLength > MAX_BUFFERED_BYTES) {
      clients.delete(res)
      res.destroy()
    }
  }

  function openEvents(req, res) {
    if (clients.size >= MAX_CLIENTS) return sendText(res, 503, 'too many event streams\n')
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    })
    if (req.method === 'HEAD') return res.end()
    // res 'close' is the disconnect signal: req 'close' fires once the GET body is read, not when the client leaves.
    clients.add(res)
    res.on('close', () => clients.delete(res))
    res.on('error', () => clients.delete(res))
    sendTo(res, `retry: ${SSE_RETRY_MS}\n\n${snapshotText()}`)
  }

  function handle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'method not allowed\n', { Allow: 'GET, HEAD' })
    }
    if (!hostAllowed(req.headers.host, hostname)) return sendText(res, 403, HOST_REFUSED)

    let pathname
    try {
      pathname = new URL(req.url, 'http://x').pathname
    } catch {
      return sendText(res, 400, 'bad request\n')
    }
    if (pathname === '/') return redirect(res, INDEX_PATH)
    if (pathname === '/events') return openEvents(req, res)
    if (pathname.startsWith('/api/')) return serveApi(res, pathname.slice('/api/'.length), api, log)
    if (isStaticPath(pathname)) return serveStatic(req, res, pathname, root)
    return sendText(res, 404, 'not found\n')
  }

  async function listen({ port: wanted = 0, bind = DEFAULT_BIND } = {}) {
    const s = http.createServer(handle)
    // The stream cap only counts /events; this bounds every other socket a LAN client can hold open.
    s.maxConnections = maxConnections
    s.on('clientError', (err, socket) => socket.destroy())
    try {
      const actual = await new Promise((resolve, reject) => {
        s.once('error', reject)
        s.listen(wanted, bind, () => {
          s.removeListener('error', reject)
          resolve(s.address().port)
        })
      })
      s.on('error', (err) => log(`web server error: ${messageOf(err)}`))
      server = s
      port = actual
      error = null
      heartbeat = setInterval(() => clients.forEach(res => sendTo(res, HEARTBEAT_LINE)), heartbeatMs)
      heartbeat.unref()
      return { ok: true, port }
    } catch (err) {
      error = messageOf(err)
      return { ok: false, error }
    }
  }

  // start() and stop() run one at a time, in the order they were called. A stop
  // that lands while a start is still binding waits for it, and a start that
  // lands behind that stop really starts again instead of sharing the first bind.
  let queue = Promise.resolve()

  function enqueue(task) {
    const run = queue.then(task)
    queue = run.catch(() => {})
    return run
  }

  function start(opts = {}) {
    return enqueue(() => (server ? { ok: true, port } : listen(opts)))
  }

  function stop() {
    return enqueue(closeServer)
  }

  async function closeServer() {
    const s = server
    if (!s) return
    server = null
    port = null
    clearInterval(heartbeat)
    heartbeat = null
    clients.forEach(res => res.end())
    clients.clear()
    await new Promise((resolve) => {
      s.close(() => resolve())
      if (typeof s.closeAllConnections === 'function') s.closeAllConnections()
    })
  }

  function publish(channel, payload) {
    if (!server || clients.size === 0) return
    const text = safeFrame(channel, payload)
    if (text === null) return
    for (const res of [...clients]) sendTo(res, text)
  }

  function status() {
    return { running: server !== null, port, clients: clients.size, error }
  }

  return { start, stop, publish, status }
}

module.exports = { createWebServer, hostAllowed, frame }
