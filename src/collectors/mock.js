// Synthetic Linux system data — same shape as real data, for dev without SSH targets (--mock).
// Every host label gets a stable profile (cpu/mem/drives/gpus/os) so different mock hosts look
// like different machines, and every metric walks smoothly tick to tick instead of jumping —
// that's what makes the history graphs in the dashboard look real.

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)) }
function round1(v) { return Math.round(v * 10) / 10 }

// Small random step, pulled gently back toward the profile's baseline so a metric
// wanders instead of drifting off to an extreme and getting stuck there.
function walkPct(prev, base, maxStep) {
  const pulled = prev + (base - prev) * 0.05
  const step = (Math.random() * 2 - 1) * maxStep
  return clamp(pulled + step, 0, 100)
}

function walkRate(prev, cap) {
  const step = (Math.random() * 2 - 1) * Math.max(cap * 0.08, 1024)
  return clamp(prev + step, 0, cap)
}

function hashLabel(label) {
  let h = 0
  for (let i = 0; i < label.length; i++) h = (h * 31 + label.charCodeAt(i)) >>> 0
  return h
}

const GB = 1024 * 1024 * 1024

// ── Per-label profiles ─────────────────────────────────────────
// Index 2 (the Pi) is the required zero-GPU profile — it exercises the GPU
// card's auto-hide path in the single-host view.

