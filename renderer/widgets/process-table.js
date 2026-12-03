// Process table widget — hidden by default, toggled per-host.
// Enhanced for guiHTOP with system process columns: PID, USER, CPU%, MEM%, RSS, STATE, TIME, COMMAND.

const ProcessTable = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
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
      const [pid, user, cpu, mem, rss, state, time, cmd] = LegacyProcesses.processCells(p)

      return `
      <tr>
        <td class="proc-pid num">${pid}</td>
        <td class="proc-user">${esc(user)}</td>
        <td class="proc-cpu num">${cpu}</td>
        <td class="proc-memp num">${mem}</td>
        <td class="proc-rss num">${rss}</td>
        <td class="proc-state">${stateBadge(state)}</td>
        <td class="proc-time num">${time}</td>
        <td class="proc-name" title="${esc(p.command || '')}">${esc(cmd)}</td>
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
