// Phone detail model: renderer/widgets/phone-detail.js runs in the same bare vm context as
// phone-cards.js (no document, no window), so model() must never touch the DOM.

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const widget = (name) => fs.readFileSync(path.join(__dirname, '..', 'renderer', 'widgets', name), 'utf8')
const ctx = vm.createContext({})
vm.runInContext(widget('phone-cards.js'), ctx, { filename: 'phone-cards.js' })
vm.runInContext(widget('phone-detail.js'), ctx, { filename: 'phone-detail.js' })
const PhoneDetail = vm.runInContext('PhoneDetail', ctx)

// Values built in the vm realm carry that realm's prototypes; compare them as plain JSON.
const plain = (v) => JSON.parse(JSON.stringify(v))

const GIB = 1073741824
const TIB = 1099511627776
const KIB = 1024

function assertNoNaN(v, where = 'model') {
  if (typeof v === 'number') assert.ok(!Number.isNaN(v), `${where} is NaN`)
  else if (v && typeof v === 'object') {
    for (const [k, child] of Object.entries(v)) assertNoNaN(child, `${where}.${k}`)
  }
}

const FULL = {
  host: 'llm-server',
  ok: true,
  error: null,
  ts: 1750000000000,
  hostinfo: { os: 'Ubuntu 24.04.5 LTS', kernel: '6.8.0-151-generic', arch: 'x86_64', ip: '192.168.1.70' },
  system: { hostname: 'llm-server', uptime: 9 * 3600 + 26 * 60, loadAvg: [1.88, 1.68, 1.47] },
  cpu: {
    model: 'AMD Ryzen Threadripper PRO 3945WX 12-Cores',
    physicalCores: 12,
    logicalCores: 24,
    usage: 5.8,
    perCore: [5.3, 4, 150],
    freq: 3800,
    temp: 54,
  },
  memory: { total: 95.9 * 1048576, used: 51.6 * 1048576, free: 1, buffers: 0, cached: 2 * 1048576, available: 40 * 1048576, percent: 53.8 },
  swap: { total: 2 * 1048576, used: 0, free: 2 * 1048576, percent: 0 },
  disks: [],
  network: [],
  gpus: [],
  procStats: { total: 604, running: 1 },
  processes: [],
}

const withSample = (extra) => ({ ...FULL, ...extra })

test('no payload gives state waiting, empty lists and empty lines', () => {
  const m = plain(PhoneDetail.model('x', undefined))
  assert.equal(m.state, 'waiting')
  assert.equal(m.card.state, 'waiting')
  assert.equal(m.sysLine, '')
  assert.equal(m.cpuLine, '')
  assert.equal(m.memLine, '')
  assert.equal(m.procCount, '')
  assert.deepEqual(m.cores, [])
  assert.deepEqual(m.disks, [])
  assert.deepEqual(m.nets, [])
  assert.deepEqual(m.procs, [])
  assertNoNaN(m)
})

test('ok false gives state error with the card error text, and empty lists', () => {
  const m = plain(PhoneDetail.model('x', { host: 'x', ok: false, error: 'This host is not reporting.' }))
  assert.equal(m.state, 'error')
  assert.equal(m.card.error, 'This host is not reporting.')
  assert.equal(m.cpuLine, '')
  assert.deepEqual(m.cores, [])
  assert.deepEqual(m.procs, [])
  assert.equal(m.procCount, '')
})

test('a full sample reuses the card values', () => {
  const m = plain(PhoneDetail.model('llm-server', FULL))
  assert.equal(m.state, 'ok')
  assert.equal(m.card.cpuPct, 6)
  assert.equal(m.card.uptime, 'up 9h 26m')
  assert.equal(m.card.load, '1.88 1.68 1.47')
  assertNoNaN(m)
})

test('sysLine joins os, kernel and ip with a middle dot', () => {
  const m = plain(PhoneDetail.model('x', FULL))
  assert.equal(m.sysLine, 'Ubuntu 24.04.5 LTS · 6.8.0-151-generic · 192.168.1.70')
})