const PROFILES = [
  {
    key: 'workstation',
    ipPrefix: '192.168.1.',
    os: 'Ubuntu 24.04.2 LTS', kernel: '6.8.0-49-generic', arch: 'x86_64',
    cpuModel: 'Threadripper 3960X', physicalCores: 12, logicalCores: 24,
    freqBase: 3800, tempBase: 52, cpuBase: 38, uptimeBase: 1234000,
    memTotalKb: 32820429, memBase: 66,
    swapTotalKb: 16777216, swapBase: 12,
    procTotalRange: [280, 340],
    drives: [
      { name: 'nvme0n1', mount: '/', capTotal: 1_000_000_000_000, capPctBase: 44, readCap: 400_000_000, writeCap: 250_000_000 },
      { name: 'sda', mount: '/mnt/data', capTotal: 4_000_000_000_000, capPctBase: 78, readCap: 150_000_000, writeCap: 90_000_000 },
      { name: 'md0', mount: '/mnt/raid', capTotal: 16_000_000_000_000, capPctBase: 42, readCap: 500_000_000, writeCap: 350_000_000 },
    ],
    netRxCap: 250_000_000, netTxCap: 60_000_000,
    gpus: [
      { name: 'RTX 2080 Super', memTotal: 8 * GB, utilBase: 12, tempBase: 47, memUsedPctBase: 70,
        holder: { program: 'ComfyUI', kind: 'sd', pid: 9031, name: 'flux1-dev-fp8', ctx: null, vram: 6.9 * GB } },
      { name: 'Tesla P100 #1', memTotal: 16 * GB, utilBase: 82, tempBase: 68, memUsedPctBase: 94,
        holder: { program: 'llama.cpp', kind: 'llm', pid: 41772, name: 'Qwen3.6-35B-A3B-Q8_0.gguf', ctx: 65536, vram: 15.1 * GB } },
      { name: 'Tesla P100 #2', memTotal: 16 * GB, utilBase: 79, tempBase: 71, memUsedPctBase: 94,
        holder: { program: 'llama.cpp', kind: 'llm', pid: 41772, name: 'Qwen3.6-35B-A3B-Q8_0.gguf', ctx: 65536, vram: 14.8 * GB } },
      { name: 'Tesla P100 #3', memTotal: 16 * GB, utilBase: 84, tempBase: 66, memUsedPctBase: 92,
        holder: { program: 'llama.cpp', kind: 'llm', pid: 41772, name: 'Qwen3.6-35B-A3B-Q8_0.gguf', ctx: 65536, vram: 14.9 * GB } },
    ],
    procs: [
      { pid: 1244, ppid: 1, user: 'root', name: 'sshd', args: '-D', state: 'S', threads: 1, cpuBase: 0.1, memBase: 0.1, rssKb: 4200, vszKb: 98000, elapsedBase: 52400 },
      { pid: 1300, ppid: 1, user: 'root', name: 'rsyslogd', args: '-n', state: 'S', threads: 3, cpuBase: 0.0, memBase: 0.1, rssKb: 3600, vszKb: 26000, elapsedBase: 1234300 },
      { pid: 38017, ppid: 1244, user: 'dev', name: 'bash', args: '', state: 'S', threads: 1, cpuBase: 0.0, memBase: 0.1, rssKb: 9200, vszKb: 21500, elapsedBase: 122 },
      { pid: 41772, ppid: 38017, user: 'dev', name: 'llama-server', args: '--model Qwen3.6-35B-A3B-Q8_0.gguf --ctx-size 65536', state: 'R', threads: 3, cpuBase: 1420, memBase: 61, rssKb: 29800000, vszKb: 41200000, elapsedBase: 22364 },
      { pid: 41780, ppid: 41772, user: 'dev', name: 'llama-server', args: '[worker]', state: 'R', threads: 2, cpuBase: 92, memBase: 0.2, rssKb: 88000, vszKb: 900000, elapsedBase: 2292 },
      { pid: 41781, ppid: 41772, user: 'dev', name: 'llama-server', args: '[worker]', state: 'R', threads: 2, cpuBase: 88, memBase: 0.2, rssKb: 88000, vszKb: 900000, elapsedBase: 2275 },
      { pid: 40233, ppid: 1, user: 'dev', name: 'llama-quantize', args: 'out.gguf Q8_0', state: 'D', threads: 1, cpuBase: 2.1, memBase: 1.4, rssKb: 690000, vszKb: 1200000, elapsedBase: 241 },
      { pid: 39990, ppid: 1, user: 'dev', name: 'llama-bench', args: '<defunct>', state: 'Z', threads: 1, cpuBase: 0, memBase: 0, rssKb: 0, vszKb: 0, elapsedBase: 0 },
    ],
  },
  {
    key: 'desktop',
    ipPrefix: '192.168.1.',
    os: 'Ubuntu 22.04.5 LTS', kernel: '5.15.167-wsl2', arch: 'x86_64',
    cpuModel: 'Ryzen 9 5950X', physicalCores: 16, logicalCores: 32,
    freqBase: 4200, tempBase: 58, cpuBase: 52, uptimeBase: 213780,
    memTotalKb: 67108864, memBase: 47,
    swapTotalKb: 33554432, swapBase: 6,
    procTotalRange: [260, 310],
    drives: [
      { name: 'nvme0n1', mount: '/', capTotal: 2_000_000_000_000, capPctBase: 61, readCap: 600_000_000, writeCap: 400_000_000 },
      { name: 'sdb', mount: '/mnt/backup', capTotal: 10_000_000_000_000, capPctBase: 87, readCap: 180_000_000, writeCap: 120_000_000 },
    ],
    netRxCap: 300_000_000, netTxCap: 80_000_000,
    gpus: [
      { name: 'RTX 4090', memTotal: 24 * GB, utilBase: 91, tempBase: 74, memUsedPctBase: 89,
        holder: { program: 'Ollama', kind: 'llm', pid: 2210, name: 'qwen3:32b', ctx: 32768, vram: 19.7 * GB } },
    ],
    procs: [
      { pid: 902, ppid: 1, user: 'root', name: 'sshd', args: '-D', state: 'S', threads: 1, cpuBase: 0.1, memBase: 0.0, rssKb: 3800, vszKb: 96000, elapsedBase: 9860 },
      { pid: 915, ppid: 1, user: 'root', name: 'cron', args: '', state: 'S', threads: 1, cpuBase: 0.0, memBase: 0.0, rssKb: 2900, vszKb: 19500, elapsedBase: 187200 },
      { pid: 22101, ppid: 902, user: 'dev', name: 'bash', args: '', state: 'S', threads: 1, cpuBase: 0.0, memBase: 0.0, rssKb: 8700, vszKb: 21000, elapsedBase: 340 },
      { pid: 22140, ppid: 22101, user: 'dev', name: 'llama-server', args: '--model Qwen3.6-27B-Q8_0.gguf --ctx-size 131072 --draft mtp', state: 'R', threads: 2, cpuBase: 1140, memBase: 44.8, rssKb: 28700000, vszKb: 39500000, elapsedBase: 34862 },
      { pid: 18333, ppid: 1, user: 'dev', name: 'python3', args: 'ComfyUI/main.py --listen', state: 'R', threads: 6, cpuBase: 74.2, memBase: 9.1, rssKb: 5800000, vszKb: 9600000, elapsedBase: 7397 },
      { pid: 26881, ppid: 1, user: 'dev', name: 'rsync', args: '-a /mnt/e/models backup/', state: 'D', threads: 1, cpuBase: 12.0, memBase: 0.3, rssKb: 190000, vszKb: 420000, elapsedBase: 72 },
      { pid: 25099, ppid: 1, user: 'dev', name: 'comfy-worker', args: '<defunct>', state: 'Z', threads: 1, cpuBase: 0, memBase: 0, rssKb: 0, vszKb: 0, elapsedBase: 0 },
    ],
  },
  {
    key: 'pi',
    ipPrefix: '192.168.1.',
    os: 'Debian 12 (bookworm)', kernel: '6.6.31-rpi', arch: 'aarch64',
    cpuModel: 'BCM2712 (Pi 5)', physicalCores: 4, logicalCores: 4,
    freqBase: 2400, tempBase: 44, cpuBase: 11, uptimeBase: 7595740,
    memTotalKb: 8388608, memBase: 28,
    swapTotalKb: 1048576, swapBase: 2,
    procTotalRange: [130, 155],
    drives: [
      { name: 'mmcblk0', mount: '/', capTotal: 64_000_000_000, capPctBase: 36, readCap: 40_000_000, writeCap: 25_000_000 },
    ],
    netRxCap: 30_000_000, netTxCap: 10_000_000,
    gpus: [], // zero-GPU profile — exercises the auto-hide path
    procs: [
      { pid: 611, ppid: 1, user: 'root', name: 'sshd', args: '-D', state: 'S', threads: 1, cpuBase: 0.0, memBase: 0.1, rssKb: 2900, vszKb: 8800, elapsedBase: 179 },
      { pid: 640, ppid: 1, user: 'root', name: 'cron', args: '', state: 'S', threads: 1, cpuBase: 0.0, memBase: 0.0, rssKb: 1200, vszKb: 6200, elapsedBase: 7565800 },
      { pid: 812, ppid: 611, user: 'pi', name: 'bash', args: '', state: 'S', threads: 1, cpuBase: 0.0, memBase: 0.1, rssKb: 3600, vszKb: 8200, elapsedBase: 44 },
      { pid: 887, ppid: 812, user: 'pihole', name: 'pihole-FTL', args: 'no-daemon', state: 'R', threads: 4, cpuBase: 1.8, memBase: 2.4, rssKb: 190000, vszKb: 410000, elapsedBase: 148930 },
      { pid: 1204, ppid: 1, user: 'homebrid', name: 'node', args: 'homebridge', state: 'S', threads: 5, cpuBase: 3.1, memBase: 6.8, rssKb: 540000, vszKb: 960000, elapsedBase: 65095 },
      { pid: 2210, ppid: 1, user: 'root', name: 'watchdog', args: '<defunct>', state: 'Z', threads: 1, cpuBase: 0, memBase: 0, rssKb: 0, vszKb: 0, elapsedBase: 0 },
      { pid: 2280, ppid: 1, user: 'root', name: 'fsck.check', args: '/dev/mmcblk0p2', state: 'D', threads: 1, cpuBase: 0.4, memBase: 0.1, rssKb: 2100, vszKb: 5400, elapsedBase: 5 },
    ],
  },
]

