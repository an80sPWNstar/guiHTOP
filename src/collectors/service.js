// Per-host collector service. One poll loop per host; each loop is
// error-isolated so a down host never breaks the others.

const { execFile } = require('child_process')
const { fetchLocal, execLocal, SYS_CMD, CPU_INFO_CMD, PROC_CMD, HOST_INFO_CMD } = require('./linux-cmds')
const { parseSysOutput, parseCpuInfo, parsePsOutput, parseHostInfo } = require('./linux-parse')
const remote = require('./remote')
const { collectLinux, collectWindows } = require('./gpu-holders')
const mock = require('./mock')

const DEFAULT_INTERVAL = 1000
const HOST_INFO_RETRY_MS = 60000 // never hammer a host that just failed host-info

// Runs `tick` repeatedly and never overlaps it. The next tick starts `intervalMs` after the
// previous one STARTED, or straight away when that tick ran longer than the interval: a slow
// tick delays the next one instead of stacking a second on top, which setInterval cannot
// express. The first tick is deferred so the caller holds the handle before it fires. A tick
// that throws or rejects is swallowed and the loop continues. stop() is idempotent; a tick
// already in flight finishes and no further tick is scheduled.
function runLoop(tick, intervalMs) {
  let stopped = false
  let timer = null

  async function run() {
    if (stopped) return
    const startedAt = Date.now()
    try { await tick() } catch (_) { /* a failed tick must not end the loop */ }
    if (!stopped) timer = setTimeout(run, Math.max(0, intervalMs - (Date.now() - startedAt)))
  }

  timer = setTimeout(run, 0)

  return {
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}

// Stateful: track previous CPU ticks per core to compute delta usage %,
// plus previous disk/net counters + timestamp for real elapsed-time rates,
// plus the cached (fetch-once) host info.
const hostState = {} // { [hostLabel]: { cpuPrev, coresPrev, cpuInfo, hostInfo, hostInfoLastAttempt, disksPrev, netPrev, prevTs } }

function cpuUsagePercent(prev, curr) {
  if (!prev || !curr) return 0
  const prevTotal = prev.total || 0
  const prevIdle = prev.idle || 0
  const currTotal = curr.total || 0
  const currIdle = curr.idle || 0
  const totalDelta = currTotal - prevTotal
  const idleDelta = currIdle - prevIdle
  if (totalDelta <= 0) return 0
  const usage = 100 - (idleDelta / totalDelta * 100)
  return Math.max(0, Math.min(100, Math.round(usage * 10) / 10))
}

function coreUsagePcts(prevCores, currCores) {
  if (!prevCores || !currCores || prevCores.length !== currCores.length) {
    return currCores.map(() => 0)
  }
  return currCores.map((c, i) => cpuUsagePercent(prevCores[i], c))
}

// Counter → rate: 0 on first tick (prevVal null), a reset (delta < 0), or dt <= 0.
function rateOf(prevVal, currVal, dt) {
  if (prevVal == null || dt <= 0) return 0
  const delta = currVal - prevVal
  return delta < 0 ? 0 : delta / dt
}

function mergeDiskRates(prevMap, disks, dt) {
  const nextMap = {}
  const out = disks.map(d => {
    const p = prevMap ? prevMap[d.name] : null
    const readBps = Math.round(rateOf(p && p.readSectors, d.readSectors, dt) * 512)
    const writeBps = Math.round(rateOf(p && p.writeSectors, d.writeSectors, dt) * 512)
    nextMap[d.name] = { readSectors: d.readSectors, writeSectors: d.writeSectors }
    return { ...d, readBps, writeBps }
  })
  return { disks: out, nextMap }
}

function mergeNetRates(prevMap, network, dt) {
  const nextMap = {}
  const out = network.map(n => {
    const p = prevMap ? prevMap[n.name] : null
    const rxBps = Math.round(rateOf(p && p.rxBytes, n.rxBytes, dt))
    const txBps = Math.round(rateOf(p && p.txBytes, n.txBytes, dt))
    nextMap[n.name] = { rxBytes: n.rxBytes, txBytes: n.txBytes }
    return { ...n, rxBps, txBps }
  })
  return { network: out, nextMap }
}

// df capacity is keyed by base device name (see parseDf) — null fields when no row matched.
function mergeDf(disks, dfMap) {
  const map = dfMap || {}
  return disks.map(d => {
    const df = map[d.name]
    return {
      ...d,
      capTotal: df ? df.capTotal : null,
      capUsed: df ? df.capUsed : null,
      capPercent: df ? df.capPercent : null,
      mount: df ? df.mount : null,
    }
  })
}

// Fetch host info once per host; retried at most once a minute on failure,
// and a failure here must never fail a tick — caller always catches this.
async function ensureHostInfo(state, hostEntry) {
  if (state.hostInfo) return
  const now = Date.now()
  if (state.hostInfoLastAttempt && now - state.hostInfoLastAttempt < HOST_INFO_RETRY_MS) return
  state.hostInfoLastAttempt = now
  const raw = hostEntry.local ? await execLocal(HOST_INFO_CMD) : await remote.execRemote(hostEntry, HOST_INFO_CMD)
  state.hostInfo = typeof parseHostInfo === 'function' ? parseHostInfo(raw) : null
}

// Remote CPU model/cores: static, so it is asked for once per host over a plain channel instead
// of on every tick. Same once-a-minute retry as host info, and it must never fail a tick.
async function ensureCpuInfo(state, hostEntry) {
  if (state.cpuInfo || hostEntry.local) return
  const now = Date.now()
  if (state.cpuInfoLastAttempt && now - state.cpuInfoLastAttempt < HOST_INFO_RETRY_MS) return
  state.cpuInfoLastAttempt = now
  state.cpuInfo = parseCpuInfo(await remote.execRemote(hostEntry, CPU_INFO_CMD))
}

async function pollLocal() {
  const { sysOut, cpuOut, procOut } = await fetchLocal()
  const parsed = parseSysOutput(sysOut)
  const cpuInfo = parseCpuInfo(cpuOut)
  const processes = parsePsOutput(procOut)

  return { parsed, cpuInfo, processes }
}

// sysOut is returned raw so the tick can tell a repeated stream sample from a new one.
async function pollRemote(hostConfig) {
  const [sysOut, procOut] = await Promise.all([
    remote.execRemote(hostConfig, SYS_CMD),
    remote.execRemote(hostConfig, PROC_CMD),
  ])
  return { sysOut, parsed: parseSysOutput(sysOut), cpuInfo: null, processes: parsePsOutput(procOut) }
}

// ── Windows local host ────────────────────────────────────────

// Windows has no /proc, so the local host is polled through performance counters instead (see
// windows.js). Same loop shape as below — error-isolated, deferred first tick, honest stop() —
// but the payload is assembled by windows-parse.js rather than the /proc parsers.
const STATICS_REFRESH_TICKS = 30 // volumes/boot time barely change; the FULL sample costs more
const HOLDER_EVERY_TICKS = 5 // VRAM attribution shells out and probes — far too costly every tick

function startWindowsHost(hostEntry, onData, interval) {
  // Required lazily so a Linux build never loads the Windows transport.
  const win = require('./windows')
  const { buildPayload } = require('./windows-parse')

  let running = true
  let shell = null
  let prevSample = null
  let statics = null
  let holders = null
  let holdersBusy = false
  let holderShell = null // own PowerShell: GPUMEM takes seconds and the sampler rejects overlap
  let ticks = 0

  async function tick() {
    const ts = Date.now()
    try {
      if (!shell || !shell.alive) {
        shell = win.startShell()
        prevSample = null // counters restart with the shell
        statics = null
        holders = null
      }

      // The statics half of a FULL sample is what makes disks show capacity, so refresh it
      // periodically rather than only once — drives get mounted while the app runs.
      const wantFull = !statics || ticks % STATICS_REFRESH_TICKS === 0
      const [sample, gpus] = await Promise.all([
        shell.request(wantFull ? 'FULL' : 'DELTA'),
        win.fetchGpus(),
      ])
      ticks += 1
      if (sample.statics) statics = sample.statics

      const payload = buildPayload(hostEntry.label, prevSample, sample, statics, gpus, ts)
      prevSample = sample
      // Not awaited: the GPUMEM sample costs seconds and must never hold up the 1s tick. The
      // in-flight guard keeps it to one outstanding request on the shell.
      if (running && gpus.length > 0 && !holdersBusy && (ticks - 1) % HOLDER_EVERY_TICKS === 0) {
        // Shell first: if it throws, the busy flag must not be left set for good.
        if (!holderShell || !holderShell.alive) holderShell = win.startShell()
        holdersBusy = true
        collectWindows({ shell: holderShell, execFile, httpGet: win.httpGet })
          .then((next) => { if (Array.isArray(next)) holders = next })
          .catch(() => { /* keep the previous cache */ })
          .finally(() => { holdersBusy = false })
      }
      if (gpus.length > 0 && holders) {
        payload.gpus = payload.gpus.map((g, i) => ({ ...g, holder: holders[i] || null }))
      }
      if (running) onData(payload)
    } catch (err) {
      if (shell && !shell.alive) shell = null // respawn on the next tick
      if (running) {
        onData({
          host: hostEntry.label,
          ok: false,
          error: err.message || String(err),
          ts,
          hostinfo: null,
          system: { hostname: hostEntry.label, uptime: 0, loadAvg: null },
          cpu: { model: 'Unknown', physicalCores: 0, logicalCores: 0, usage: 0, perCore: [], freq: null, temp: null },
          memory: { total: 0, used: 0, free: 0, buffers: 0, cached: 0, available: 0, percent: 0 },
          swap: { total: 0, used: 0, free: 0, percent: 0 },
          disks: [], network: [], gpus: [],
          procStats: { total: 0, running: 0 }, processes: [],
        })
      }
    }
  }

  const loop = runLoop(tick, interval)

  return {
    stop() {
      running = false
      loop.stop()
      if (shell) shell.stop()
      shell = null
      if (holderShell) holderShell.stop()
      holderShell = null
    },
  }
}

function startHost(hostEntry, onData, { interval = DEFAULT_INTERVAL, useMock = false, localTransport = 'auto' } = {}) {
  // Real local data on Windows comes from performance counters; 'wsl' forces the old path, which
  // reads WSL's /proc instead (see linux-cmds VIA_WSL) and reports the VM, not Windows.
  if (!useMock && hostEntry.local && process.platform === 'win32' && localTransport !== 'wsl') {
    return startWindowsHost(hostEntry, onData, interval)
  }

  let running = true
  let firstPoll = true // CPU info cached after first poll

  // Init host state
  if (!hostState[hostEntry.label]) {
    hostState[hostEntry.label] = {
      cpuPrev: null, coresPrev: null, cpuInfo: null,
      hostInfo: null, hostInfoLastAttempt: 0,
      cpuInfoLastAttempt: 0, lastSysOut: null,
      disksPrev: null, netPrev: null, prevTs: null,
      holders: null, holderTick: 0,
    }
  }

  async function tick() {
    if (useMock) {
      // Mock data is already fully structured (see mock.js) — it owns its own
      // per-label state and rate walking, so just pass it through.
      const result = mock.fetch(hostEntry.label)
      if (running) onData({ ...result, host: hostEntry.label, ok: true, error: null, ts: Date.now() })
      return
    }

    const payload = {
      host: hostEntry.label,
      ok: true,
      error: null,
      ts: Date.now(),
      hostinfo: null,
      system: { hostname: hostEntry.label, uptime: 0, loadAvg: [0, 0, 0] },
      cpu: { model: 'Unknown', physicalCores: 0, logicalCores: 0, usage: 0, perCore: [], freq: null, temp: null },
      memory: { total: 0, used: 0, free: 0, buffers: 0, cached: 0, available: 0, percent: 0 },
      swap: { total: 0, used: 0, free: 0, percent: 0 },
      disks: [],
      network: [],
      gpus: [],
      procStats: { total: 0, running: 0 },
      processes: [],
    }

    const state = hostState[hostEntry.label]
    // Best-effort, cached, throttled on failure — never allowed to fail the tick.
    await Promise.all([
      ensureHostInfo(state, hostEntry).catch(() => {}),
      ensureCpuInfo(state, hostEntry).catch(() => {}),
    ])
    // Stopped while waiting (host edited or removed): any further remote call would sign in again
    // for a host that is gone.
    if (!running) return
    payload.hostinfo = state.hostInfo

    try {
      const result = hostEntry.local ? await pollLocal() : await pollRemote(hostEntry)
      const { parsed, cpuInfo, processes, sysOut } = result

      // A 1s tick can read the same stream sample twice. Publishing a repeat would report zero CPU
      // and zero I/O, so it is dropped. /proc/uptime moves every 10 ms: identical text can only be
      // the same sample.
      if (!hostEntry.local && sysOut === state.lastSysOut) return
      state.lastSysOut = sysOut

      // Local polls carry CPU info every time; cache the first. Remote hosts get it from ensureCpuInfo.
      if (cpuInfo && (firstPoll || !state.cpuInfo)) {
        state.cpuInfo = cpuInfo
        firstPoll = false
      }

      // Compute CPU usage via delta
      const usage = cpuUsagePercent(state.cpuPrev, parsed.aggregate)
      const perCore = coreUsagePcts(state.coresPrev, parsed.cores)
      state.cpuPrev = parsed.aggregate
      state.coresPrev = parsed.cores

      // Real elapsed-time rates, not an assumed 1s interval
      const nowTs = Date.now()
      const dt = state.prevTs ? (nowTs - state.prevTs) / 1000 : 0
      const { disks: disksWithRates, nextMap: disksNextMap } = mergeDiskRates(state.disksPrev, parsed.disks, dt)
      const { network: netWithRates, nextMap: netNextMap } = mergeNetRates(state.netPrev, parsed.network, dt)
      state.disksPrev = disksNextMap
      state.netPrev = netNextMap
      state.prevTs = nowTs

      payload.system.uptime = parsed.uptime
      payload.system.loadAvg = parsed.loadAvg
      const info = state.cpuInfo
      payload.cpu.logicalCores = info ? info.logicalCores : parsed.cores.length
      if (info) {
        payload.cpu.model = info.model
        payload.cpu.physicalCores = info.physicalCores
        payload.cpu.freq = info.freq
        payload.cpu.temp = info.temp
      }
      payload.cpu.usage = usage
      payload.cpu.perCore = perCore
      payload.memory = parsed.memory
      payload.swap = parsed.swap
      payload.disks = mergeDf(disksWithRates, parsed.dfMap)
      payload.network = netWithRates
      payload.gpus = parsed.gpus || []
      if (payload.gpus.length > 0) {
        state.holderTick = (state.holderTick || 0) + 1
        // Not awaited: two extra round trips on the pooled connection must not stretch the tick. One in flight at a time.
        if (running && !state.holdersBusy && state.holderTick % HOLDER_EVERY_TICKS === 1) {
          state.holdersBusy = true
          // The probe makes a second call after the first returns; refuse it once the host is stopped.
          collectLinux((cmd) => {
            if (!running) return Promise.reject(new Error('host stopped'))
            return hostEntry.local ? execLocal(cmd) : remote.execRemote(hostEntry, cmd)
          })
            .then((next) => { if (Array.isArray(next)) state.holders = next })
            .catch(() => { /* keep the previous cache */ })
            .finally(() => { state.holdersBusy = false })
        }
        payload.gpus = payload.gpus.map((g, i) => ({ ...g, holder: (state.holders && state.holders[i]) || null }))
      }
      payload.procStats = parsed.procStats || { total: 0, running: 0 }
      payload.processes = processes
    } catch (err) {
      payload.ok = false
      payload.error = err.message || String(err)
    }

    if (running) onData(payload)
  }

  const loop = runLoop(tick, interval)

  return {
    stop() {
      running = false
      loop.stop()
      // State is kept per label. A different machine added later under the same label must not
      // inherit this one's CPU model, counters or last sample.
      delete hostState[hostEntry.label]
      // Ends this host's connection and stream and clears its backoff, so an edited host starts clean.
      if (!useMock && !hostEntry.local) remote.closeHost(hostEntry).catch(() => {})
    },
  }
}

function startAll(hosts, onData, opts) {
  const handles = hosts.map(h => startHost(h, onData, opts))
  return {
    stop() { handles.forEach(h => h.stop()) },
  }
}

module.exports = { startHost, startAll, runLoop, DEFAULT_INTERVAL }