test('sysLine keeps only the parts that are present', () => {
  const some = plain(PhoneDetail.model('x', withSample({ hostinfo: { os: 'Windows 11', kernel: '', ip: null } })))
  assert.equal(some.sysLine, 'Windows 11')
  const none = plain(PhoneDetail.model('x', withSample({ hostinfo: undefined })))
  assert.equal(none.sysLine, '')
})

test('cpuLine has model, cores and threads, and GHz with one decimal', () => {
  const m = plain(PhoneDetail.model('x', FULL))
  assert.equal(m.cpuLine, 'AMD Ryzen Threadripper PRO 3945WX 12-Cores · 12 cores / 24 threads · 3.8 GHz')
})

test('cpuLine with freq null has no GHz part', () => {
  const m = plain(PhoneDetail.model('x', withSample({ cpu: { ...FULL.cpu, freq: null } })))
  assert.ok(!m.cpuLine.includes('GHz'))
  assert.ok(m.cpuLine.endsWith('12 cores / 24 threads'))
})

test('cpuLine with no core counts has no cores part', () => {
  const m = plain(PhoneDetail.model('x', withSample({ cpu: { model: 'Xeon', freq: 2400 } })))
  assert.equal(m.cpuLine, 'Xeon · 2.4 GHz')
})

test('cores clamp to 0 to 100, round, and a non-array gives an empty list', () => {
  const m = plain(PhoneDetail.model('x', withSample({ cpu: { perCore: [150, -5, 5.3, 'hot', null] } })))
  assert.deepEqual(m.cores, [100, 0, 5, null, null])
  const none = plain(PhoneDetail.model('x', withSample({ cpu: { perCore: 'nope' } })))
  assert.deepEqual(none.cores, [])
})

test('memLine with cached 0 has only the available part', () => {
  const m = plain(PhoneDetail.model('x', withSample({ memory: { cached: 0, available: 40 * 1048576 } })))
  assert.equal(m.memLine, 'available 40.0G')
})

test('memLine with both parts joins them, and with neither is empty', () => {
  const both = plain(PhoneDetail.model('x', FULL))
  assert.equal(both.memLine, 'cached 2.0G · available 40.0G')
  const neither = plain(PhoneDetail.model('x', withSample({ memory: {} })))
  assert.equal(neither.memLine, '')
})

test('disks with a null capTotal are dropped and the rest keep their order', () => {
  const disks = [
    { name: 'sda', mount: '/', capTotal: 10 * GIB, capUsed: 4 * GIB, capPercent: 40, readBps: 0, writeBps: 0 },
    { name: 'sdb', mount: '/data', capTotal: null, capUsed: 1, capPercent: 1, readBps: 0, writeBps: 0 },
    { name: 'sdc', mount: null, capTotal: 2 * GIB, capUsed: 1 * GIB, capPercent: 50, readBps: 0, writeBps: 0 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ disks })))
  assert.deepEqual(m.disks.map((d) => d.name), ['/', 'sdc'])
  assert.equal(m.disks[0].pct, 40)
  assert.equal(m.disks[0].text, '4.0G / 10.0G')
})

test('a disk name falls back to the device name when there is no mount', () => {
  const m = plain(PhoneDetail.model('x', withSample({ disks: [{ name: 'C:', mount: null, capTotal: GIB, capUsed: 0 }] })))
  assert.equal(m.disks[0].name, 'C:')
})

test('a 1.9 TB disk prints with a T', () => {
  const m = plain(PhoneDetail.model('x', withSample({ disks: [{ name: 'nvme0n1', mount: '/', capTotal: 1.9 * TIB, capUsed: 0.5 * TIB, capPercent: 26 }] })))
  assert.equal(m.disks[0].text, '512.0G / 1.9T')
})

test('disk rate text: readBps 0 and writeBps 65602 give R 0 B/s and W 64 K/s', () => {
  const m = plain(PhoneDetail.model('x', withSample({ disks: [{ name: 'sda', mount: '/', capTotal: GIB, capUsed: 0, readBps: 0, writeBps: 65602 }] })))
  assert.equal(m.disks[0].rate, 'R 0 B/s · W 64 K/s')
})

