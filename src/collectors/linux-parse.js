// Parse /proc filesystem output into structured metrics.

function num(s) {
  const trimmed = String(s).trim()
  if (trimmed === '' || /^\[.*\]$/.test(trimmed)) return null // "", "[n/a]", "[Not Supported]"
  const n = Number(trimmed)
  return isNaN(n) ? null : n
}

// Shared section splitter: SYS_CMD and HOST_INFO_CMD both emit "===MARKER===\n<body>" blocks.
function extractSection(text, marker) {
  const re = new RegExp(`===${marker}===\\n([\\s\\S]*?)(?=\\n===|$)`)
  const m = text.match(re)
  return m ? m[1].trim() : ''
}

// ── /proc/stat — CPU usage ────────────────────────────────────

function parseCpuStat(statText) {
  // First line: "cpu  user nice system idle iowait irq softirq steal guest guest_nice"
  // Subsequent lines: "cpu0 user nice system idle ..."
  const lines = statText.split('\n')
  const cores = []
  let aggregate = null

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('cpu')) continue
    const parts = trimmed.split(/\s+/)
    const label = parts[0]
    if (label === 'cpu') {
      // Aggregate
      const values = parts.slice(1).map(Number)
      const total = values.reduce((a, b) => a + b, 0)
      const idle = (values[3] || 0) + (values[4] || 0) // idle + iowait
      aggregate = { total, idle }
    } else {
      // Per-core: cpu0, cpu1, ...
      const values = parts.slice(1).map(Number)
      const total = values.reduce((a, b) => a + b, 0)
      const idle = (values[3] || 0) + (values[4] || 0)
      cores.push({ total, idle })
    }
  }
  return { aggregate, cores }
}

// ── /proc/meminfo — Memory & Swap ─────────────────────────────

function parseMeminfo(text) {
  const map = {}
  for (const line of text.split('\n')) {
    const m = line.match(/^(\w+):\s+(\d+)\s*kB/i)
    if (m) map[m[1]] = parseInt(m[2], 10)
  }

  const total = map.MemTotal || 0
  const free = map.MemFree || 0
  const buffers = map.Buffers || 0
  const cached = (map.Cached || 0) + (map.SReclaimable || 0)
  const available = map.MemAvailable || (free + buffers + cached)
  const used = total - available

  const swapTotal = map.SwapTotal || 0
  const swapFree = map.SwapFree || 0
  const swapUsed = swapTotal - swapFree

  return {
    memory: {
      total, used, free, buffers, cached, available,
      percent: total > 0 ? Math.round((used / total) * 1000) / 10 : 0,
    },
    swap: {
      total: swapTotal, used: swapUsed, free: swapFree,
      percent: swapTotal > 0 ? Math.round((swapUsed / swapTotal) * 1000) / 10 : 0,
    },
  }
}

// ── /proc/loadavg ─────────────────────────────────────────────

function parseLoadavg(text) {
  const parts = text.trim().split(/\s+/)
  if (parts.length < 3) return [0, 0, 0]
  return [parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2])]
}

// ── /proc/uptime ──────────────────────────────────────────────

function parseUptime(text) {
  const parts = text.trim().split(/\s+/)
  return parts.length >= 1 ? parseFloat(parts[0]) : 0
}

// ── /proc/diskstats — Disk I/O ─────────────────────────────────

const DISK_NAME_RE = /^(sd[a-z]+|nvme\d+n\d+|vd[a-z]+|xvd[a-z]+|md\d+|mmcblk\d+|hd[a-z]+)$/

function parseDiskstats(text) {
  const lines = text.split('\n')
  const disks = {}

  for (const line of lines) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 14) continue
    // fields: major minor name reads_completed reads_merged sectors_read ms_read
    //         writes_completed writes_merged sectors_written ms_write
    //         ios_in_progress ms_io ms_io_weighted
    const name = parts[2]
    if (!DISK_NAME_RE.test(name)) continue

    disks[name] = {
      name,
      readOps: num(parts[3]) || 0,
      readSectors: num(parts[5]) || 0,
      writeOps: num(parts[7]) || 0,
      writeSectors: num(parts[9]) || 0,
      ioTicks: num(parts[12]) || 0,
    }
  }
  return Object.values(disks)
}

// ── /proc/net/dev — Network I/O ───────────────────────────────

function parseNetdev(text) {
  const lines = text.split('\n')
  const ifaces = []

  // Skip the two header lines
  for (let i = 2; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    const m = line.match(/^(\w+):\s+(.+)/)
    if (!m) continue
    const name = m[1]
    if (name === 'lo') continue // skip loopback

    const parts = m[2].trim().split(/\s+/)
    if (parts.length < 10) continue

    ifaces.push({
      name,
      rxBytes: num(parts[0]) || 0,
      rxPkts: num(parts[1]) || 0,
      txBytes: num(parts[8]) || 0,
      txPkts: num(parts[9]) || 0,
    })
  }
  return ifaces
}

