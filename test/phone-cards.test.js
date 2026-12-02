// Phone skin model: renderer/widgets/phone-cards.js runs in a bare vm context (no document,
// no window), so any DOM access inside model() would throw here.

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'widgets', 'phone-cards.js'), 'utf8')
const ctx = vm.createContext({})
vm.runInContext(SRC, ctx, { filename: 'phone-cards.js' })
const PhoneCards = vm.runInContext('PhoneCards', ctx)

// Values built in the vm realm carry that realm's prototypes; compare them as plain JSON.
const plain = (v) => JSON.parse(JSON.stringify(v))

const GIB = 1073741824
const MIB = 1048576

function assertNoNaN(v, where = 'model') {
  if (typeof v === 'number') assert.ok(!Number.isNaN(v), `${where} is NaN`)
  else if (v && typeof v === 'object') {
    for (const [k, child] of Object.entries(v)) assertNoNaN(child, `${where}.${k}`)
  }
}

const LINUX = {
  host: 'llm-server',
  ok: true,
  error: null,
  ts: 1750000000000,
  system: { hostname: 'llm-server', uptime: 9 * 3600 + 26 * 60 + 5, loadAvg: [1.88, 1.68, 1.47] },
  cpu: { model: 'Xeon', logicalCores: 8, usage: 37.4, temp: 54 },
  memory: { total: 95.9 * 1048576, used: 51.6 * 1048576, percent: 53.8 },
  swap: { total: 2 * 1048576, used: 0, percent: 0 },
  gpus: [],
}

// A GPU sample with the holder fields the model reads.
const holderGpu = (index, holder) => ({ index, name: 'RTX', memUsed: GIB, memTotal: 4 * GIB, util: 10, holder })
const LLM_A = { program: 'llama.cpp', kind: 'llm', name: 'qwen.gguf', ctx: 32768 }
const LLM_B = { program: 'llama.cpp', kind: 'llm', name: 'other.gguf', ctx: 8192 }
const SD = { program: 'ComfyUI', kind: 'sd', name: 'flux.safetensors' }

test('no payload gives state waiting', () => {
  const m = plain(PhoneCards.model('x', undefined))
  assert.equal(m.state, 'waiting')
  assert.equal(m.error, '')
  assert.deepEqual(m.holders, [])
  assertNoNaN(m)
})

test('ok false keeps the error text', () => {
  const m = plain(PhoneCards.model('x', { host: 'x', ok: false, error: 'This host is not reporting.' }))
  assert.equal(m.state, 'error')
  assert.equal(m.error, 'This host is not reporting.')
})

test('ok false without an error text says Unknown error', () => {
  const m = plain(PhoneCards.model('x', { host: 'x', ok: false }))
  assert.equal(m.state, 'error')
  assert.equal(m.error, 'Unknown error')
})

test('a full Linux-style sample maps to card values', () => {
  const m = plain(PhoneCards.model('llm-server', LINUX))
  assert.equal(m.state, 'ok')
  assert.equal(m.label, 'llm-server')
  assert.equal(m.cpuPct, 37)
  assert.equal(m.cpuTemp, 54)
  assert.equal(m.load, '1.88 1.68 1.47')
  assert.equal(m.uptime, 'up 9h 26m')
  assert.equal(m.memPct, 54)
  assert.equal(m.memText, '51.6G / 95.9G')
  assert.deepEqual(m.swap, { pct: 0, text: '0M / 2.0G' })
  assert.deepEqual(m.gpus, [])
  assert.deepEqual(m.holders, [])
  assertNoNaN(m)
})

test('memory sizes below 1 GiB print as whole megabytes, not as the raw KB number', () => {
  const m = plain(PhoneCards.model('x', { ...LINUX, swap: { total: 2 * 1048576, used: 300 * 1024, percent: 14.6 } }))
  assert.deepEqual(m.swap, { pct: 15, text: '300M / 2.0G' })
})

test('a Windows-style sample has a dash load and no swap', () => {
  const win = {
    ...LINUX,
    system: { hostname: 'DESKTOP', uptime: 3600 * 5, loadAvg: null },
    swap: { total: 0, used: 0, percent: 0 },
  }
  const m = plain(PhoneCards.model('DESKTOP', win))
  assert.equal(m.load, '—')
  assert.equal(m.swap, null)
  assert.equal(m.uptime, 'up 5h 0m')
  assertNoNaN(m)
})

