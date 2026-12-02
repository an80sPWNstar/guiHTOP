// Windows performance counters → the same per-host contract the Linux /proc collector emits.
//
// Everything here is pure: it takes two raw samples (see windows.js) and computes rates from the
// deltas, exactly as linux-parse.js does with /proc/stat. Raw counters are used rather than WMI's
// "formatted" classes because formatted ones cost ~10x (they sample twice internally), and because
// owning the delta math means the rate matches the real elapsed time rather than an assumed 1s.
//
// Counter quirks worth knowing:
//  - PercentProcessorTime on Win32_PerfRawData_PerfOS_Processor is an INVERTED timer: the raw
//    value accumulates *idle* 100ns ticks, so busy% is 100 - delta/dt. (Verified against the
//    formatted class: 29.7 computed vs 29 reported.)
//  - The same field on the *process* class is the opposite — cumulative CPU time used — so a
//    multi-threaded process legitimately exceeds 100%, like htop.
//  - Timestamp_Sys100NS is the counter's own clock in 100ns units. Using it (not wall clock)
//    keeps a slow tick from inflating rates.

const HUNDRED_NS = 1e7 // 100ns units per second

// ── Small helpers ─────────────────────────────────────────────

const n = (v) => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)

// Counter deltas must never go negative: a counter can reset when an instance restarts.
const delta = (curr, prev) => {
  const d = n(curr) - n(prev)
  return d > 0 ? d : 0
}

const rate = (currVal, prevVal, dtSecs) => (dtSecs > 0 ? delta(currVal, prevVal) / dtSecs : 0)

// Seconds between two samples, from the counter clock when both have one.
function dtSeconds(currTs, prevTs) {
  const d = n(currTs) - n(prevTs)
  return d > 0 ? d / HUNDRED_NS : 0
}

function byName(rows) {
  const map = {}
  for (const r of rows || []) if (r && r.Name != null) map[String(r.Name)] = r
  return map
}

// ── CPU ───────────────────────────────────────────────────────

// Per-core rows are named "0".."N"; "_Total" is the aggregate. Both use the inverted timer.
function cpuUsage(currRows, prevRows) {
  const prev = byName(prevRows)
  const out = { usage: 0, perCore: [] }
  if (!Array.isArray(currRows)) return out

  const cores = []
  for (const row of currRows) {
    const name = String(row.Name)
    const before = prev[name]
    if (!before) continue

    const dt = dtSeconds(row.Timestamp_Sys100NS, before.Timestamp_Sys100NS)
    if (dt <= 0) continue
    const idleFraction = delta(row.PercentProcessorTime, before.PercentProcessorTime) / (dt * HUNDRED_NS)
    const busy = clamp(100 - idleFraction * 100, 0, 100)

    if (name === '_Total') out.usage = Math.round(busy * 10) / 10
    else cores.push({ index: parseInt(name, 10), busy: Math.round(busy * 10) / 10 })
  }

  cores.sort((a, b) => a.index - b.index)
  out.perCore = cores.map(c => c.busy)
  return out
}

// ── Memory / swap (kB, matching /proc/meminfo and the existing skins) ──

function memoryFrom(os) {
  const total = n(os && os.TotalVisibleMemorySize)
  const free = n(os && os.FreePhysicalMemory)
  const used = total > free ? total - free : 0
  const pageTotal = n(os && os.SizeStoredInPagingFiles)
  const pageFree = n(os && os.FreeSpaceInPagingFiles)
  const pageUsed = pageTotal > pageFree ? pageTotal - pageFree : 0

  return {
    memory: {
      total,
      used,
      free,
      buffers: 0,
      // Windows has no buffers/cached split to report here; "available" is the honest free figure.
      cached: 0,
      available: free,
      percent: total > 0 ? Math.round((used / total) * 1000) / 10 : 0,
    },
    swap: {
      total: pageTotal,
      used: pageUsed,
      free: pageFree,
      percent: pageTotal > 0 ? Math.round((pageUsed / pageTotal) * 1000) / 10 : 0,
    },
  }
}