// ── CPU Info: model, cores, freq, temp ────────────────────────

function parseCpuInfo(text) {
  const lines = text.split('\n')
  let model = 'Unknown CPU'
  let physicalCores = 0
  let maxProcessor = 0
  let freq = null
  let temp = null

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('model name')) {
      const m = trimmed.match(/:\s+(.+)/)
      if (m && !model.startsWith('Intel') && !model.startsWith('AMD')) {
        model = m[1].trim()
      }
    }
    if (trimmed.startsWith('cpu cores')) {
      const m = trimmed.match(/:\s+(\d+)/)
      if (m) physicalCores = parseInt(m[1], 10)
    }
    if (trimmed.startsWith('processor')) {
      const m = trimmed.match(/:\s+(\d+)/)
      if (m) {
        const n = parseInt(m[1], 10)
        if (n > maxProcessor) maxProcessor = n
      }
    }
    // Check for freq line: the "cat /sys/.../scaling_cur_freq" output
    if (/^\d+$/.test(trimmed) && freq === null && trimmed.length >= 3) {
      const v = parseInt(trimmed, 10)
      if (v > 100 && v < 10000) freq = v / 1000 // kHz → MHz
    }
    // Check for temp line: the "cat /sys/.../thermal_zone*/temp" output
    if (/^\d+$/.test(trimmed) && freq !== null && temp === null && trimmed.length >= 4) {
      const v = parseInt(trimmed, 10)
      if (v > 100 && v < 150000) temp = Math.round(v / 1000) // millidegrees → °C
    }
  }

  const logicalCores = maxProcessor + 1

  return { model, physicalCores, logicalCores, freq, temp }
}

// ── df -B1 -P — Disk capacity ──────────────────────────────────

// Map a partition device to the base device its capacity should roll up under.
function baseDiskDevice(dev) {
  let m
  if ((m = dev.match(/^(nvme\d+n\d+)p\d+$/))) return m[1]
  if ((m = dev.match(/^(mmcblk\d+)p\d+$/))) return m[1]
  if ((m = dev.match(/^((?:sd|vd|xvd|hd)[a-z]+)\d+$/))) return m[1]
  return dev // md0, mapper/vg-root, anything unrecognised: leave as-is
}

function parseDf(text) {
  const byDevice = {} // base device → accumulated { capTotal, capUsed, mount, mountPartSize }

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('/dev/')) continue
    const parts = trimmed.split(/\s+/)
    if (parts.length < 6) continue

    const total = num(parts[1])
    const used = num(parts[2])
    if (total == null || used == null) continue // non-numeric size row: skip

    const dev = baseDiskDevice(parts[0].slice('/dev/'.length))
    const mount = parts.slice(5).join(' ')

    const acc = byDevice[dev] || { capTotal: 0, capUsed: 0, mount: '', mountPartSize: -1 }
    acc.capTotal += total
    acc.capUsed += used
    if (total > acc.mountPartSize) {
      acc.mount = mount
      acc.mountPartSize = total
    }
    byDevice[dev] = acc
  }

  const result = {}
  for (const [dev, acc] of Object.entries(byDevice)) {
    result[dev] = {
      capTotal: acc.capTotal,
      capUsed: acc.capUsed,
      capPercent: acc.capTotal > 0 ? Math.round((acc.capUsed / acc.capTotal) * 1000) / 10 : 0,
      mount: acc.mount,
    }
  }
  return result
}

// ── nvidia-smi --query-gpu — GPU stats ────────────────────────

function parseGpu(text) {
  const trimmed = text.trim()
  if (!trimmed) return []

  const gpus = []
  const lines = trimmed.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(',').map((s) => s.trim())
    if (parts.length < 5) continue

    const memUsedMiB = num(parts[2])
    const memTotalMiB = num(parts[3])

    const strippedName = parts[0].replace(/^NVIDIA\s+/, '')

    gpus.push({
      index: i,
      name: strippedName || parts[0], // guard "NVIDIA" / "NVIDIA " stripping to ""
      util: num(parts[1]),
      memUsed: memUsedMiB == null ? null : memUsedMiB * 1024 * 1024,
      memTotal: memTotalMiB == null ? null : memTotalMiB * 1024 * 1024,
      temp: num(parts[4]),
    })
  }
  return gpus
}

// ── os-release / uname / hostname -I — Static host info ───────