test('an ok sample with almost nothing in it does not throw', () => {
  const m = plain(PhoneCards.model('x', { host: 'x', ok: true }))
  assert.equal(m.state, 'ok')
  assert.equal(m.cpuPct, null)
  assert.equal(m.cpuTemp, null)
  assert.equal(m.memPct, null)
  assert.equal(m.swap, null)
  assert.equal(m.load, '—')
  assert.deepEqual(m.gpus, [])
  assert.deepEqual(m.holders, [])
  assertNoNaN(m)
})

test('temperatures round to whole degrees; null and non-numbers stay null', () => {
  const m = plain(PhoneCards.model('x', { ...LINUX, cpu: { usage: 1, temp: 27.73 }, gpus: [{ index: 0, temp: 27.73 }] }))
  assert.equal(m.cpuTemp, 28)
  assert.equal(m.gpus[0].temp, 28)
  const none = plain(PhoneCards.model('x', { ...LINUX, cpu: { temp: 'hot' }, gpus: [{ index: 0, temp: null }] }))
  assert.equal(none.cpuTemp, null)
  assert.equal(none.gpus[0].temp, null)
})

test('GPU VRAM percentage and text come from bytes', () => {
  const sample = {
    ...LINUX,
    gpus: [{ index: 0, name: 'RTX 4090', util: 43, memUsed: 12 * GIB, memTotal: 24 * GIB, temp: 71 }],
  }
  const m = plain(PhoneCards.model('x', sample))
  const [g] = m.gpus
  assert.deepEqual(g, { index: 0, name: 'RTX 4090', utilPct: 43, vramPct: 50, vramText: '12.0G / 24.0G', temp: 71 })
  assert.equal('holder' in g, false)
})

test('GeForce is stripped from GPU names; other names are kept', () => {
  const sample = {
    ...LINUX,
    gpus: [
      { index: 0, name: 'GeForce RTX 5070 Ti' },
      { index: 1, name: 'Tesla P100-PCIE-16GB' },
      { index: 2, name: 'GeForce ' },
      { index: 3, name: 'geforce rtx 3060' },
    ],
  }
  const names = plain(PhoneCards.model('x', sample)).gpus.map((g) => g.name)
  assert.deepEqual(names, ['RTX 5070 Ti', 'Tesla P100-PCIE-16GB', 'GeForce ', 'geforce rtx 3060'])
})

test('GPU with no memory total gives a null VRAM percentage', () => {
  for (const memTotal of [null, 0]) {
    const sample = { ...LINUX, gpus: [{ index: 1, memUsed: 4 * GIB, memTotal }] }
    const [g] = plain(PhoneCards.model('x', sample)).gpus
    assert.equal(g.vramPct, null, `memTotal ${memTotal}`)
    assertNoNaN(g)
  }
})

test('GPU util null gives a null utilisation percentage', () => {
  const [g] = plain(PhoneCards.model('x', { ...LINUX, gpus: [{ index: 0, util: null }] })).gpus
  assert.equal(g.utilPct, null)
  assert.equal(g.name, 'GPU0')
})

test('a GPU without index uses its array position', () => {
  const sample = { ...LINUX, gpus: [{ name: 'A' }, { index: 7, name: 'B' }, { name: 'C' }] }
  const indexes = plain(PhoneCards.model('x', sample)).gpus.map((g) => g.index)
  assert.deepEqual(indexes, [0, 7, 2])
})

test('sizes below 1 GiB print as whole MiB', () => {
  const sample = { ...LINUX, gpus: [{ index: 0, memUsed: 300 * MIB, memTotal: 1 * GIB }] }
  const [g] = plain(PhoneCards.model('x', sample)).gpus
  assert.equal(g.vramText, '300M / 1.0G')
})

test('holder kinds: llm and sd are kept, anything else is other', () => {
  const kindOf = (kind) => {
    const sample = { ...LINUX, gpus: [holderGpu(0, { program: 'p', kind, name: 'm.gguf', ctx: 32768 })] }
    return plain(PhoneCards.model('x', sample)).holders[0].kind
  }
  assert.equal(kindOf('llm'), 'llm')
  assert.equal(kindOf('sd'), 'sd')
  assert.equal(kindOf('whisper'), 'other')
  assert.equal(kindOf(undefined), 'other')
})

test('holder context: 32768 gives 32k ctx, missing or zero gives empty text', () => {
  const ctxOf = (extra) => {
    const sample = { ...LINUX, gpus: [holderGpu(0, { program: 'llama.cpp', kind: 'llm', name: 'q.gguf', ...extra })] }
    return plain(PhoneCards.model('x', sample)).holders[0].ctx
  }
  assert.equal(ctxOf({ ctx: 32768 }), '32k ctx')
  assert.equal(ctxOf({}), '')
  assert.equal(ctxOf({ ctx: 0 }), '')
  assert.equal(ctxOf({ ctx: 100 }), '100 ctx') // not 0k
  assert.equal(ctxOf({ ctx: 1024 }), '1k ctx')
  const sample = { ...LINUX, gpus: [holderGpu(0, { program: 'llama.cpp', kind: 'llm', name: 'q.gguf', ctx: 32768 })] }
  assert.deepEqual(plain(PhoneCards.model('x', sample)).holders, [
    { kind: 'llm', program: 'llama.cpp', name: 'q.gguf', ctx: '32k ctx', gpus: [0] },
  ])
})

