// windows-parse.js is pure delta math over raw performance counters, so it is tested with
// hand-built samples and runs on any platform.

const { test } = require('node:test')
const assert = require('node:assert')

const {
  cpuUsage, memoryFrom, networkFrom, disksFrom, processesFrom,
  parseDiskInstance, hostInfoFrom, buildPayload,
} = require('../src/collectors/windows-parse')

const HUNDRED_NS = 1e7
const TS0 = 134317449935222689

// One second later, in 100ns counter units.
const later = (secs) => TS0 + secs * HUNDRED_NS

test('cpuUsage inverts the idle timer and keeps cores in index order', () => {
  // 30% busy => idle accrues 0.7s of the 1s interval.
  const prev = [
    { Name: '_Total', PercentProcessorTime: 0, Timestamp_Sys100NS: TS0 },
    { Name: '0', PercentProcessorTime: 0, Timestamp_Sys100NS: TS0 },
    { Name: '1', PercentProcessorTime: 0, Timestamp_Sys100NS: TS0 },
  ]
  const curr = [
    { Name: '_Total', PercentProcessorTime: 0.7 * HUNDRED_NS, Timestamp_Sys100NS: later(1) },
    { Name: '1', PercentProcessorTime: 0.9 * HUNDRED_NS, Timestamp_Sys100NS: later(1) },
    { Name: '0', PercentProcessorTime: 0.5 * HUNDRED_NS, Timestamp_Sys100NS: later(1) },
  ]

  const out = cpuUsage(curr, prev)
  assert.strictEqual(out.usage, 30)
  assert.deepStrictEqual(out.perCore, [50, 10]) // core 0 then core 1, despite input order
})

test('cpuUsage returns zeros on the first sample and clamps to 0..100', () => {
  const curr = [{ Name: '_Total', PercentProcessorTime: 5, Timestamp_Sys100NS: TS0 }]
  assert.deepStrictEqual(cpuUsage(curr, null), { usage: 0, perCore: [] })

  // A counter that went backwards must not produce a negative or >100 figure.
  const prev = [{ Name: '_Total', PercentProcessorTime: 9 * HUNDRED_NS, Timestamp_Sys100NS: TS0 }]
  const next = [{ Name: '_Total', PercentProcessorTime: 0, Timestamp_Sys100NS: later(1) }]
  const out = cpuUsage(next, prev)
  assert.ok(out.usage >= 0 && out.usage <= 100, `usage out of range: ${out.usage}`)
})

test('memoryFrom keeps kB and derives used from free', () => {
  const { memory, swap } = memoryFrom({
    TotalVisibleMemorySize: 1000,
    FreePhysicalMemory: 250,
    SizeStoredInPagingFiles: 400,
    FreeSpaceInPagingFiles: 300,
  })
  assert.strictEqual(memory.total, 1000)
  assert.strictEqual(memory.used, 750)
  assert.strictEqual(memory.percent, 75)
  assert.strictEqual(memory.available, 250)
  assert.strictEqual(swap.used, 100)
  assert.strictEqual(swap.percent, 25)

  // Absent counters must not produce NaN.
  const empty = memoryFrom(null)
  assert.strictEqual(empty.memory.percent, 0)
  assert.strictEqual(empty.swap.total, 0)
})

test('networkFrom computes per-interface rates and zeroes unknown interfaces', () => {
  const prev = [{ Name: 'nic0', BytesReceivedPersec: 1000, BytesSentPersec: 500 }]
  const curr = [
    { Name: 'nic0', BytesReceivedPersec: 3000, BytesSentPersec: 1500 },
    { Name: 'nic1', BytesReceivedPersec: 7777, BytesSentPersec: 1 },
  ]
  const out = networkFrom(curr, prev, 2)
  assert.strictEqual(out[0].rxBps, 1000) // (3000-1000)/2s
  assert.strictEqual(out[0].txBps, 500)
  assert.strictEqual(out[1].rxBps, 0)    // appeared mid-run
  assert.strictEqual(out[1].rxBytes, 7777)
})

