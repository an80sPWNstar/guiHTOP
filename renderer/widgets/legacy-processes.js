// Shared legacy table formatting and sort order for the desktop renderers.

const PROC_SORT_FIELDS = {
  'PID': 'pid',
  'USER': 'user',
  'CPU%': 'cpuPercent',
  'MEM%': 'memPercent',
  'STATE': 'state',
  'TIME': 'elapsedSecs',
  'COMMAND': 'command',
}

function canSort(column) {
  return Object.prototype.hasOwnProperty.call(PROC_SORT_FIELDS, column)
}

function sortProcesses(processes, { col, asc }) {
  if (!processes || !canSort(col)) return processes
  const field = PROC_SORT_FIELDS[col]
  const sorted = [...processes].sort((a, b) => {
    const va = a[field] != null ? a[field] : (typeof a[field] === 'string' ? '' : -Infinity)
    const vb = b[field] != null ? b[field] : (typeof b[field] === 'string' ? '' : -Infinity)
    if (typeof va === 'string' && typeof vb === 'string') {
      const cmp = va.localeCompare(vb)
      return asc ? cmp : -cmp
    }
    if (va < vb) return asc ? -1 : 1
    if (va > vb) return asc ? 1 : -1
    return 0
  })
  return sorted
}

function legacyProcessTime(secs) {
  if (secs == null) return '—'
  if (secs >= 86400) {
    const days = Math.floor(secs / 86400)
    const remainder = secs % 86400
    const hh = Math.floor(remainder / 3600)
    const mm = Math.floor((remainder % 3600) / 60)
    return `${days}d ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  }
  const hh = Math.floor(secs / 3600)
  const mm = Math.floor((secs % 3600) / 60)
  const ss = secs % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

function legacyProcessRss(bytes) {
  if (bytes == null) return '—'
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + 'G'
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(0) + 'M'
  return Math.round(bytes / 1024) + 'K'
}

function processCells(process) {
  const command = process.command
  return [
    process.pid ?? '—',
    process.user ?? '—',
    process.cpuPercent != null ? process.cpuPercent.toFixed(1) : '—',
    process.memPercent != null ? process.memPercent.toFixed(1) : '—',
    legacyProcessRss(process.rss || process.memBytes),
    process.state || '?',
    legacyProcessTime(process.elapsedSecs),
    command == null ? '—' : command.length > 60 ? command.slice(0, 57) + '...' : command,
  ]
}

const LegacyProcesses = { canSort, sortProcesses, processCells }