test('three GPUs with the same holder give one entry listing all three', () => {
  const sample = { ...LINUX, gpus: [0, 1, 2].map((i) => holderGpu(i, LLM_A)) }
  const holders = plain(PhoneCards.model('x', sample)).holders
  assert.equal(holders.length, 1)
  assert.deepEqual(holders[0].gpus, [0, 1, 2])
})

test('two different holders give two entries in first-appearance order', () => {
  const sample = {
    ...LINUX,
    gpus: [holderGpu(0, LLM_A), holderGpu(1, SD), holderGpu(2, LLM_B), holderGpu(3, LLM_A)],
  }
  const holders = plain(PhoneCards.model('x', sample)).holders
  assert.deepEqual(holders.map((h) => [h.program, h.name, h.gpus]), [
    ['llama.cpp', 'qwen.gguf', [0, 3]],
    ['ComfyUI', 'flux.safetensors', [1]],
    ['llama.cpp', 'other.gguf', [2]],
  ])
})

test('GPUs without a holder are left out of holders', () => {
  const sample = { ...LINUX, gpus: [{ index: 0 }, holderGpu(1, SD), { index: 2, holder: null }] }
  const m = plain(PhoneCards.model('x', sample))
  assert.deepEqual(m.holders.map((h) => h.gpus), [[1]])
  assert.equal(m.gpus.length, 3)
})

test('no holders at all gives an empty list', () => {
  const m = plain(PhoneCards.model('x', { ...LINUX, gpus: [{ index: 0 }, { index: 1, holder: null }] }))
  assert.deepEqual(m.holders, [])
  assert.equal(m.gpus.length, 2)
})

test('percentages are clamped to 0 to 100', () => {
  const high = plain(PhoneCards.model('x', { ...LINUX, cpu: { usage: 250 }, memory: { percent: 150 } }))
  assert.equal(high.cpuPct, 100)
  assert.equal(high.memPct, 100)
  const low = plain(PhoneCards.model('x', { ...LINUX, cpu: { usage: -5 } }))
  assert.equal(low.cpuPct, 0)
  assertNoNaN(high)
  assertNoNaN(low)
})

test('non-finite numbers never reach the model as NaN', () => {
  const bad = {
    ok: true,
    system: { uptime: NaN, loadAvg: [1, NaN, 3] },
    cpu: { usage: NaN, temp: NaN },
    memory: { total: NaN, used: undefined, percent: NaN },
    swap: { total: NaN },
    gpus: [{ index: NaN, util: NaN, memUsed: NaN, memTotal: NaN, temp: NaN, name: '' }],
  }
  const m = plain(PhoneCards.model('x', bad))
  assert.equal(m.uptime, '')
  assert.equal(m.load, '—')
  assert.equal(m.cpuPct, null)
  assert.equal(m.cpuTemp, null)
  assert.equal(m.memPct, null)
  assert.equal(m.swap, null)
  assert.equal(m.gpus[0].index, 0)
  assert.equal(m.gpus[0].name, 'GPU0')
  assert.equal(m.gpus[0].vramText, '— / —')
  assert.equal(m.gpus[0].temp, null)
  assertNoNaN(m)
})

test('fmtBytes has a terabyte tier and keeps the gigabyte tier below it', () => {
  const { fmtBytes } = PhoneCards.kit
  assert.equal(fmtBytes(1.9 * 1099511627776), '1.9T')
  assert.equal(fmtBytes(1099511627776), '1.0T')
  assert.equal(fmtBytes(1099511627775), '1024.0G')
  assert.equal(fmtBytes(12 * GIB), '12.0G')
  assert.equal(fmtBytes(NaN), '—')
})

test('kit exposes every helper the detail page reuses', () => {
  const names = [
    'finite', 'clampPct', 'fmtSize', 'fmtBytes', 'node', 'pctLevel', 'tempLevel', 'setLevel', 'setRight',
    'barRow', 'fillBar', 'buildGpu', 'fillGpu', 'holderRow', 'fillHolder',
  ]
  for (const name of names) {
    assert.equal(typeof PhoneCards.kit[name], 'function', `kit.${name}`)
  }
})