// ── Network ───────────────────────────────────────────────────

function networkFrom(currRows, prevRows, dt) {
  const prev = byName(prevRows)
  const out = []
  for (const row of currRows || []) {
    const before = prev[String(row.Name)]
    out.push({
      name: String(row.Name),
      rxBytes: n(row.BytesReceivedPersec),
      rxPkts: n(row.PacketsReceivedPersec),
      txBytes: n(row.BytesSentPersec),
      txPkts: n(row.PacketsSentPersec),
      rxBps: before ? rate(row.BytesReceivedPersec, before.BytesReceivedPersec, dt) : 0,
      txBps: before ? rate(row.BytesSentPersec, before.BytesSentPersec, dt) : 0,
    })
  }
  return out
}

// ── Disks ─────────────────────────────────────────────────────

// PhysicalDisk instances are named "<index> <letters>", e.g. "3 C:" or "0 C: E:". The letters are
// what the user recognises, so they become the display name; capacity comes from the volumes.
function parseDiskInstance(instance) {
  const raw = String(instance || '').trim()
  const parts = raw.split(/\s+/)
  const index = /^\d+$/.test(parts[0]) ? parts[0] : null
  const letters = parts.filter(p => /^[A-Za-z]:$/.test(p)).map(p => p.toUpperCase())
  const name = letters.length ? letters.join(' ') : (index != null ? `disk ${index}` : raw)
  return { index, letters, name }
}

function disksFrom(currRows, prevRows, dt, volumes) {
  const prev = byName(prevRows)
  const capByLetter = {}
  for (const v of volumes || []) {
    if (v && v.DeviceID) capByLetter[String(v.DeviceID).toUpperCase()] = v
  }

  const out = []
  for (const row of currRows || []) {
    const instance = String(row.Name)
    if (instance === '_Total') continue // aggregate row: the UI sums per-drive itself

    const { letters, name } = parseDiskInstance(instance)
    const before = prev[instance]

    let capTotal = null
    let capUsed = null
    let capPercent = null
    let mount = null
    const measured = letters.filter(l => capByLetter[l])
    if (measured.length) {
      capTotal = 0
      capUsed = 0
      for (const l of measured) {
        const size = n(capByLetter[l].Size)
        const free = n(capByLetter[l].FreeSpace)
        capTotal += size
        capUsed += size > free ? size - free : 0
      }
      capPercent = capTotal > 0 ? Math.round((capUsed / capTotal) * 1000) / 10 : 0
      mount = measured.join(' ')
    }

    out.push({
      name,
      readOps: n(row.DiskReadsPersec),
      readSectors: 0, // Windows counts bytes, not sectors — rates below are the real figures
      writeOps: n(row.DiskWritesPersec),
      writeSectors: 0,
      ioTicks: 0,
      readBps: before ? rate(row.DiskReadBytesPersec, before.DiskReadBytesPersec, dt) : 0,
      writeBps: before ? rate(row.DiskWriteBytesPersec, before.DiskWriteBytesPersec, dt) : 0,
      capTotal,
      capUsed,
      capPercent,
      mount,
    })
  }
  return out
}

// ── Processes ─────────────────────────────────────────────────

