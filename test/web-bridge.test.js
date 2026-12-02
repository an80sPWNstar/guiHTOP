// Web bridge: renderer/web-bridge.js run in a fake browser (vm), checked against
// the API that preload.js exposes to Electron.

const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const ROOT = path.join(__dirname, '..')
const BRIDGE_SRC = fs.readFileSync(path.join(ROOT, 'renderer', 'web-bridge.js'), 'utf8')
const PRELOAD_SRC = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8')

const EXPECTED_API = [
  'features', 'onData', 'onClaudeUsage', 'onClaudeSwap', 'onHostList',
  'getHosts', 'addHost', 'removeHost', 'editHost', 'killProcess', 'reniceProcess',
  'getWebStatus', 'getWebFirewall', 'allowWebFirewall', 'isWeb',
].sort()

// Values built inside the vm context have that realm's prototypes; compare them as plain JSON.
const plain = (v) => JSON.parse(JSON.stringify(v))

const WRITES = ['addHost', 'removeHost', 'editHost', 'killProcess', 'reniceProcess', 'allowWebFirewall']

// Top-level keys of the object literal passed to contextBridge.exposeInMainWorld('guiHTOP', {...}).
function preloadApiKeys(src) {
  const start = src.indexOf("exposeInMainWorld('guiHTOP',")
  if (start < 0) throw new Error('exposeInMainWorld call not found in preload.js')
  const open = src.indexOf('{', start)
  const keys = []
  let depth = 0
  let segment = ''
  const segments = []
  for (let i = open; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{' || ch === '(' || ch === '[') {
      depth++
      if (depth === 1) continue
    } else if (ch === '}' || ch === ')' || ch === ']') {
      depth--
      if (depth === 0) break
    }
    if (depth === 1 && ch === ',') {
      segments.push(segment)
      segment = ''
      continue
    }
    if (depth >= 1) segment += ch
  }
  segments.push(segment)
  for (const seg of segments) {
    const m = seg.trim().match(/^([A-Za-z_$][\w$]*)\s*(:|$)/)
    if (m) keys.push(m[1])
  }
  return keys
}

function fakeBrowser({ preset } = {}) {
  const classAdds = []
  const classRemoves = []
  const classes = new Set()
  const body = {
    classList: {
      add(c) { classAdds.push(c); classes.add(c) },
      remove(c) { classRemoves.push(c); classes.delete(c) },
      contains(c) { return classes.has(c) },
    },
  }
  const sources = []
  const timers = []
  class FakeEventSource {
    constructor(url) {
      this.url = url
      this.listeners = {}
      this.readyState = 0
      this.closeCount = 0
      sources.push(this)
    }
    addEventListener(type, fn) {
      ;(this.listeners[type] = this.listeners[type] || []).push(fn)
    }
    close() {
      this.closeCount++
      this.readyState = 2
    }
    fire(type, data) {
      const ev = data === undefined ? {} : { data }
      ;(this.listeners[type] || []).forEach((fn) => fn(ev))
    }
  }
  const fetchCalls = []
  let fetchImpl = () => Promise.reject(new Error('no network'))
  const window = preset === undefined ? {} : { guiHTOP: preset }
  const context = vm.createContext({
    window,
    document: { body },
    EventSource: FakeEventSource,
    fetch: (url) => { fetchCalls.push(url); return fetchImpl(url) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }) },
    Promise,
  })
  vm.runInContext(BRIDGE_SRC, context, { filename: 'web-bridge.js' })
  return {
    window,
    sources,
    timers,
    fetchCalls,
    classAdds,
    classRemoves,
    classes,
    setFetch(fn) { fetchImpl = fn },
    get api() { return window.guiHTOP },
    get stream() { return sources[0] },
  }
}

// Each live EventSource is one the bridge has not closed.
const liveSources = (b) => b.sources.filter((s) => s.closeCount === 0)

test('bridge exposes exactly the preload API', () => {
  const b = fakeBrowser()
  const bridgeKeys = Object.keys(b.api).sort()
  assert.deepStrictEqual(bridgeKeys, EXPECTED_API)
  const preloadKeys = preloadApiKeys(PRELOAD_SRC).sort()
  assert.deepStrictEqual(preloadKeys, bridgeKeys)
  assert.deepStrictEqual(preloadKeys, EXPECTED_API)
})

test('bridge does nothing when preload already ran', () => {
  const sentinel = { isWeb: false, marker: 'electron' }
  const b = fakeBrowser({ preset: sentinel })
  assert.strictEqual(b.window.guiHTOP, sentinel)
  assert.deepStrictEqual(sentinel, { isWeb: false, marker: 'electron' })
  assert.strictEqual(b.sources.length, 0)
  assert.strictEqual(b.classAdds.length, 0)
})

test('every write is refused without a request', async () => {
  const b = fakeBrowser()
  for (const name of WRITES) {
    const r = await b.api[name]('arg1', 'arg2', 'arg3')
    assert.strictEqual(r.ok, false, `${name} should resolve ok === false`)
  }
  assert.strictEqual(b.fetchCalls.length, 0, 'no write may reach fetch')
})