const DEFAULT_LABEL = 'mock-host'
const STATE = {} // { [hostLabel]: per-label mutable walk state }

// Round-robin, not hash(label) % PROFILES.length: a hash can (and did, for the
// app's two shipped default hosts) collide two labels onto the same profile,
// hiding the zero-GPU machine entirely. Assigning the next unused profile on
// first sight of each label guarantees N<=3 hosts look like N different
// machines, while still being stable for that label for the process lifetime
// (kept alongside it in STATE, never recomputed from the label again).
let nextProfileIndex = 0

function ensureState(label) {
  if (STATE[label]) return STATE[label]
  const profile = PROFILES[nextProfileIndex % PROFILES.length]
  nextProfileIndex += 1
  const ipOctet = 10 + (hashLabel(label) % 200)

  const st = {
    profile,
    ip: profile.ipPrefix + ipOctet,
    lastTs: null,
    uptime: profile.uptimeBase,
    cpuUsage: profile.cpuBase,
    perCore: Array.from({ length: profile.logicalCores }, () => clamp(profile.cpuBase + (Math.random() * 20 - 10), 0, 100)),
    memPercent: profile.memBase,
    swapPercent: profile.swapBase,
    rxBps: profile.netRxCap * 0.1,
    txBps: profile.netTxCap * 0.1,
    rxBytes: 0, txBytes: 0, rxPkts: 0, txPkts: 0,
    drives: {},
    gpus: profile.gpus.map(g => ({ util: g.utilBase, temp: g.tempBase, memUsedPct: g.memUsedPctBase })),
    procTotal: (profile.procTotalRange[0] + profile.procTotalRange[1]) / 2,
    processes: profile.procs.map(p => ({ ...p, cpuPercent: p.cpuBase, memPercent: p.memBase, elapsedSecs: p.elapsedBase })),
  }
  profile.drives.forEach(d => {
    st.drives[d.name] = {
      readBps: d.readCap * 0.15, writeBps: d.writeCap * 0.15,
      readSectors: 0, writeSectors: 0, readOps: 0, writeOps: 0, ioTicks: 0,
      capUsed: Math.round(d.capTotal * d.capPctBase / 100),
    }
  })
  STATE[label] = st
  return st
}