// Perf instance names disambiguate duplicates with "#1", "#2" — the PID is the real identity.
const stripInstanceSuffix = (name) => String(name || '').replace(/#\d+$/, '')

function processesFrom(currRows, prevRows, memTotalKb) {
  const prev = {}
  for (const r of prevRows || []) if (r) prev[n(r.IDProcess)] = r

  const totalBytes = n(memTotalKb) * 1024
  const out = []

  for (const row of currRows || []) {
    const pid = n(row.IDProcess)
    if (pid === 0) continue // the "Idle" pseudo-process and the "_Total" row

    const before = prev[pid]
    let cpuPercent = 0
    if (before) {
      const dt = dtSeconds(row.Timestamp_Sys100NS, before.Timestamp_Sys100NS)
      if (dt > 0) {
        // Cumulative CPU time here, not inverted: a threaded process can exceed 100%.
        const used = delta(row.PercentProcessorTime, before.PercentProcessorTime) / HUNDRED_NS
        cpuPercent = Math.round((used / dt) * 1000) / 10
      }
    }

    const memBytes = n(row.WorkingSetPrivate)
    const freq = n(row.Frequency_Object)
    const elapsedSecs = freq > 0
      ? Math.max(0, Math.round((n(row.Timestamp_Object) - n(row.ElapsedTime)) / freq))
      : 0

    const name = stripInstanceSuffix(row.Name)
    out.push({
      pid,
      ppid: n(row.CreatingProcessID),
      // Process owner needs a per-process GetOwner call (very slow) or elevation, so it is left
      // unknown rather than guessed.
      user: '—',
      cpuPercent,
      memPercent: totalBytes > 0 ? Math.round((memBytes / totalBytes) * 1000) / 10 : 0,
      memBytes,
      // Windows reports no run state per process; the closest honest signal is whether it burned
      // CPU during this interval.
      state: cpuPercent > 0 ? 'R' : 'S',
      priority: 0,
      nice: 0,
      vsz: 0,
      rss: memBytes,
      elapsedSecs,
      threads: n(row.ThreadCount),
      name,
      args: '', // command line is not in the perf class; fetching it per process is too slow
      command: name,
    })
  }

  return out
}

// ── Payload assembly ──────────────────────────────────────────

function hostInfoFrom(statics) {
  const os = statics && statics.os
  const ips = (statics && statics.ipAddresses) || []
  const ipv4 = ips.find(a => /^\d+\.\d+\.\d+\.\d+$/.test(String(a)))
  return {
    os: (os && os.Caption) ? String(os.Caption).trim() : 'Windows',
    kernel: os && os.Version ? String(os.Version) : '',
    arch: os && os.OSArchitecture ? String(os.OSArchitecture) : '',
    ip: ipv4 || '',
  }
}

// `statics` is the cached FULL sample (os/cpu/volumes/boot time); `prev`/`curr` are DELTA samples.
function buildPayload(label, prev, curr, statics, gpus, now) {
  const dt = dtSeconds(
    curr.cpu && curr.cpu[0] && curr.cpu[0].Timestamp_Sys100NS,
    prev && prev.cpu && prev.cpu[0] && prev.cpu[0].Timestamp_Sys100NS
  )

  const { usage, perCore } = cpuUsage(curr.cpu, prev && prev.cpu)
  const { memory, swap } = memoryFrom(curr.os)
  const cpuInfo = (statics && statics.cpu) || {}
  const bootMs = statics && statics.bootTimeMs
  const processes = processesFrom(curr.processes, prev && prev.processes, memory.total)

  return {
    host: label,
    ok: true,
    error: null,
    ts: now,
    hostinfo: hostInfoFrom(statics),
    system: {
      hostname: (statics && statics.hostname) || label,
      uptime: bootMs ? Math.max(0, Math.round((now - bootMs) / 1000)) : 0,
      // Windows keeps no load average. Null so the UI can say so instead of showing a fake 0.00.
      loadAvg: null,
    },
    cpu: {
      model: cpuInfo.Name ? String(cpuInfo.Name).trim() : 'CPU',
      physicalCores: n(cpuInfo.NumberOfCores),
      logicalCores: n(cpuInfo.NumberOfLogicalProcessors) || perCore.length,
      usage,
      perCore,
      freq: n(cpuInfo.MaxClockSpeed), // nominal clock; per-core boost needs another counter
      temp: null,                     // no vendor-independent source on Windows
    },
    memory,
    swap,
    disks: disksFrom(curr.disks, prev && prev.disks, dt, statics && statics.volumes),
    network: networkFrom(curr.network, prev && prev.network, dt),
    gpus: gpus || [],
    procStats: {
      total: processes.length,
      running: processes.filter(p => p.cpuPercent > 0).length,
    },
    processes,
  }
}

module.exports = {
  cpuUsage, memoryFrom, networkFrom, disksFrom, processesFrom,
  parseDiskInstance, hostInfoFrom, buildPayload,
}
