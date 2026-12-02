// Contract tests for the remote branch of the collector service. ./remote is replaced by a fake
// before service.js is loaded, so these run without any SSH host. Each test uses its own host
// label because service.js keeps per-label state at module level.

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const {
  SYS_CMD, PROC_CMD, CPU_INFO_CMD, HOST_INFO_CMD,
} = require('../src/collectors/linux-cmds')
const { HOLDER_CMD } = require('../src/collectors/gpu-holders')

const fake = {
  calls: [],   // { label, cmd } for every execRemote call
  closes: 0,   // closeHost calls
  handler: null,
  execRemote(hostEntry, cmd) {
    fake.calls.push({ label: hostEntry.label, cmd })
    return fake.handler(hostEntry, cmd)
  },
  closeHost() { fake.closes += 1; return Promise.resolve() },
  closeAll() { return Promise.resolve() },
}

// Stub ./remote before service.js is required, so its `require('./remote')` gets the fake.
const remotePath = path.join(__dirname, '..', 'src', 'collectors', 'remote.js')
require.cache[remotePath] = { id: remotePath, filename: remotePath, loaded: true, exports: fake }

const { startHost } = require('../src/collectors/service')

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function waitFor(cond, timeoutMs = 2000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timed out')
    await sleep(5)
  }
}

function hostFor(label) {
  return { label, host: '10.9.9.9', port: 22, username: 'u', local: false }
}

// A minimal SYS_CMD sample with the section markers the parsers split on. The uptime value is the
// only part a test varies: identical text is the same stream sample, different text is a new one.
function sysText(uptime) {
  return [
    '===STAT===',
    'cpu  100 10 50 800 20 0 5 0 0 0',
    'cpu0 50 5 25 400 10 0 2 0 0 0',
    'cpu1 50 5 25 400 10 0 3 0 0 0',
    '===MEMINFO===',
    'MemTotal:       32833436 kB',
    'MemFree:         1048576 kB',
    'MemAvailable:   10485760 kB',
    'Buffers:          524288 kB',
    'Cached:          8388608 kB',
    'SwapTotal:       8388608 kB',
    'SwapFree:        8000000 kB',
    '===LOADAVG===',
    '3.42 2.96 2.51 4/1234 56789',
    '===UPTIME===',
    `${uptime} 29003245.12`,
    '===DISKSTATS===',
    ' 259  0 nvme0n1 100 0 4000 50 200 0 8000 60 0 700 800',
    '===NETDEV===',
    'Inter-|   Receive                                                |  Transmit',
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets',
    '    lo: 1000 10 0 0 0 0 0 0 1000 10 0 0 0 0 0 0',
    '===DF===',
    '/dev/nvme0n1p2 1000000 400000 600000 40% /',
    '===GPU===',
    '===PROCCOUNT===',
    '313',
    '4',
  ].join('\n')
}

const CPU_COUNT = sysText('0').split('\n').filter(l => /^cpu\d+ /.test(l)).length

const CPU_INFO_TEXT = [
  'model name\t: Test CPU',
  'cpu cores\t: 2',
  'siblings\t: 2',
  'processor\t: 0',
  'processor\t: 1',
].join('\n')

function defaultHandler(uptime = '1000.00') {
  return async (_hostEntry, cmd) => {
    if (cmd === SYS_CMD) return sysText(uptime)
    if (cmd === CPU_INFO_CMD) return CPU_INFO_TEXT
    if (cmd === HOST_INFO_CMD) return ''
    if (cmd === PROC_CMD) return ''
    throw new Error(`unexpected command: ${cmd}`)
  }
}

function countCalls(label, cmd) {
  return fake.calls.filter(c => c.label === label && c.cmd === cmd).length
}

function reset(handler) {
  fake.calls = []
  fake.closes = 0
  fake.handler = handler
}