function fetch(label) {
  const st = ensureState(label || DEFAULT_LABEL)
  const profile = st.profile
  const now = Date.now()
  // Clamp dt so a debugger pause or a long gap between calls can't produce
  // an absurd single-tick jump in the walked values.
  const dt = st.lastTs ? clamp((now - st.lastTs) / 1000, 0.05, 5) : 1
  st.lastTs = now

  st.uptime += dt
  st.cpuUsage = walkPct(st.cpuUsage, profile.cpuBase, 5)
  st.perCore = st.perCore.map(v => walkPct(v, profile.cpuBase, 10))
  st.memPercent = walkPct(st.memPercent, profile.memBase, 2)
  st.swapPercent = walkPct(st.swapPercent, profile.swapBase, 1)

  st.rxBps = walkRate(st.rxBps, profile.netRxCap)
  st.txBps = walkRate(st.txBps, profile.netTxCap)
  st.rxBytes += st.rxBps * dt
  st.txBytes += st.txBps * dt
  st.rxPkts += (st.rxBps * dt) / 900
  st.txPkts += (st.txBps * dt) / 900

  const disks = profile.drives.map(d => {
    const ds = st.drives[d.name]
    ds.readBps = walkRate(ds.readBps, d.readCap)
    ds.writeBps = walkRate(ds.writeBps, d.writeCap)
    ds.readSectors += (ds.readBps * dt) / 512
    ds.writeSectors += (ds.writeBps * dt) / 512
    ds.readOps += (ds.readBps * dt) / 4096 + 0.2
    ds.writeOps += (ds.writeBps * dt) / 4096 + 0.1
    ds.ioTicks += dt * 1000 * (0.03 + Math.random() * 0.04)
    // Disks fill, they don't empty on their own — drift capUsed up a hair over time.
    ds.capUsed = clamp(ds.capUsed + d.capTotal * 0.0000002 * dt, 0, d.capTotal)
    return {
      name: d.name,
      readOps: Math.round(ds.readOps),
      readSectors: Math.round(ds.readSectors),
      writeOps: Math.round(ds.writeOps),
      writeSectors: Math.round(ds.writeSectors),
      ioTicks: Math.round(ds.ioTicks),
      readBps: Math.round(ds.readBps),
      writeBps: Math.round(ds.writeBps),
      capTotal: d.capTotal,
      capUsed: Math.round(ds.capUsed),
      capPercent: round1((ds.capUsed / d.capTotal) * 100),
      mount: d.mount,
    }
  })

  const gpus = profile.gpus.map((g, i) => {
    const gs = st.gpus[i]
    gs.util = walkPct(gs.util, g.utilBase, 6)
    gs.temp = clamp(gs.temp + (gs.util - g.utilBase) * 0.02 + (Math.random() * 2 - 1), 30, 92)
    gs.memUsedPct = walkPct(gs.memUsedPct, g.memUsedPctBase, 1)
    return {
      index: i,
      name: g.name,
      util: Math.round(gs.util),
      memUsed: Math.round(g.memTotal * gs.memUsedPct / 100),
      memTotal: g.memTotal,
      temp: Math.round(gs.temp),
      holder: g.holder || null,
    }
  })

  const processes = st.processes.map(p => {
    if (p.state === 'R') p.cpuPercent = clamp(p.cpuPercent + (Math.random() * 10 - 5), 0, p.threads * 100)
    if (p.state !== 'Z') {
      p.memPercent = clamp(p.memPercent + (Math.random() * 0.3 - 0.15), 0, 100)
      p.elapsedSecs += dt
    }
    return {
      pid: p.pid, ppid: p.ppid, user: p.user,
      cpuPercent: round1(p.cpuPercent), memPercent: round1(p.memPercent),
      memBytes: Math.round(p.rssKb * 1024), state: p.state,
      priority: 20, nice: 0, vsz: p.vszKb * 1024, rss: Math.round(p.rssKb * 1024),
      elapsedSecs: Math.round(p.elapsedSecs), threads: p.threads,
      name: p.name, args: p.args,
      command: p.args ? `${p.name} ${p.args}` : p.name,
    }
  })

  st.procTotal = clamp(st.procTotal + (Math.random() * 6 - 3), profile.procTotalRange[0], profile.procTotalRange[1])
  const running = processes.filter(p => p.state === 'R').length + Math.round(1 + Math.random() * 2)

  const memTotalKb = profile.memTotalKb
  const memUsedKb = Math.round(memTotalKb * st.memPercent / 100)
  const memCachedKb = Math.round(memTotalKb * 0.22)
  const memBuffersKb = Math.round(memTotalKb * 0.03)
  const memFreeKb = Math.max(0, memTotalKb - memUsedKb - memCachedKb - memBuffersKb)
  const memAvailKb = memFreeKb + memCachedKb + memBuffersKb

  const swapTotalKb = profile.swapTotalKb
  const swapUsedKb = Math.round(swapTotalKb * st.swapPercent / 100)

  return {
    system: {
      hostname: label || DEFAULT_LABEL,
      uptime: Math.round(st.uptime),
      loadAvg: [
        round1(clamp(st.cpuUsage / 100 * profile.logicalCores * 0.7, 0, profile.logicalCores * 2)),
        round1(clamp(st.cpuUsage / 100 * profile.logicalCores * 0.6, 0, profile.logicalCores * 2)),
        round1(clamp(st.cpuUsage / 100 * profile.logicalCores * 0.5, 0, profile.logicalCores * 2)),
      ],
    },
    cpu: {
      model: profile.cpuModel,
      physicalCores: profile.physicalCores,
      logicalCores: profile.logicalCores,
      usage: round1(st.cpuUsage),
      perCore: st.perCore.map(round1),
      freq: profile.freqBase,
      temp: Math.round(profile.tempBase + (st.cpuUsage - profile.cpuBase) * 0.25),
    },
    memory: { total: memTotalKb, used: memUsedKb, free: memFreeKb, buffers: memBuffersKb, cached: memCachedKb, available: memAvailKb, percent: round1(st.memPercent) },
    swap: { total: swapTotalKb, used: swapUsedKb, free: swapTotalKb - swapUsedKb, percent: round1(st.swapPercent) },
    disks,
    network: [{
      name: 'eth0',
      rxBytes: Math.round(st.rxBytes), rxPkts: Math.round(st.rxPkts),
      txBytes: Math.round(st.txBytes), txPkts: Math.round(st.txPkts),
      rxBps: Math.round(st.rxBps), txBps: Math.round(st.txBps),
    }],
    gpus,
    procStats: { total: Math.round(st.procTotal), running: Math.max(0, running) },
    hostinfo: { os: profile.os, kernel: profile.kernel, arch: profile.arch, ip: st.ip },
    processes,
  }
}

module.exports = { fetch }
