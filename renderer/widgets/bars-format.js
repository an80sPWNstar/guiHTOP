// Shared Bars skin readings for Electron and Qt.

function barsFmtSize(kb) {
  if (kb == null) return '—'
  if (kb >= 1073741824) return (kb / 1073741824).toFixed(1) + 'T'
  if (kb >= 1048576) return (kb / 1048576).toFixed(1) + 'G'
  return Math.round(kb / 1024) + 'M' // sizes arrive in KB
}

function barsFmtUptime(secs) {
  if (secs == null) return '—'
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function barsTempColor(t) {
  if (t == null) return '#ffffff'
  if (t < 50) return '#94a3b8'
  if (t < 70) return '#fbbf24'
  return '#ef4444'
}

// Shared by render and update so the two cannot drift apart.
function barsModelLabel(cpu, sys) {
  const name = cpu.model && cpu.model !== 'Unknown CPU' ? cpu.model.split('@')[0].trim() : sys.hostname || ''
  return '◆ ' + name
}

function barsUptimeLabel(sys) {
  return 'up ' + barsFmtUptime(sys.uptime)
}

function barsCpuLabel(cpu) {
  return `CPU ${cpu.logicalCores ? `(${cpu.logicalCores} threads)` : ''}`
}

function barsMemLabel(mem) {
  return `MEM ${barsFmtSize(mem.used)}/${barsFmtSize(mem.total)}`
}

function barsSwapLabel(swap) {
  return `SWP ${barsFmtSize(swap.used)}/${barsFmtSize(swap.total)}`
}

// loadAvg is null on Windows hosts, which have no load average: show a dash, not 0.00.
function barsLoadStr(sys) {
  const la = sys.loadAvg
  if (!Array.isArray(la) || la.length !== 3 || !la.every(Number.isFinite)) return '—'
  return la.map(n => n.toFixed(2)).join(' ')
}

function barsValues(data) {
  const cpu = data?.cpu || {}
  const mem = data?.memory || {}
  const swap = data?.swap || {}
  const sys = data?.system || {}
  return {
    model: barsModelLabel(cpu, sys),
    uptime: barsUptimeLabel(sys),
    threads: barsCpuLabel(cpu),
    temperature: '🌡 ' + (cpu.temp != null ? cpu.temp + '°C' : '—'),
    temperatureColor: barsTempColor(cpu.temp),
    temperatureOpacity: cpu.temp == null ? 0.7 : 1,
    cpu: cpu.usage || 0,
    memoryLabel: barsMemLabel(mem),
    memory: mem.percent || 0,
    hasSwap: swap.total > 0,
    swapLabel: barsSwapLabel(swap),
    swap: swap.percent || 0,
    load: barsLoadStr(sys),
  }
}

const BarsFormat = { barsValues }