test('events reach subscribers, early events are held', () => {
  const b = fakeBrowser()
  const seen = []
  b.stream.fire('sys-data', JSON.stringify({ host: 'early', ok: true }))
  b.api.onData((d) => seen.push(d))
  assert.deepStrictEqual(plain(seen), [{ host: 'early', ok: true }])

  b.stream.fire('sys-data', JSON.stringify({ host: 'later', ok: true }))
  assert.deepStrictEqual(plain(seen[1]), { host: 'later', ok: true })
  assert.strictEqual(seen.length, 2)

  assert.doesNotThrow(() => b.stream.fire('sys-data', '{not json'))
  assert.strictEqual(seen.length, 2, 'a bad frame is not delivered')

  const hosts = []
  b.stream.fire('host-list', JSON.stringify(['a', 'b']))
  b.api.onHostList((h) => hosts.push(h))
  assert.deepStrictEqual(plain(hosts), [['a', 'b']])
})

test('pending events are capped at 100 and the newest are kept', () => {
  const b = fakeBrowser()
  for (let n = 0; n < 150; n++) b.stream.fire('sys-data', JSON.stringify({ n }))
  const seen = []
  b.api.onData((d) => seen.push(d))
  assert.strictEqual(seen.length, 100)
  assert.deepStrictEqual(plain(seen).map((d) => d.n), Array.from({ length: 100 }, (_, i) => i + 50))
})

test('bridge subscribes only to sys-data and host-list (plus open and error)', () => {
  const b = fakeBrowser()
  assert.deepStrictEqual(Object.keys(b.stream.listeners).sort(), ['error', 'host-list', 'open', 'sys-data'])
})

test('connection state drives the offline class', () => {
  const b = fakeBrowser()
  assert.ok(b.classes.has('web-view'), 'web-view is added at load')
  b.stream.fire('error')
  assert.ok(b.classes.has('web-offline'))
  b.stream.fire('open')
  assert.ok(!b.classes.has('web-offline'))
  assert.deepStrictEqual(b.classRemoves, ['web-offline'])
})

test('every feature is off and isWeb is true', () => {
  const b = fakeBrowser()
  assert.deepStrictEqual(plain(b.api.features), { claude: false, sshAgent: false })
  assert.ok(Object.isFrozen(b.api.features))
  assert.strictEqual(b.api.isWeb, true)
})

test('getHosts reads /api/hosts and falls back to []', async () => {
  const ok = fakeBrowser()
  ok.setFetch(() => Promise.resolve({ ok: true, json: () => Promise.resolve(['x']) }))
  assert.deepStrictEqual(plain(await ok.api.getHosts()), ['x'])
  assert.deepStrictEqual(ok.fetchCalls, ['/api/hosts'])

  const down = fakeBrowser()
  down.setFetch(() => Promise.reject(new Error('offline')))
  assert.deepStrictEqual(plain(await down.api.getHosts()), [])
})

test('a stream error while the browser is still retrying is left to the browser', () => {
  for (const readyState of [0, 1]) {
    const b = fakeBrowser()
    b.stream.readyState = readyState
    b.stream.fire('error')
    assert.ok(b.classes.has('web-offline'), `readyState ${readyState}: banner shown`)
    assert.strictEqual(b.sources.length, 1, `readyState ${readyState}: no new EventSource`)
    assert.strictEqual(b.timers.length, 0, `readyState ${readyState}: no timer scheduled`)
    assert.strictEqual(b.stream.closeCount, 0, `readyState ${readyState}: close() not called`)
  }
})

test('a refused stream is closed once and retried after 5 seconds', () => {
  const b = fakeBrowser()
  const first = b.stream
  first.readyState = 2
  first.fire('error')
  assert.ok(b.classes.has('web-offline'), 'banner shown')
  assert.strictEqual(first.closeCount, 1, 'refused stream closed once')
  assert.strictEqual(b.timers.length, 1, 'one timer scheduled')
  assert.strictEqual(b.timers[0].ms, 5000, 'timer delay is 5000 ms')
  assert.strictEqual(b.sources.length, 1, 'no second EventSource before the timer fires')
})

test('the retry timer opens one new stream on /events with the four listeners, and its events reach the page', () => {
  const b = fakeBrowser()
  const seen = []
  b.api.onData((d) => seen.push(d))
  b.stream.readyState = 2
  b.stream.fire('error')
  b.timers[0].fn()
  assert.strictEqual(b.sources.length, 2, 'exactly one new EventSource')
  const next = b.sources[1]
  assert.strictEqual(next.url, '/events')
  assert.deepStrictEqual(Object.keys(next.listeners).sort(), ['error', 'host-list', 'open', 'sys-data'])
  next.fire('sys-data', JSON.stringify({ host: 'retry' }))
  assert.deepStrictEqual(plain(seen), [{ host: 'retry' }])
  next.fire('open')
  assert.ok(!b.classes.has('web-offline'), 'open on the retry stream clears the banner')
})

test('two refusals in a row reconnect twice, never with two open streams', () => {
  const b = fakeBrowser()
  let current = b.stream
  for (let round = 1; round <= 2; round++) {
    current.readyState = 2
    current.fire('error')
    assert.strictEqual(liveSources(b).length, 0, `round ${round}: refused stream closed before the timer`)
    b.timers[round - 1].fn()
    assert.strictEqual(b.sources.length, round + 1, `round ${round}: one reconnect`)
    assert.strictEqual(liveSources(b).length, 1, `round ${round}: exactly one open stream`)
    current = b.sources[round]
  }
  assert.deepStrictEqual(b.timers.map((t) => t.ms), [5000, 5000])
})