test('fmtRate boundaries: 1023 B/s, 1 K/s, 1.0 M/s, and NaN or negative as 0 B/s', () => {
  const rateOf = (readBps) => plain(PhoneDetail.model('x', withSample({
    disks: [{ name: 'sda', mount: '/', capTotal: GIB, capUsed: 0, readBps, writeBps: 0 }],
  }))).disks[0].rate.split(' · ')[0]
  assert.equal(rateOf(1023), 'R 1023 B/s')
  assert.equal(rateOf(1024), 'R 1 K/s')
  assert.equal(rateOf(1048576), 'R 1.0 M/s')
  assert.equal(rateOf(NaN), 'R 0 B/s')
  assert.equal(rateOf(-5), 'R 0 B/s')
  assert.equal(rateOf(3 * 1073741824), 'R 3.0 G/s')
})

test('nets: veth, lo, docker and br- links are dropped', () => {
  const network = [
    { name: 'lo', rxBytes: 9, txBytes: 9, rxBps: 1, txBps: 1 },
    { name: 'veth1a2b', rxBytes: 900, txBytes: 900, rxBps: 1, txBps: 1 },
    { name: 'docker0', rxBytes: 900, txBytes: 900, rxBps: 1, txBps: 1 },
    { name: 'br-abc', rxBytes: 900, txBytes: 900, rxBps: 1, txBps: 1 },
    { name: 'enp37s0f0', rxBytes: 5, txBytes: 5, rxBps: 1, txBps: 1 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ network })))
  assert.deepEqual(m.nets.map((n) => n.name), ['enp37s0f0'])
})

test('nets: links with all four counters zero or missing are dropped', () => {
  const network = [
    { name: 'eth0', rxBytes: 0, txBytes: 0, rxBps: 0, txBps: 0 },
    { name: 'eth1' },
    { name: 'eth2', rxBytes: 1, txBytes: 0, rxBps: 0, txBps: 0 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ network })))
  assert.deepEqual(m.nets.map((n) => n.name), ['eth2'])
})

test('nets: sorted by lifetime bytes, not the current rate, and capped at 3', () => {
  const network = [
    { name: 'a', rxBytes: 10, txBytes: 10, rxBps: 900, txBps: 900 },
    { name: 'b', rxBytes: 500, txBytes: 500, rxBps: 1, txBps: 1 },
    { name: 'c', rxBytes: 100, txBytes: 0, rxBps: 1, txBps: 0 },
    { name: 'd', rxBytes: 1, txBytes: 1, rxBps: 1, txBps: 1 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ network })))
  assert.deepEqual(m.nets.map((n) => n.name), ['b', 'c', 'a'])
  assert.equal(m.nets[2].down, '↓ 900 B/s')
  assert.equal(m.nets[2].up, '↑ 900 B/s')
})

test('nets: when every name is filtered out, the unfiltered list is used', () => {
  const network = [
    { name: 'lo', rxBytes: 1, txBytes: 0, rxBps: 0, txBps: 0 },
    { name: 'docker0', rxBytes: 2, txBytes: 0, rxBps: 0, txBps: 0 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ network })))
  assert.deepEqual(m.nets.map((n) => n.name), ['docker0', 'lo'])
})

test('procs: unsorted input comes out highest CPU first, capped at 5, input not mutated', () => {
  const processes = [
    { name: 'a', cpuPercent: 1, memPercent: 1 },
    { name: 'b', cpuPercent: 50, memPercent: 2 },
    { name: 'c', cpuPercent: 10, memPercent: 3 },
    { name: 'd', cpuPercent: 40, memPercent: 4 },
    { name: 'e', cpuPercent: 30, memPercent: 5 },
    { name: 'f', cpuPercent: 20, memPercent: 6 },
    { name: 'g', cpuPercent: 0, memPercent: 7 },
  ]
  const before = processes.map((p) => p.name)
  const m = plain(PhoneDetail.model('x', withSample({ processes })))
  assert.deepEqual(m.procs.map((p) => p.name), ['b', 'd', 'e', 'f', 'c'])
  assert.deepEqual(processes.map((p) => p.name), before)
  assert.equal(m.procs[0].cpu, '50%')
  assert.equal(m.procs[0].mem, '2.0%')
})

