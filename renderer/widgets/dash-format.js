// Shared dashboard formatters for Electron, the browser and Qt.

function fmtBytes(bytes) {
  if (bytes == null || isNaN(bytes)) return '—'
  const units = ['B', 'K', 'M', 'G', 'T']
  let v = bytes
  let i = 0
  while (Math.abs(v) >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return (i === 0 ? Math.round(v) : v.toFixed(1)) + units[i]
}

function fmtRate(bytesPerSec) {
  if (bytesPerSec == null || isNaN(bytesPerSec)) return '—'
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s']
  let v = bytesPerSec
  let i = 0
  while (Math.abs(v) >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return (i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i]
}

function fmtUptime(secs) {
  if (secs == null || isNaN(secs)) return '—'
  const s = Math.max(0, Math.floor(secs))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function fmtClock(secs) {
  if (secs == null || isNaN(secs)) return '—'
  const s = Math.max(0, Math.floor(secs))
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  if (hh > 0) return `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  return `${mm}:${String(ss).padStart(2, '0')}`
}

function vramHolder(holder, includeBytes) {
  if (!holder) return { program: 'idle', kind: 'idle', name: '', context: '', bytes: '' }
  return {
    program: holder.program ?? '',
    kind: holder.kind === 'llm' || holder.kind === 'sd' ? holder.kind : 'other',
    name: holder.name || '',
    context: holder.ctx ? `${Math.round(holder.ctx / 1024)}k ctx` : '',
    bytes: includeBytes && holder.vram != null ? fmtBytes(holder.vram) : '',
  }
}

const DashFormat = { fmtBytes, fmtRate, fmtUptime, fmtClock, vramHolder }