test('parseDiskInstance reads the perf instance naming', () => {
  assert.deepStrictEqual(parseDiskInstance('3 C:'), { index: '3', letters: ['C:'], name: 'C:' })
  assert.deepStrictEqual(parseDiskInstance('0 C: E:').letters, ['C:', 'E:'])
  assert.strictEqual(parseDiskInstance('0 C: E:').name, 'C: E:')
  assert.strictEqual(parseDiskInstance('5').name, 'disk 5') // no letters: unmounted disk
})

test('disksFrom sums volume capacity per physical disk and drops _Total', () => {
  const prev = [{ Name: '0 C: E:', DiskReadBytesPersec: 0, DiskWriteBytesPersec: 0 }]
  const curr = [
    { Name: '0 C: E:', DiskReadBytesPersec: 2e6, DiskWriteBytesPersec: 1e6, DiskReadsPersec: 10, DiskWritesPersec: 4 },
    { Name: '_Total', DiskReadBytesPersec: 9e9, DiskWriteBytesPersec: 9e9 },
  ]
  const volumes = [
    { DeviceID: 'C:', Size: 100, FreeSpace: 40 },
    { DeviceID: 'E:', Size: 100, FreeSpace: 20 },
  ]
  const out = disksFrom(curr, prev, 2, volumes)
  assert.strictEqual(out.length, 1, '_Total must not become a drive row')
  assert.strictEqual(out[0].name, 'C: E:')
  assert.strictEqual(out[0].readBps, 1e6) // 2MB over 2s
  assert.strictEqual(out[0].capTotal, 200)
  assert.strictEqual(out[0].capUsed, 140) // (100-40) + (100-20)
  assert.strictEqual(out[0].capPercent, 70)
  assert.strictEqual(out[0].mount, 'C: E:')
})

test('disksFrom reports null capacity when no volume matches', () => {
  const curr = [{ Name: '4', DiskReadBytesPersec: 0, DiskWriteBytesPersec: 0 }]
  const out = disksFrom(curr, null, 1, [{ DeviceID: 'C:', Size: 10, FreeSpace: 5 }])
  assert.strictEqual(out[0].capTotal, null)
  assert.strictEqual(out[0].capPercent, null)
  assert.strictEqual(out[0].mount, null)
})

test('processesFrom reads ppid, strips instance suffixes and can exceed 100%', () => {
  const base = {
    Frequency_Object: HUNDRED_NS, Timestamp_Object: later(0), ElapsedTime: TS0 - 60 * HUNDRED_NS,
  }
  const prev = [
    { IDProcess: 100, PercentProcessorTime: 0, Timestamp_Sys100NS: TS0, ...base },
    { IDProcess: 200, PercentProcessorTime: 0, Timestamp_Sys100NS: TS0, ...base },
  ]
  const curr = [
    { IDProcess: 0, Name: 'Idle', PercentProcessorTime: 99, Timestamp_Sys100NS: later(1), ...base },
    {
      IDProcess: 100, CreatingProcessID: 4, Name: 'chrome#3', ThreadCount: 12,
      WorkingSetPrivate: 1048576, PercentProcessorTime: 2.5 * HUNDRED_NS,
      Timestamp_Sys100NS: later(1), ...base,
    },
    {
      IDProcess: 200, CreatingProcessID: 100, Name: 'idlevictim', ThreadCount: 1,
      WorkingSetPrivate: 0, PercentProcessorTime: 0, Timestamp_Sys100NS: later(1), ...base,
    },
  ]

  const out = processesFrom(curr, prev, 1024) // 1024 kB total = 1 MiB
  assert.strictEqual(out.length, 2, 'pid 0 must be dropped')

  const chrome = out.find(p => p.pid === 100)
  assert.strictEqual(chrome.ppid, 4)
  assert.strictEqual(chrome.name, 'chrome', 'perf "#3" suffix is not part of the name')
  assert.strictEqual(chrome.cpuPercent, 250, 'threaded process may exceed 100%')
  assert.strictEqual(chrome.memPercent, 100)
  assert.strictEqual(chrome.state, 'R')
  assert.strictEqual(chrome.threads, 12)

  const idle = out.find(p => p.pid === 200)
  assert.strictEqual(idle.cpuPercent, 0)
  assert.strictEqual(idle.state, 'S')
})