test('CPU info is requested once, not every tick', async () => {
  const label = 'fake-cpu-once'
  reset(async (hostEntry, cmd) => {
    if (cmd === SYS_CMD) {
      const n = countCalls(hostEntry.label, SYS_CMD)
      return sysText(`${1000 + n}.00`) // a new sample every call, so every tick is published
    }
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  try {
    await waitFor(() => got.length >= 5)
    assert.equal(countCalls(label, CPU_INFO_CMD), 1)
    assert.equal(countCalls(label, HOST_INFO_CMD), 1)
    assert.ok(countCalls(label, SYS_CMD) >= 5)
  } finally {
    handle.stop()
  }
})

test('a repeated sample is not published', async () => {
  const label = 'fake-repeat'
  reset(defaultHandler('2000.00'))
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  try {
    await sleep(150)
    assert.ok(countCalls(label, SYS_CMD) > 3, `SYS_CMD calls: ${countCalls(label, SYS_CMD)}`)
    assert.equal(got.length, 1)
  } finally {
    handle.stop()
  }
})

test('a new sample after repeats is published', async () => {
  const label = 'fake-new-after-repeat'
  reset(async (hostEntry, cmd) => {
    if (cmd === SYS_CMD) {
      const n = countCalls(hostEntry.label, SYS_CMD)
      return sysText(n <= 3 ? '3000.00' : '3001.00')
    }
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  try {
    await waitFor(() => got.length === 2)
    assert.ok(countCalls(label, SYS_CMD) >= 4)
    assert.equal(got.length, 2)
    assert.equal(got[0].ok, true)
    assert.equal(got[1].ok, true)
  } finally {
    handle.stop()
  }
})

test('a failing CPU-info command does not fail the tick', async () => {
  const label = 'fake-cpu-fail'
  reset(async (hostEntry, cmd) => {
    if (cmd === CPU_INFO_CMD) throw new Error('no cpuinfo')
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  try {
    await waitFor(() => got.length >= 1)
    assert.equal(got[0].ok, true)
    assert.equal(got[0].cpu.model, 'Unknown')
    assert.equal(got[0].cpu.logicalCores, CPU_COUNT)
  } finally {
    handle.stop()
  }
})

test('a failing sample reports the error and keeps ticking', async () => {
  const label = 'fake-sys-fail'
  reset(async (hostEntry, cmd) => {
    if (cmd === SYS_CMD) throw new Error('no sample')
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  try {
    await waitFor(() => got.length >= 2)
    for (const p of got) {
      assert.equal(p.ok, false)
      assert.equal(p.error, 'no sample')
    }
  } finally {
    handle.stop()
  }
})

test('stop() closes the host exactly once and stops publishing', async () => {
  const label = 'fake-stop'
  reset(async (hostEntry, cmd) => {
    if (cmd === SYS_CMD) {
      const n = countCalls(hostEntry.label, SYS_CMD)
      return sysText(`${4000 + n}.00`)
    }
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  await waitFor(() => got.length >= 1)
  handle.stop()
  assert.equal(fake.closes, 1)
  const before = got.length
  await sleep(60)
  assert.equal(got.length, before)
})

test('ticks never overlap on a slow host', async () => {
  const label = 'fake-slow'
  let inFlight = 0
  let maxInFlight = 0
  reset(async (hostEntry, cmd) => {
    if (cmd === SYS_CMD) {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        await sleep(40)
        return sysText(`${5000 + countCalls(hostEntry.label, SYS_CMD)}.00`)
      } finally {
        inFlight--
      }
    }
    return defaultHandler()(hostEntry, cmd)
  })
  const handle = startHost(hostFor(label), () => {}, { interval: 10 })
  try {
    await sleep(200)
    assert.equal(maxInFlight, 1)
    assert.ok(countCalls(label, SYS_CMD) >= 2)
  } finally {
    handle.stop()
  }
})

test('stop during the first wait makes no further remote calls', async () => {
  const label = 'fake-stop-first-wait'
  let releaseCpu
  const cpuPending = new Promise(r => { releaseCpu = r })
  reset(async (hostEntry, cmd) => {
    if (cmd === CPU_INFO_CMD) return cpuPending
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  await waitFor(() => countCalls(label, CPU_INFO_CMD) === 1)
  handle.stop()
  releaseCpu(CPU_INFO_TEXT)
  await sleep(50)
  assert.equal(countCalls(label, SYS_CMD), 0)
  assert.equal(countCalls(label, PROC_CMD), 0)
  assert.equal(got.length, 0)
})

test('a host re-added under the same label fetches CPU info again', async () => {
  const label = 'fake-readd'
  const cpuHosts = []
  reset(async (hostEntry, cmd) => {
    if (cmd === CPU_INFO_CMD) cpuHosts.push(hostEntry.host)
    return defaultHandler()(hostEntry, cmd)
  })
  const got1 = []
  const handle1 = startHost(hostFor(label), p => got1.push(p), { interval: 10 })
  await waitFor(() => got1.length >= 1)
  handle1.stop()
  assert.equal(countCalls(label, CPU_INFO_CMD), 1)

  const got2 = []
  const handle2 = startHost({ ...hostFor(label), host: '10.9.9.8' }, p => got2.push(p), { interval: 10 })
  try {
    await waitFor(() => got2.length >= 1)
    assert.equal(countCalls(label, CPU_INFO_CMD), 2)
    assert.deepEqual(cpuHosts, ['10.9.9.9', '10.9.9.8'])
  } finally {
    handle2.stop()
  }
})

test('the VRAM-holder probe makes no second call after stop', async () => {
  const label = 'fake-holder-stop'
  // One GPU line makes parseSysOutput return a GPU, so the holder probe runs on the first tick.
  const sysWithGpu = sysText('6000.00').replace('===GPU===\n', '===GPU===\nNVIDIA RTX A6000, 50, 1024, 49140, 60\n')
  let releaseHolder
  const holderPending = new Promise(r => { releaseHolder = r })
  reset(async (hostEntry, cmd) => {
    if (cmd === SYS_CMD) return sysWithGpu
    if (cmd === HOLDER_CMD) return holderPending
    return defaultHandler()(hostEntry, cmd)
  })
  const got = []
  const handle = startHost(hostFor(label), p => got.push(p), { interval: 10 })
  await waitFor(() => countCalls(label, HOLDER_CMD) === 1)
  handle.stop()
  releaseHolder([
    '===APPS===',
    '1, llama-server, 100, GPU-a',
    '===GPUS===',
    '0, GPU-a',
    '===CMDLINES===',
    '===PID 1',
    'llama-server -m /m/a.gguf --port 8080',
    '',
    '===OLLAMA===',
    '===LMSTUDIO===',
    '',
  ].join('\n'))
  await sleep(50)
  assert.equal(fake.calls.filter(c => c.label === label && c.cmd.includes('/props')).length, 0)
})
