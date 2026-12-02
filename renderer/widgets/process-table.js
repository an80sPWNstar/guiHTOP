// Process table widget — hidden by default, toggled per-host.
// Enhanced for guiHTOP with system process columns: PID, USER, CPU%, MEM%, RSS, STATE, TIME, COMMAND.

const ProcessTable = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  function fmtTime(secs) {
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

  function fmtRss(bytes) {
    if (bytes == null) return '—'
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + 'G'
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(0) + 'M'
    return Math.round(bytes / 1024) + 'K'
  }

  const KNOWN_STATES = ['R', 'S', 'D', 'Z', 'T', 'I']

  function stateBadge(state) {
    const cls = KNOWN_STATES.includes(state) ? `proc-state-badge st-${state}` : 'proc-state-badge'
    return `<span class="${cls}">${esc(state || '?')}</span>`
  }

  function render(processes, sortState) {
    if (!processes || processes.length === 0) {
      return '<div class="proc-empty">No processes running</div>'
    }

    const arrows = {}
    if (sortState && sortState.col) {
      arrows[sortState.col] = sortState.asc ? ' ▲' : ' ▼'
    }

    function th(label, cls) {
      const arrow = arrows[label] || ''
      const sortCls = arrow ? ' sorted' : ''
      return `<th class="${cls}${sortCls}" data-col="${label}">${label}${arrow}</th>`
    }

    const rows = processes.map(p => {
      const pid = p.pid != null ? p.pid : '—'
      const user = p.user != null ? esc(p.user) : '—'
      const cpu = p.cpuPercent != null ? p.cpuPercent.toFixed(1) : '—'
      const mem = p.memPercent != null ? p.memPercent.toFixed(1) : '—'
      const rss = fmtRss(p.rss || p.memBytes)
      const state = stateBadge(p.state)
      const time = fmtTime(p.elapsedSecs)
      const cmd = p.command != null ? esc(p.command.length > 60 ? p.command.slice(0, 57) + '...' : p.command) : '—'

      return `
      <tr>
        <td class="proc-pid num">${pid}</td>
        <td class="proc-user">${user}</td>
        <td class="proc-cpu num">${cpu}</td>
        <td class="proc-memp num">${mem}</td>
        <td class="proc-rss num">${rss}</td>
        <td class="proc-state">${state}</td>
        <td class="proc-time num">${time}</td>
        <td class="proc-name" title="${esc(p.command || '')}">${cmd}</td>
      </tr>`
    }).join('')

    return `
      <table class="proc-table">
        <thead><tr>
          ${th('PID', 'num')}${th('USER', '')}${th('CPU%', 'num')}${th('MEM%', 'num')}${th('RSS', 'num')}${th('STATE', '')}${th('TIME', 'num')}${th('COMMAND', '')}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`
  }

  return { render }
})()