test('hostInfoFrom picks the first IPv4 and never throws on missing statics', () => {
  const info = hostInfoFrom({
    os: { Caption: 'Microsoft Windows 11 Enterprise', Version: '10.0.26200', OSArchitecture: '64-bit' },
    ipAddresses: ['fe80::1', '192.168.1.100', '172.16.0.11'],
  })
  assert.strictEqual(info.ip, '192.168.1.100')
  assert.strictEqual(info.os, 'Microsoft Windows 11 Enterprise')
  assert.strictEqual(info.kernel, '10.0.26200')

  const bare = hostInfoFrom(null)
  assert.strictEqual(bare.os, 'Windows')
  assert.strictEqual(bare.ip, '')
})

test('buildPayload honours the host contract and reports no load average', () => {
  const mk = (ts) => ({
    cpu: [{ Name: '_Total', PercentProcessorTime: ts === TS0 ? 0 : 0.5 * HUNDRED_NS, Timestamp_Sys100NS: ts }],
    os: { TotalVisibleMemorySize: 1000, FreePhysicalMemory: 500, SizeStoredInPagingFiles: 0, FreeSpaceInPagingFiles: 0 },
    network: [{ Name: 'nic', BytesReceivedPersec: ts === TS0 ? 0 : 1000, BytesSentPersec: 0 }],
    disks: [{ Name: '0 C:', DiskReadBytesPersec: 0, DiskWriteBytesPersec: 0 }],
    processes: [],
  })
  const statics = {
    hostname: 'WORKSTATION',
    bootTimeMs: 1000,
    os: { Caption: 'Microsoft Windows 11 Enterprise', Version: '10.0.26200', OSArchitecture: '64-bit' },
    cpu: { Name: 'AMD Ryzen Threadripper 3960X 24-Core Processor ', NumberOfCores: 24, NumberOfLogicalProcessors: 48, MaxClockSpeed: 3800 },
    volumes: [{ DeviceID: 'C:', Size: 100, FreeSpace: 50 }],
    ipAddresses: ['192.168.1.100'],
  }

  const p = buildPayload('Workstation', mk(TS0), mk(later(1)), statics, [], 61000)

  assert.strictEqual(p.host, 'Workstation')
  assert.strictEqual(p.ok, true)
  assert.strictEqual(p.cpu.usage, 50)
  assert.strictEqual(p.cpu.model, 'AMD Ryzen Threadripper 3960X 24-Core Processor')
  assert.strictEqual(p.cpu.physicalCores, 24)
  assert.strictEqual(p.cpu.logicalCores, 48)
  assert.strictEqual(p.cpu.temp, null)
  assert.strictEqual(p.system.loadAvg, null, 'Windows has no load average to report')
  assert.strictEqual(p.system.uptime, 60)
  assert.strictEqual(p.memory.percent, 50)
  assert.strictEqual(p.network[0].rxBps, 1000)
  assert.strictEqual(p.disks[0].capPercent, 50)
  assert.deepStrictEqual(p.procStats, { total: 0, running: 0 })

  // A missing previous sample must still produce a valid payload.
  const first = buildPayload('Workstation', null, mk(TS0), statics, [], 61000)
  assert.strictEqual(first.ok, true)
  assert.strictEqual(first.cpu.usage, 0)
  assert.strictEqual(first.network[0].rxBps, 0)
})

test('Windows raw samples match the shared native payload fixture', () => {
  const { label, previous, current, statics, timestamp, expected } = require('./fixtures/windows-samples.json')
  assert.deepStrictEqual(buildPayload(label, previous, current, statics, [], timestamp), expected)
})