function parseOsReleaseName(text) {
  const map = {}
  for (const line of text.split('\n')) {
    const m = line.match(/^(\w+)=(.*)$/)
    if (m) map[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1')
  }
  if (map.PRETTY_NAME) return map.PRETTY_NAME
  if (map.NAME) return map.VERSION ? `${map.NAME} ${map.VERSION}` : map.NAME
  return 'Unknown'
}

const IPV4_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/

// `hostname -I`'s first token is not reliably the primary address — it can be
// IPv6 or a docker/bridge address. Prefer the first IPv4-looking token.
function pickIp(ipText) {
  const tokens = ipText.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return ''
  return tokens.find((t) => IPV4_RE.test(t)) || tokens[0]
}

function parseHostInfo(text) {
  const osReleaseText = extractSection(text, 'OSRELEASE')
  const kernel = extractSection(text, 'KERNEL')
  const arch = extractSection(text, 'ARCH')
  const ipText = extractSection(text, 'IP')

  return {
    os: parseOsReleaseName(osReleaseText),
    kernel,
    arch,
    ip: pickIp(ipText),
  }
}

// ── ps -eo stat= | wc -l — Process counts ─────────────────────

function parseProcCount(text) {
  const lines = text.trim().split('\n').map((l) => l.trim())
  let total = parseInt(lines[0], 10)
  const running = parseInt(lines[1], 10)
  if (isNaN(total)) total = 0
  if (total > 0) total -= 1 // the `ps` invocation itself counts as a process
  return { total, running: isNaN(running) ? 0 : running }
}

// ── Process list (ps output) ──────────────────────────────────

function basename(path) {
  const idx = path.lastIndexOf('/')
  return idx === -1 ? path : path.slice(idx + 1)
}

function parsePsOutput(text) {
  const lines = text.split('\n')
  const processes = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split(/\s+/)
    if (parts.length < 12) continue

    // Format: pid ppid user pcpu pmem rss stat pri ni vsz etime nlwp args…
    const pid = num(parts[0])
    const ppid = num(parts[1])
    const user = parts[2]
    const cpuPercent = num(parts[3])
    const memPercent = num(parts[4])
    const rssKb = num(parts[5])
    const state = (parts[6] || '?')[0] // stat field: first char is the state
    const priority = num(parts[7])
    const nice = num(parts[8])
    const vszKb = num(parts[9])
    const etime = parts[10]
    const threads = num(parts[11])
    const rawArgs = parts.slice(12).join(' ')

    if (pid == null) continue

    const spaceIdx = rawArgs.indexOf(' ')
    const argv0 = spaceIdx === -1 ? rawArgs : rawArgs.slice(0, spaceIdx)
    const rest = spaceIdx === -1 ? '' : rawArgs.slice(spaceIdx + 1)
    const isKernelThread = argv0.startsWith('[') && argv0.endsWith(']')
    const name = isKernelThread ? argv0 : basename(argv0)
    const args = rest
    const command = args ? `${name} ${args}` : name

    processes.push({
      pid,
      ppid: ppid || 0,
      user: user || '?',
      cpuPercent,
      memPercent,
      memBytes: (rssKb || 0) * 1024,
      state,
      priority,
      nice,
      vsz: (vszKb || 0) * 1024,
      rss: (rssKb || 0) * 1024,
      elapsedSecs: parseEtime(etime),
      threads,
      name,
      args,
      command,
    })
  }
  return processes
}

function parseEtime(str) {
  if (!str || str === '-') return null
  // Formats: "MM:SS", "HH:MM:SS", "DD-HH:MM:SS"
  const ddMatch = str.match(/^(\d+)-(\d+):(\d+):(\d+)$/)
  if (ddMatch) {
    return parseInt(ddMatch[1]) * 86400 + parseInt(ddMatch[2]) * 3600 +
           parseInt(ddMatch[3]) * 60 + parseInt(ddMatch[4])
  }
  const parts = str.split(':')
  if (parts.length === 3) {
    return parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseInt(parts[2])
  }
  if (parts.length === 2) {
    return parseInt(parts[0]) * 60 + parseInt(parts[1])
  }
  return null
}

// ── Master parser: combine all system output ──────────────────

function parseSysOutput(stdout) {
  const statText = extractSection(stdout, 'STAT')
  const meminfoText = extractSection(stdout, 'MEMINFO')
  const loadavgText = extractSection(stdout, 'LOADAVG')
  const uptimeText = extractSection(stdout, 'UPTIME')
  const diskstatsText = extractSection(stdout, 'DISKSTATS')
  const netdevText = extractSection(stdout, 'NETDEV')
  const dfText = extractSection(stdout, 'DF')
  const gpuText = extractSection(stdout, 'GPU')
  const proccountText = extractSection(stdout, 'PROCCOUNT')

  const { aggregate, cores } = parseCpuStat(statText)
  const { memory, swap } = parseMeminfo(meminfoText)
  const loadAvg = parseLoadavg(loadavgText)
  const uptime = parseUptime(uptimeText)
  const disks = parseDiskstats(diskstatsText)
  const network = parseNetdev(netdevText)
  const dfMap = parseDf(dfText)
  const gpus = parseGpu(gpuText)
  const procStats = parseProcCount(proccountText)

  return {
    aggregate, cores, memory, swap, loadAvg, uptime, disks, network,
    dfMap, gpus, procStats,
  }
}

module.exports = {
  parseSysOutput,
  parseCpuInfo,
  parsePsOutput,
  parseDf,
  parseGpu,
  parseHostInfo,
  parseProcCount,
  DISK_NAME_RE,
}
