// Contract tests for the collector layer (node:test — no test dependencies).
// Run with `npm test`. These lock down docs/dash-spec.md §2: the payload the
// renderer is written against.

const test = require('node:test')
const assert = require('node:assert/strict')

const parse = require('../src/collectors/linux-parse')
const cmds = require('../src/collectors/linux-cmds')
const mock = require('../src/collectors/mock')
const { startHost } = require('../src/collectors/service')

// ── Fixtures: real /proc + tool output, trimmed ────────────────

const DF_TEXT = [
  '/dev/nvme0n1p1 1063256064 6291456 1056964608 1% /boot/efi',
  '/dev/nvme0n1p2 981757726720 442127187968 489632538624 48% /',
  '/dev/md0 15998932992000 6710886400000 9288046592000 42% /srv/raid',
  '/dev/mmcblk0p2 62277025792 22548578304 39728447488 37% /',
  '/dev/mapper/vg0-data 2147483648000 1073741824000 1073741824000 50% /data',
  '/dev/sda1 not-a-number 5 5 5% /junk',
].join('\n')

const GPU_TEXT = [
  'NVIDIA GeForce RTX 2080 SUPER, 12, 5640, 8192, 47',
  'Tesla P100-PCIE-16GB, 82, 15360, 16384, 68',
  'Tesla P100-PCIE-16GB, [N/A], 15360, 16384, [Not Supported]',
].join('\n')

const HOST_INFO_TEXT = [
  '===OSRELEASE===',
  'NAME="Ubuntu"',
  'VERSION="24.04.2 LTS (Noble Numbat)"',
  'PRETTY_NAME="Ubuntu 24.04.2 LTS"',
  '===KERNEL===',
  '6.8.0-49-generic',
  '===ARCH===',
  'x86_64',
  '===IP===',
  '192.168.1.70 172.17.0.1',
].join('\n')

// pid ppid user pcpu pmem rss stat pri ni vsz etime nlwp args...
const PS_TEXT = [
  '   1244       1 root      0.1  0.1  43008 Ss    19   0  15360    12:04    1 /usr/sbin/sshd -D',
  '  41772   38017 dev    1487.3 61.2 30513152 Rl   19   0 41943040 6-01:12:44 33 /usr/local/bin/llama-server --model Qwen3.6-35B-A3B-Q8_0.gguf --ctx-size 65536',
  '     12       2 root      0.0  0.0      0 I<    -1 -20      0 87-19:40:11  1 [kworker/0:1H-kblockd]',
  '  39990   38017 dev       0.0  0.0      0 Z     19   0      0     0:00    1 [llama-bench] <defunct>',
].join('\n')

const SYS_TEXT = [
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
  '1231582.44 29003245.12',
  '===DISKSTATS===',
  ' 259  0 nvme0n1 100 0 4000 50 200 0 8000 60 0 700 800',
  '   9  0 md0 10 0 400 5 20 0 800 6 0 70 80',
  ' 179  0 mmcblk0 5 0 200 2 10 0 400 3 0 30 40',
  '   7  0 loop0 1 0 2 1 1 0 2 1 0 1 1',
  '===NETDEV===',
  'Inter-|   Receive                                                |  Transmit',
  ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets',
  '    lo: 1000 10 0 0 0 0 0 0 1000 10 0 0 0 0 0 0',
  ' enp5s0: 5000000 500 0 0 0 0 0 0 200000 100 0 0 0 0 0 0',
  '===DF===',
  DF_TEXT,
  '===GPU===',
  GPU_TEXT,
  '===PROCCOUNT===',
  '313',
  '4',
].join('\n')

// ── parseDf ───────────────────────────────────────────────────

test('parseDf keys by base device and sums partitions', () => {
  const m = parse.parseDf(DF_TEXT)
  assert.ok(m.nvme0n1, 'nvme partitions collapse to nvme0n1')
  assert.equal(m.nvme0n1.capTotal, 1063256064 + 981757726720)
  assert.equal(m.nvme0n1.capUsed, 6291456 + 442127187968)
  assert.equal(m.nvme0n1.mount, '/', 'mount of the largest partition wins')
  assert.ok(m.nvme0n1.capPercent > 40 && m.nvme0n1.capPercent < 50)

  assert.ok(m.md0, 'md device kept as-is')
  assert.ok(m.mmcblk0, 'mmcblk partition collapses')
  assert.equal(m.sda, undefined, 'row with a non-numeric size is skipped')
})

test('parseDf survives empty and garbage input', () => {
  assert.deepEqual(parse.parseDf(''), {})
  assert.deepEqual(parse.parseDf('   \n\n'), {})
  assert.doesNotThrow(() => parse.parseDf('nonsense without fields'))
})

// ── parseGpu ──────────────────────────────────────────────────

