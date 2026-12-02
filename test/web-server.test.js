// Web server: Host check, SSE framing, static routes, api routes and lifecycle.
// Real HTTP on 127.0.0.1 against the repo root.

const fs = require('fs')
const http = require('http')
const net = require('net')
const os = require('os')
const path = require('path')
const { createWebServer, hostAllowed, frame } = require('../src/web/web-server')

const ROOT = path.join(__dirname, '..')
const HOSTNAME = 'myhost'
const SNAPSHOT = [['gpu-data', { a: 1 }], ['claude-usage', { pct: 5 }]]
const WAIT_MS = 2000
const POLL_MS = 10
const CAP = 16

let pass = 0, fail = 0
function ok(label, cond) {
  if (cond) pass++
  else { fail++; console.log(`  FAIL ${label}`) }
}
function eq(label, actual, expected) {
  ok(`${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`, actual === expected)
}

// Raw request: `target` is sent literally, so ".." and %2e survive to the server.
function request(port, { method = 'GET', target, host, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      agent: false, // a fresh socket per request, so "new connection" means what it says
      method,
      path: target,
      headers: { Host: host === undefined ? `127.0.0.1:${port}` : host, ...headers },
    }, (res) => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        const raw = Buffer.concat(chunks)
        resolve({ status: res.statusCode, headers: res.headers, raw, body: raw.toString('utf8') })
      })
    })
    req.on('error', reject)
    req.end()
  })
}

// Opens an SSE stream and resolves on response headers; `text` accumulates the body.
function openSse(port, target = '/events') {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: target, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      const sse = { req, res, text: '' }
      res.setEncoding('utf8')
      res.on('data', (c) => { sse.text += c })
      resolve(sse)
    })
    req.on('error', reject)
  })
}

// Raw TCP connect: resolves the error code, or 'connected'. The socket is destroyed either way.
function tcpConnect(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port })
    sock.once('connect', () => { sock.destroy(); resolve('connected') })
    sock.once('error', err => resolve(err.code))
  })
}

async function waitUntil(cond) {
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    if (cond()) return true
    await new Promise(r => setTimeout(r, POLL_MS))
  }
  return cond()
}

// First file under dirs whose extension passes `match`, as a path relative to ROOT.
function findFile(dirs, match) {
  for (const dir of dirs) {
    const stack = [path.join(ROOT, dir)]
    while (stack.length) {
      const current = stack.pop()
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name)
        if (entry.isDirectory()) stack.push(full)
        else if (match(path.extname(entry.name).toLowerCase())) return path.relative(ROOT, full).split(path.sep).join('/')
      }
    }
  }
  return null
}

const API = {
  hosts: () => [{ label: 'box-a', host: '192.0.2.10' }],
  boom: () => { throw new Error('secret stack detail') },
}

// ---- tests ------------------------------------------------------------------