test('procs: name falls back to command, and non-finite numbers print a dash', () => {
  const processes = [{ command: '/usr/bin/llama-server', cpuPercent: NaN, memPercent: undefined }]
  const m = plain(PhoneDetail.model('x', withSample({ processes })))
  assert.deepEqual(m.procs, [{ name: '/usr/bin/llama-server', cpu: '—', mem: '—' }])
})

test('procs: a program alive under two seconds is left out, whatever CPU figure it reports', () => {
  const processes = [
    { name: 'ps', cpuPercent: 200, memPercent: 0, elapsedSecs: 0 },
    { name: 'health-check', cpuPercent: 530, memPercent: 0, elapsedSecs: 1 },
    { name: 'llama-server', cpuPercent: 37, memPercent: 10.3, elapsedSecs: 2 },
    { name: 'no-age', cpuPercent: 5, memPercent: 0.1 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ processes })))
  assert.deepEqual(m.procs.map((p) => p.name), ['llama-server', 'no-age'])
})

test('nets: an idle real link does not hide a busy virtual one', () => {
  const network = [
    { name: 'eth0', rxBytes: 0, txBytes: 0, rxBps: 0, txBps: 0 },
    { name: 'docker0', rxBytes: 5000, txBytes: 100, rxBps: 10, txBps: 0 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ network })))
  assert.deepEqual(m.nets.map((n) => n.name), ['docker0'])
})

test('a name that is not text never reaches the page as an object', () => {
  const m = plain(PhoneDetail.model('x', withSample({
    processes: [{ name: { a: 1 }, command: ['x'], cpuPercent: 5, elapsedSecs: 100 }],
    disks: [{ name: { a: 1 }, mount: 7, capTotal: 1000, capUsed: 10, capPercent: 1 }],
  })))
  assert.equal(m.procs[0].name, '?')
  assert.equal(m.disks[0].name, '?')
})

test('a null entry in the GPU list is skipped instead of stopping the page', () => {
  const m = plain(PhoneDetail.model('x', withSample({ gpus: [null, { index: 1, name: 'RTX 3090', util: 5, memUsed: 1073741824, memTotal: 2147483648 }] })))
  assert.equal(m.state, 'ok')
  assert.deepEqual(m.card.gpus.map((g) => g.name), ['RTX 3090'])
})

test('procs: a process with a non-finite cpuPercent counts as 0 in the sort', () => {
  const processes = [
    { name: 'bad', cpuPercent: NaN, memPercent: 1 },
    { name: 'low', cpuPercent: 0.2, memPercent: 1 },
  ]
  const m = plain(PhoneDetail.model('x', withSample({ processes })))
  assert.deepEqual(m.procs.map((p) => p.name), ['low', 'bad'])
})

test('procCount with procStats gives the total, without it gives empty text', () => {
  assert.equal(plain(PhoneDetail.model('x', FULL)).procCount, '604 processes')
  assert.equal(plain(PhoneDetail.model('x', withSample({ procStats: undefined }))).procCount, '')
  assert.equal(plain(PhoneDetail.model('x', withSample({ procStats: { total: 'many' } }))).procCount, '')
})

test('an ok sample with almost nothing in it does not throw and has no NaN', () => {
  const m = plain(PhoneDetail.model('x', { host: 'x', ok: true }))
  assert.equal(m.state, 'ok')
  assert.equal(m.sysLine, '')
  assert.equal(m.cpuLine, '')
  assert.equal(m.memLine, '')
  assert.deepEqual(m.cores, [])
  assert.deepEqual(m.disks, [])
  assert.deepEqual(m.nets, [])
  assert.deepEqual(m.procs, [])
  assertNoNaN(m)
})

test('a sample with nulls in every list field does not throw', () => {
  const bad = withSample({ cpu: null, memory: null, hostinfo: null, disks: null, network: null, processes: null, procStats: null })
  const m = plain(PhoneDetail.model('x', bad))
  assert.equal(m.state, 'ok')
  assert.equal(m.cpuLine, '')
  assert.deepEqual(m.procs, [])
  assertNoNaN(m)
})