test('parseGpu converts MiB to bytes and tolerates N/A', () => {
  const g = parse.parseGpu(GPU_TEXT)
  assert.equal(g.length, 3)
  assert.equal(g[0].index, 0)
  assert.equal(g[0].name, 'GeForce RTX 2080 SUPER', 'leading NVIDIA stripped')
  assert.equal(g[0].util, 12)
  assert.equal(g[0].memTotal, 8192 * 1024 * 1024)
  assert.equal(g[0].memUsed, 5640 * 1024 * 1024)
  assert.equal(g[0].temp, 47)
  assert.equal(g[2].util, null, '[N/A] utilisation becomes null')
  assert.equal(g[2].temp, null, '[Not Supported] temperature becomes null')
})

test('parseGpu returns [] when nvidia-smi is absent', () => {
  assert.deepEqual(parse.parseGpu(''), [])
  assert.deepEqual(parse.parseGpu('   \n  \n'), [])
})

// ── parseHostInfo / parseProcCount ────────────────────────────

test('parseHostInfo prefers PRETTY_NAME and takes the first IP', () => {
  const h = parse.parseHostInfo(HOST_INFO_TEXT)
  assert.equal(h.os, 'Ubuntu 24.04.2 LTS')
  assert.equal(h.kernel, '6.8.0-49-generic')
  assert.equal(h.arch, 'x86_64')
  assert.equal(h.ip, '192.168.1.70')
})

test('parseHostInfo never throws on missing sections', () => {
  const h = parse.parseHostInfo('')
  assert.equal(typeof h.os, 'string')
  assert.equal(h.ip, '')
})

test('parseProcCount discounts the ps process itself', () => {
  assert.deepEqual(parse.parseProcCount('313\n4'), { total: 312, running: 4 })
  assert.deepEqual(parse.parseProcCount(''), { total: 0, running: 0 })
})

// ── parsePsOutput ─────────────────────────────────────────────

test('parsePsOutput reads the new column order with ppid and args', () => {
  const procs = parse.parsePsOutput(PS_TEXT)
  assert.equal(procs.length, 4)

  const sshd = procs[0]
  assert.equal(sshd.pid, 1244)
  assert.equal(sshd.ppid, 1)
  assert.equal(sshd.user, 'root')
  assert.equal(sshd.name, 'sshd', 'name is the basename of argv[0]')
  assert.equal(sshd.args, '-D')
  assert.equal(sshd.state, 'S', 'state is the first char of stat')
  assert.equal(sshd.rss, 43008 * 1024, 'rss reported in bytes')

  const llama = procs[1]
  assert.equal(llama.ppid, 38017)
  assert.ok(llama.cpuPercent > 100, 'threaded process may exceed 100%')
  assert.ok(llama.args.includes('--ctx-size 65536'))
  assert.equal(llama.elapsedSecs, 6 * 86400 + 1 * 3600 + 12 * 60 + 44)

  const kworker = procs[2]
  assert.equal(kworker.name, '[kworker/0:1H-kblockd]', 'kernel thread kept verbatim')

  assert.equal(procs[3].state, 'Z', 'zombie state preserved')
})

// ── parseSysOutput integration ────────────────────────────────

test('parseSysOutput returns every section the spec promises', () => {
  const r = parse.parseSysOutput(SYS_TEXT)
  assert.equal(r.cores.length, 2)
  assert.equal(r.memory.total, 32833436, 'memory stays in kB')
  assert.deepEqual(r.loadAvg, [3.42, 2.96, 2.51])
  assert.ok(r.uptime > 1231582)

  const names = r.disks.map(d => d.name).sort()
  assert.deepEqual(names, ['md0', 'mmcblk0', 'nvme0n1'], 'md/mmcblk included, loop excluded')

  assert.equal(r.network.length, 1, 'loopback excluded')
  assert.equal(r.network[0].name, 'enp5s0')

  assert.ok(r.dfMap.nvme0n1, 'dfMap present')
  assert.equal(r.gpus.length, 3, 'gpus present')
  assert.deepEqual(r.procStats, { total: 312, running: 4 })
})

test('parseSysOutput survives a truncated payload', () => {
  assert.doesNotThrow(() => parse.parseSysOutput('===STAT===\ncpu 1 1 1 1'))
  const r = parse.parseSysOutput('')
  assert.deepEqual(r.gpus, [])
  assert.deepEqual(r.disks, [])
})

// ── command builders ──────────────────────────────────────────

test('killCommand and reniceCommand reject anything but validated integers', () => {
  assert.equal(cmds.killCommand(42, 'TERM').cmd, 'kill -TERM 42')
  assert.deepEqual(cmds.killCommand(42, 'kill').argv, ['kill', ['-KILL', '42']])
  assert.equal(cmds.reniceCommand(42, -5).cmd, 'renice -n -5 -p 42')

  for (const bad of [0, -1, 1.5, '42', null, undefined, NaN, 1e9]) {
    assert.throws(() => cmds.killCommand(bad, 'TERM'), /Invalid PID/, `pid ${String(bad)}`)
  }
  assert.throws(() => cmds.killCommand(42, 'TERM; rm -rf /'), /Invalid signal/)
  assert.throws(() => cmds.killCommand(42, '9'), /Invalid signal/)
  for (const bad of [20, -21, 1.5, '5', null]) {
    assert.throws(() => cmds.reniceCommand(42, bad), /Invalid nice/, `nice ${String(bad)}`)
  }
})