async function main() {
  // hostAllowed
  for (const h of ['192.0.2.10:17592', '127.0.0.1', '[::1]:17592', 'localhost:1', 'myhost', 'MYHOST.lan:17592', 'myhost.local', 'myhost.home.arpa:17592']) {
    ok(`hostAllowed accepts ${h}`, hostAllowed(h, HOSTNAME) === true)
  }
  for (const h of ['evil.example.com', 'myhostx.evil.com', 'myhost.evil.com', 'myhost.com:17592', 'myhost.lan.evil.com', '', undefined]) {
    ok(`hostAllowed refuses ${JSON.stringify(h)}`, hostAllowed(h, HOSTNAME) === false)
  }

  // frame
  eq('frame formats one event', frame('gpu-data', { a: 1 }), 'event: gpu-data\ndata: {"a":1}\n\n')

  // Lifecycle before start
  const idle = createWebServer({ root: ROOT, hostname: HOSTNAME })
  ok('publish before start does not throw', (() => { try { idle.publish('x', {}); return true } catch { return false } })())
  eq('status before start', JSON.stringify(idle.status()), JSON.stringify({ running: false, port: null, clients: 0, error: null }))

  const ws = createWebServer({
    root: ROOT,
    hostname: HOSTNAME,
    api: API,
    getSnapshot: () => SNAPSHOT,
    log: () => {},
  })
  const started = await ws.start({ port: 0, bind: '127.0.0.1' })
  ok('start resolves ok with a real port', started.ok === true && started.port > 0)
  const { port } = started
  const again = await ws.start({ port: 0, bind: '127.0.0.1' })
  eq('second start returns the same port', again.port, port)

  // Root redirect and static files
  const root = await request(port, { target: '/' })
  eq('/ status', root.status, 302)
  eq('/ redirects to index', root.headers.location, '/renderer/index.html')

  const index = await request(port, { target: '/renderer/index.html' })
  eq('index status', index.status, 200)
  ok('index is text/html', /^text\/html/.test(index.headers['content-type']))
  ok('index has title', index.body.includes('<title>guiHTOP</title>'))
  eq('index nosniff', index.headers['x-content-type-options'], 'nosniff')
  ok('no CORS header', index.headers['access-control-allow-origin'] === undefined)

  const css = await request(port, { target: '/styles/main.css' })
  eq('main.css status', css.status, 200)
  ok('main.css is text/css', /^text\/css/.test(css.headers['content-type']))

  const fontRel = findFile(['assets'], ext => ext === '.woff2' || ext === '.ttf')
  ok('a font exists under assets', fontRel !== null)
  if (fontRel) {
    const size = fs.statSync(path.join(ROOT, fontRel)).size
    const font = await request(port, { target: `/${fontRel}` })
    eq('font status', font.status, 200)
    ok('font MIME', ['font/woff2', 'font/ttf'].includes(font.headers['content-type']))
    eq('font Content-Length matches file', Number(font.headers['content-length']), size)
    eq('font body length matches file', font.raw.length, size)
  }

  const head = await request(port, { method: 'HEAD', target: '/styles/main.css' })
  eq('HEAD status', head.status, 200)
  eq('HEAD body is empty', head.raw.length, 0)
  ok('HEAD keeps Content-Length', Number(head.headers['content-length']) > 0)

  // Never served
  for (const target of ['/main.js', '/package.json', '/preload.js', '/src/collectors/ssh.js', '/node_modules/ssh2/package.json']) {
    eq(`${target} is never served`, (await request(port, { target })).status, 404)
  }

  // Traversal
  const traversal = [
    '/renderer/../package.json',
    '/renderer/..%2fpackage.json',
    '/renderer/renderer.js::$DATA',
    '/renderer/renderer.js%3a%3a$DATA',
    '/renderer/C:%2fWindows%2fwin.ini',
    '/renderer/%2e%2e/package.json',
    '/renderer/..%5cpackage.json',
    '/styles/../../package.json',
    '/renderer/%00',
    '/renderer/%zz',
  ]
  for (const target of traversal) {
    const r = await request(port, { target })
    ok(`traversal ${target} refused (got ${r.status})`, [400, 403, 404].includes(r.status) && !r.body.includes('"name": "guihtop"'))
  }

  // Traversal: exact status per case, not just "not 200"
  const exactTraversal = [
    ['/renderer/..%2fmain.js', 403],
    // The URL parser collapses a percent-encoded "..", so the server sees /main.js, which is not a served path.
    ['/renderer/%2e%2e/main.js', 404],
    ['/renderer/..%2f..%2fpackage.json', 403],
    ['/styles/..%2fsrc%2fweb%2fweb-server.js', 403],
    ['/renderer/..%5cmain.js', 400],
    ['/renderer/c%3a%5cwindows%5cwin.ini', 400],
    ['/renderer/index.html%00.png', 400],
    ['/renderer/%zz', 400],
  ]
  for (const [target, want] of exactTraversal) {
    eq(`traversal ${target} is ${want}`, (await request(port, { target })).status, want)
  }

  // Directories and unlisted extensions
  eq('/renderer/ is 404', (await request(port, { target: '/renderer/' })).status, 404)
  eq('/renderer/widgets is 404', (await request(port, { target: '/renderer/widgets' })).status, 404)
  eq('missing .bak is 404', (await request(port, { target: '/renderer/index.html.bak' })).status, 404)

  // Unlisted extensions against a real temp root: only MIME-listed extensions are served
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-server-test-'))
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }))
  fs.mkdirSync(path.join(tmp, 'renderer'))
  fs.writeFileSync(path.join(tmp, 'renderer', 'ok.html'), '<!doctype html><title>ok</title>')
  fs.writeFileSync(path.join(tmp, 'renderer', 'notes.txt'), 'notes')
  fs.writeFileSync(path.join(tmp, 'renderer', 'data.md'), '# data')
  fs.writeFileSync(path.join(tmp, 'renderer', 'noext'), 'no extension')
  const tmpSrv = createWebServer({ root: tmp, hostname: HOSTNAME, log: () => {} })
  const tmpPort = (await tmpSrv.start({ port: 0, bind: '127.0.0.1' })).port
  const tmpHtml = await request(tmpPort, { target: '/renderer/ok.html' })
  eq('listed .html in temp root is 200', tmpHtml.status, 200)
  ok('listed .html in temp root is text/html', /^text\/html/.test(tmpHtml.headers['content-type']))
  for (const target of ['/renderer/notes.txt', '/renderer/data.md', '/renderer/noext', '/renderer/']) {
    eq(`${target} in temp root is 404`, (await request(tmpPort, { target })).status, 404)
  }
  await tmpSrv.stop()
  fs.rmSync(tmp, { recursive: true, force: true })

  // Methods
  for (const method of ['POST', 'PUT', 'DELETE']) {
    for (const target of ['/api/hosts', '/renderer/index.html']) {
      const r = await request(port, { method, target })
      eq(`${method} ${target} is 405`, r.status, 405)
      eq(`${method} ${target} Allow header`, r.headers.allow, 'GET, HEAD')
    }
  }

  // Host header enforcement
  for (const target of ['/renderer/index.html', '/events', '/api/hosts']) {
    eq(`evil Host on ${target} is 403`, (await request(port, { target, host: 'evil.example.com' })).status, 403)
  }

  // api routes
  const hosts = await request(port, { target: '/api/hosts' })
  eq('/api/hosts status', hosts.status, 200)
  ok('/api/hosts is JSON', /^application\/json/.test(hosts.headers['content-type']))
  eq('/api/hosts body is the function result', JSON.stringify(JSON.parse(hosts.body)), JSON.stringify(API.hosts()))
  eq('/api/nope is 404', (await request(port, { target: '/api/nope' })).status, 404)
  eq('/api/hasOwnProperty is 404', (await request(port, { target: '/api/hasOwnProperty' })).status, 404)
  eq('/api/constructor is 404', (await request(port, { target: '/api/constructor' })).status, 404)
  const boom = await request(port, { target: '/api/boom' })
  eq('throwing api is 500', boom.status, 500)
  ok('throwing api leaks no detail', !boom.body.includes('secret'))

  // SSE: snapshot, publish, client tracking
  const sse = await openSse(port)
  eq('/events status', sse.res.statusCode, 200)
  ok('/events is text/event-stream', /^text\/event-stream/.test(sse.res.headers['content-type']))
  eq('/events no-store', sse.res.headers['cache-control'], 'no-store')
  eq('/events X-Accel-Buffering', sse.res.headers['x-accel-buffering'], 'no')
  const expectedSnapshot = `retry: 3000\n\n${frame('gpu-data', { a: 1 })}${frame('claude-usage', { pct: 5 })}`
  await waitUntil(() => sse.text.length >= expectedSnapshot.length)
  eq('snapshot arrives in order', sse.text.slice(0, expectedSnapshot.length), expectedSnapshot)
  ws.publish('gpu-data', { host: 'x' })
  ok('published event arrives', await waitUntil(() => sse.text.includes(frame('gpu-data', { host: 'x' }))))
  eq('one client while connected', ws.status().clients, 1)
  sse.req.destroy()
  ok('client count drops to 0 after the socket closes', await waitUntil(() => ws.status().clients === 0))

  // Client cap: 16 streams, the 17th is refused
  const streams = []
  for (let i = 0; i < CAP; i++) streams.push(await openSse(port))
  eq('16 clients connected', ws.status().clients, CAP)
  const overflow = await request(port, { target: '/events' })
  eq('17th stream is 503', overflow.status, 503)
  streams.forEach(s => s.req.destroy())
  ok('all capped clients released', await waitUntil(() => ws.status().clients === 0))

  // A throwing getSnapshot must not stop the stream
  const flaky = createWebServer({
    root: ROOT,
    hostname: HOSTNAME,
    getSnapshot: () => { throw new Error('snapshot broke') },
    log: () => {},
  })
  const flakyPort = (await flaky.start({ port: 0, bind: '127.0.0.1' })).port
  const flakySse = await openSse(flakyPort)
  eq('throwing snapshot still serves /events', flakySse.res.statusCode, 200)
  flaky.publish('gpu-data', { after: true })
  ok('publish still reaches a client after a throwing snapshot', await waitUntil(() => flakySse.text.includes(frame('gpu-data', { after: true }))))
  flakySse.req.destroy()
  await flaky.stop()

  // Port in use
  const clash = createWebServer({ root: ROOT, hostname: HOSTNAME })
  const clashed = await clash.start({ port, bind: '127.0.0.1' })
  ok('port in use gives ok:false with a string error', clashed.ok === false && typeof clashed.error === 'string')
  ok('status records the start failure', typeof clash.status().error === 'string' && clash.status().running === false)

  // stop: open streams end, new connections are refused, stop is idempotent
  const dying = await openSse(port)
  const ended = new Promise(r => dying.res.on('end', () => r(true)))
  await ws.stop()
  let endTimer = null
  const endTimeout = new Promise(r => { endTimer = setTimeout(() => r(false), WAIT_MS) })
  ok('open SSE response ends on stop', await Promise.race([ended, endTimeout]))
  clearTimeout(endTimer)
  let refused = null
  try {
    await request(port, { target: '/' })
  } catch (err) {
    refused = err
  }
  ok('new connection refused after stop', refused !== null && refused.code === 'ECONNREFUSED')
  let twice = true
  try { await ws.stop() } catch { twice = false }
  ok('second stop does not throw', twice)
  eq('status after stop', ws.status().running, false)

  // nosniff on api and events
  const nosniffSrv = createWebServer({ root: ROOT, hostname: HOSTNAME, api: API, getSnapshot: () => SNAPSHOT, log: () => {} })
  const nosniffPort = (await nosniffSrv.start({ port: 0, bind: '127.0.0.1' })).port
  eq('/api/hosts nosniff', (await request(nosniffPort, { target: '/api/hosts' })).headers['x-content-type-options'], 'nosniff')
  const nosniffSse = await openSse(nosniffPort)
  eq('/events nosniff', nosniffSse.res.headers['x-content-type-options'], 'nosniff')
  nosniffSse.req.destroy()
  await nosniffSrv.stop()

  // api functions whose result JSON cannot hold: 500, and the server keeps serving
  let apiFailures = 0
  const encodeSrv = createWebServer({
    root: ROOT,
    hostname: HOSTNAME,
    api: {
      hosts: API.hosts,
      cycle: () => { const o = {}; o.self = o; return o },
      big: () => ({ n: 10n }),
      boom: () => { throw new Error('x') },
    },
    log: () => { apiFailures++ },
  })
  const encodePort = (await encodeSrv.start({ port: 0, bind: '127.0.0.1' })).port
  for (const name of ['cycle', 'big', 'boom']) {
    const r = await request(encodePort, { target: `/api/${name}` })
    eq(`/api/${name} encode failure is 500`, r.status, 500)
    eq(`/api/${name} body is internal error`, r.body, 'internal error\n')
  }
  ok(`log called for each encode failure (got ${apiFailures})`, apiFailures >= 3)
  eq('good api still 200 after encode failures', (await request(encodePort, { target: '/api/hosts' })).status, 200)
  await encodeSrv.stop()

  // heartbeat: a comment line on the interval, sent to each open stream
  const hbSrv = createWebServer({ root: ROOT, hostname: HOSTNAME, heartbeatMs: 50, log: () => {} })
  const hbPort = (await hbSrv.start({ port: 0, bind: '127.0.0.1' })).port
  const hbSse = await openSse(hbPort)
  await new Promise(r => setTimeout(r, 400))
  const beats = hbSse.text.split(': hb\n\n').length - 1
  ok(`heartbeat arrives at least twice in 400 ms (got ${beats})`, beats >= 2)
  hbSse.req.destroy()
  await hbSrv.stop()

  // slow client: a stream whose unread output passes 1 MiB is dropped; a reading client is kept
  const slowSrv = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  const slowPort = (await slowSrv.start({ port: 0, bind: '127.0.0.1' })).port
  const normal = await openSse(slowPort)
  const stalled = net.connect({ host: '127.0.0.1', port: slowPort })
  stalled.on('error', () => {})
  stalled.write(`GET /events HTTP/1.1\r\nHost: 127.0.0.1:${slowPort}\r\n\r\n`)
  stalled.pause()
  ok('normal and stalled streams both connected', await waitUntil(() => slowSrv.status().clients === 2))
  const chunk = 'x'.repeat(256 * 1024)
  let floods = 0
  // The count goes 2 -> 1 (the reading stream stays), so the loop stops at 1, not 0.
  while (floods < 200 && slowSrv.status().clients > 1) {
    slowSrv.publish('flood', chunk)
    floods++
    await new Promise(r => setImmediate(r))
  }
  eq(`stalled stream dropped, reading stream kept (after ${floods} publishes)`, slowSrv.status().clients, 1)
  ok(`more than one publish was needed to drop the stalled stream (got ${floods})`, floods > 1)
  ok('reading stream received flood events', normal.text.includes('event: flood\n'))
  // The count alone cannot tell which stream survived, so send one more event and require the reader to get it.
  slowSrv.publish('after-drop', 'still-here')
  ok('the surviving stream is the reading one', await waitUntil(() => normal.text.includes('event: after-drop\n')))
  stalled.destroy()
  normal.req.destroy()
  await slowSrv.stop()

  // stop() while start() is still binding: the start resolves, then the server is down
  const racing = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  const bindP = racing.start({ port: 0, bind: '127.0.0.1' })
  const stopP = racing.stop()
  const bound = await bindP
  await stopP
  ok('start that raced a stop resolved ok', bound.ok === true)
  eq('running false after racing stop', racing.status().running, false)
  eq('port null after racing stop', racing.status().port, null)
  eq('racing port refuses TCP', await tcpConnect(bound.port), 'ECONNREFUSED')

  // off then on while the first start is still binding: the second start really starts again
  const toggled = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  const pa = toggled.start({ port: 0, bind: '127.0.0.1' })
  const pb = toggled.stop()
  const pc = toggled.start({ port: 0, bind: '127.0.0.1' })
  const [ra, , rc] = await Promise.all([pa, pb, pc])
  ok('first start resolved ok', ra.ok === true)
  ok('second start resolved ok', rc.ok === true)
  eq('running after off then on', toggled.status().running, true)
  eq('status port is the second start port', toggled.status().port, rc.port)
  eq('second start serves on its port', (await request(rc.port, { target: '/renderer/index.html' })).status, 200)
  // If the OS handed back the same port number, a refused connect cannot tell the two starts apart, so this one check is skipped.
  if (ra.port !== rc.port) eq('first start port refuses TCP', await tcpConnect(ra.port), 'ECONNREFUSED')
  await toggled.stop()

  // on, off, on, off in one tick: nothing is left running
  const flipper = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  await Promise.all([
    flipper.start({ port: 0, bind: '127.0.0.1' }),
    flipper.stop(),
    flipper.start({ port: 0, bind: '127.0.0.1' }),
    flipper.stop(),
  ])
  eq('running false after on-off-on-off in one tick', flipper.status().running, false)
  eq('port null after on-off-on-off in one tick', flipper.status().port, null)

  // many stops with nothing running all resolve and leave the server stopped
  const idleStops = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  const stopResults = await Promise.all([1, 2, 3, 4, 5].map(() => idleStops.stop()))
  eq('five stops with nothing running all resolve', stopResults.length, 5)
  eq('running false after idle stops', idleStops.status().running, false)

  // start, stop, start again on one object: the second run serves and replays the snapshot
  const cycleSrv = createWebServer({ root: ROOT, hostname: HOSTNAME, getSnapshot: () => SNAPSHOT, log: () => {} })
  const firstRun = await cycleSrv.start({ port: 0, bind: '127.0.0.1' })
  eq('first run serves', (await request(firstRun.port, { target: '/renderer/index.html' })).status, 200)
  await cycleSrv.stop()
  const secondRun = await cycleSrv.start({ port: 0, bind: '127.0.0.1' })
  ok('second run binds', secondRun.ok === true)
  eq('second run serves', (await request(secondRun.port, { target: '/renderer/index.html' })).status, 200)
  const cycleSse = await openSse(secondRun.port)
  await waitUntil(() => cycleSse.text.length >= expectedSnapshot.length)
  eq('second run replays the snapshot', cycleSse.text.slice(0, expectedSnapshot.length), expectedSnapshot)
  cycleSse.req.destroy()
  await cycleSrv.stop()

  // a failed start leaves an error; a later successful start clears it
  const blocker = net.createServer()
  await new Promise(r => blocker.listen(0, '127.0.0.1', r))
  const blockedPort = blocker.address().port
  const retry = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  const blockedStart = await retry.start({ port: blockedPort, bind: '127.0.0.1' })
  ok('start on a taken port gives ok:false', blockedStart.ok === false)
  ok('status keeps a non-empty error after the failed start', typeof retry.status().error === 'string' && retry.status().error.length > 0)
  await new Promise(r => blocker.close(r))
  const freed = await retry.start({ port: blockedPort, bind: '127.0.0.1' })
  ok('start after the port is freed gives ok:true', freed.ok === true)
  eq('error cleared after a successful start', retry.status().error, null)
  await retry.stop()

  // two start() calls before either resolves share one bind
  const twin = createWebServer({ root: ROOT, hostname: HOSTNAME, log: () => {} })
  const [twinA, twinB] = await Promise.all([
    twin.start({ port: 0, bind: '127.0.0.1' }),
    twin.start({ port: 0, bind: '127.0.0.1' }),
  ])
  ok('both overlapping starts resolve ok', twinA.ok === true && twinB.ok === true)
  eq('both overlapping starts return the same port', twinA.port, twinB.port)
  eq('running after overlapping starts', twin.status().running, true)
  await twin.stop()

  // total socket cap: a socket past the cap is closed unanswered, and a freed slot serves again
  const capSrv = createWebServer({ root: ROOT, hostname: HOSTNAME, maxConnections: 3, log: () => {} })
  const capPort = (await capSrv.start({ port: 0, bind: '127.0.0.1' })).port
  const held = []
  for (let i = 0; i < 3; i++) {
    const sock = net.connect({ host: '127.0.0.1', port: capPort })
    sock.on('error', () => {})
    await new Promise(r => sock.once('connect', r))
    held.push(sock)
  }
  const extra = net.connect({ host: '127.0.0.1', port: capPort })
  let extraBytes = 0
  let extraClosed = false
  extra.on('error', () => {})
  extra.on('data', d => { extraBytes += d.length })
  extra.on('close', () => { extraClosed = true })
  extra.write(`GET /renderer/index.html HTTP/1.1\r\nHost: 127.0.0.1:${capPort}\r\n\r\n`)
  ok('a socket past the cap is closed', await waitUntil(() => extraClosed))
  eq('a socket past the cap gets no response', extraBytes, 0)
  held.pop().destroy()
  let afterFree = null
  // The server may not have seen the close yet, so a refused try is repeated a few times.
  for (let i = 0; i < 20 && afterFree !== 200; i++) {
    afterFree = await request(capPort, { target: '/renderer/index.html' }).then(r => r.status, () => null)
    if (afterFree !== 200) await new Promise(r => setTimeout(r, POLL_MS))
  }
  eq('a freed slot serves again', afterFree, 200)
  held.forEach(sock => sock.destroy())
  extra.destroy()
  await capSrv.stop()

  console.log(`${pass} passed, ${fail} failed`)
  finished = true
  process.exit(fail ? 1 : 0)
}

let finished = false

// A test awaiting a promise nothing will settle drains the loop and exits 0, which run.js would count as a pass.
process.on('beforeExit', () => {
  if (!finished) { console.log('  FAIL harness hung: event loop drained before the test finished'); process.exit(1) }
})
main().catch((err) => { console.log('  FAIL harness crashed:', err && err.stack || err); process.exit(1) })
