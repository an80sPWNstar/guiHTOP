// Shared C4 Corvette readings and segment thresholds for Electron and Qt.

function corvetteSize(kb) {
  if (kb == null) return '—'
  if (kb >= 1073741824) return (kb / 1073741824).toFixed(1) + 'T'
  if (kb >= 1048576) return (kb / 1048576).toFixed(1) + 'G'
  return Math.round(kb / 1024) + 'M'
}

function corvetteUptime(secs) {
  if (secs == null) return '—'
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  return d > 0 ? `${d}d ${h}h` : `${h}h`
}

function corvetteSegments(count, max, value, firstLimit, secondLimit, middle, last) {
  return Array.from({ length: count }, (_, index) => {
    const position = Math.round((index / (count - 1)) * max)
    let color = null
    if (value != null && position <= value) {
      color = position < firstLimit ? '#00D4AA' : position < secondLimit ? middle : last
    }
    return { position, color }
  })
}

function corvetteValues(data) {
  const cpu = data?.cpu || {}
  const mem = data?.memory || {}
  const sys = data?.system || {}
  // Windows hosts have no load average. Treat a missing first sample as a dash.
  const load = Array.isArray(sys.loadAvg) ? sys.loadAvg[0] : null

  return {
    hostname: sys.hostname || data?.host || '',
    uptime: 'up ' + corvetteUptime(sys.uptime),
    model: cpu.model && cpu.model !== 'Unknown CPU' ? cpu.model.split('@')[0].trim() : '',
    load: Number.isFinite(load) ? `LOAD ${load.toFixed(2)}` : 'LOAD —',
    cpu: cpu.usage != null ? String(Math.round(cpu.usage)) : '—',
    temperature: cpu.temp != null ? cpu.temp + '°C' : '—',
    memory: corvetteSize(mem.used) + ' / ' + corvetteSize(mem.total),
    wedge: corvetteSegments(30, 100, cpu.usage, 50, 85, '#4C9AFF', '#F5A623'),
    coolant: corvetteSegments(12, 120, cpu.temp, 50, 75, '#F5A623', '#FF4757'),
    fuel: corvetteSegments(14, 100, mem.percent, 50, 80, '#F5A623', '#FF4757'),
  }
}

const CorvetteFormat = { corvetteValues }