test('command strings contain no shell metacharacters from input', () => {
  const { cmd } = cmds.killCommand(4194304, 'TERM')
  assert.match(cmd, /^kill -TERM \d+$/)
})

// ── mock data ─────────────────────────────────────────────────

function assertContract(p, label) {
  assert.equal(p.host, label)
  assert.equal(p.ok, true)
  assert.equal(typeof p.ts, 'number')
  for (const k of ['system', 'cpu', 'memory', 'swap', 'procStats']) {
    assert.equal(typeof p[k], 'object', `${k} object`)
  }
  assert.ok(Array.isArray(p.disks) && Array.isArray(p.network) && Array.isArray(p.gpus))
  assert.ok(Array.isArray(p.processes) && p.processes.length > 0)
  assert.equal(p.system.loadAvg.length, 3)
  assert.equal(p.cpu.perCore.length, p.cpu.logicalCores)
  assert.ok(p.procStats.total >= p.procStats.running)
  for (const d of p.disks) {
    for (const k of ['readBps', 'writeBps', 'capTotal', 'capUsed', 'capPercent']) {
      assert.ok(k in d, `disk.${k}`)
    }
    assert.ok(d.readBps >= 0 && d.writeBps >= 0)
  }
  for (const n of p.network) {
    assert.ok(n.rxBps >= 0 && n.txBps >= 0)
  }
  for (const g of p.gpus) {
    assert.ok(g.memTotal > 0 && g.memUsed >= 0)
  }
  for (const proc of p.processes) {
    assert.equal(typeof proc.pid, 'number')
    assert.equal(typeof proc.ppid, 'number')
    assert.equal(typeof proc.name, 'string')
    assert.equal(typeof proc.args, 'string')
    assert.notEqual(proc.ppid, proc.pid, 'no self-parenting')
  }
}

test('mock.fetch honours the full contract for any label', () => {
  for (const label of ['llm-server', 'workstation', 'homelab-pi', 'mock-host']) {
    assertContract({ ...mock.fetch(label), host: label, ok: true, ts: Date.now() }, label)
  }
  assert.doesNotThrow(() => mock.fetch(), 'no-arg call still works')
})

test('mock profiles differ per label and at least one has no GPU', () => {
  const labels = ['llm-server', 'workstation', 'homelab-pi']
  const models = new Set(labels.map(l => mock.fetch(l).cpu.model))
  assert.ok(models.size > 1, 'different hosts look like different machines')

  const someLabelHasNoGpu = ['llm-server', 'workstation', 'homelab-pi', 'pi', 'nas', 'router']
    .some(l => mock.fetch(l).gpus.length === 0)
  assert.ok(someLabelHasNoGpu, 'the GPU auto-hide path is reachable in mock mode')
})

test('mock values walk instead of jumping between ticks', () => {
  const a = mock.fetch('llm-server')
  const b = mock.fetch('llm-server')
  assert.ok(Math.abs(b.cpu.usage - a.cpu.usage) < 40, 'cpu usage walks')
  assert.equal(b.cpu.logicalCores, a.cpu.logicalCores, 'core count is stable')
  assert.equal(b.hostinfo.os, a.hostinfo.os, 'host info is stable')
})

// ── service loop ──────────────────────────────────────────────

test('startHost emits contract-shaped payloads and stops cleanly', async () => {
  const seen = []
  const handle = startHost(
    { label: 'test-mock', local: true },
    p => seen.push(p),
    { useMock: true, interval: 30 },
  )
  await new Promise(r => setTimeout(r, 200))
  handle.stop()
  const countAtStop = seen.length
  await new Promise(r => setTimeout(r, 120))

  assert.ok(countAtStop >= 3, `expected several ticks, got ${countAtStop}`)
  assert.equal(seen.length, countAtStop, 'stop() really stops the loop')
  for (const p of seen) assertContract(p, 'test-mock')
})

test('two hosts keep independent state', async () => {
  const byHost = { a: [], b: [] }
  const ha = startHost({ label: 'a', local: true }, p => byHost.a.push(p), { useMock: true, interval: 30 })
  const hb = startHost({ label: 'b', local: true }, p => byHost.b.push(p), { useMock: true, interval: 30 })
  await new Promise(r => setTimeout(r, 200))
  ha.stop(); hb.stop()

  assert.ok(byHost.a.length >= 3 && byHost.b.length >= 3)
  assert.ok(byHost.a.every(p => p.host === 'a'))
  assert.ok(byHost.b.every(p => p.host === 'b'))
})
