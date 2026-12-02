// System metrics card — bar-based skin.
// Compact layout: model line, CPU bar, memory bar, swap bar, load avg row.

const SysCardBars = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  function fmtSize(kb) {
    if (kb == null) return '—'
    if (kb >= 1073741824) return (kb / 1073741824).toFixed(1) + 'T'
    if (kb >= 1048576) return (kb / 1048576).toFixed(1) + 'G'
    return Math.round(kb / 1024) + 'M' // sizes arrive in KB
  }

  function fmtUptime(secs) {
    if (secs == null) return '—'
    const d = Math.floor(secs / 86400)
    const h = Math.floor((secs % 86400) / 3600)
    const m = Math.floor((secs % 3600) / 60)
    if (d > 0) return `${d}d ${h}h`
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }

  function tempColor(t) {
    if (t == null) return 'rgba(255,255,255,0.7)'
    if (t < 50) return '#94a3b8'
    if (t < 70) return '#fbbf24'
    return '#ef4444'
  }

  // Shared by render and update so the two cannot drift apart.
  function modelLabel(cpu, sys) {
    const name = cpu.model && cpu.model !== 'Unknown CPU' ? cpu.model.split('@')[0].trim() : sys.hostname || ''
    return '◆ ' + name
  }

  function uptimeLabel(sys) {
    return 'up ' + fmtUptime(sys.uptime)
  }

  function cpuLabel(cpu) {
    return `CPU ${cpu.logicalCores ? `(${cpu.logicalCores} threads)` : ''}`
  }

  function memLabel(mem) {
    return `MEM ${fmtSize(mem.used)}/${fmtSize(mem.total)}`
  }

  function swapLabel(swap) {
    return `SWP ${fmtSize(swap.used)}/${fmtSize(swap.total)}`
  }

  // loadAvg is null on Windows hosts, which have no load average: show a dash, not 0.00.
  function loadStr(sys) {
    const la = sys.loadAvg
    if (!Array.isArray(la) || la.length !== 3 || !la.every(Number.isFinite)) return '—'
    return la.map(n => n.toFixed(2)).join(' ')
  }

  function render(sysData, compact) {
    const cpu = sysData.cpu || {}
    const mem = sysData.memory || {}
    const swap = sysData.swap || {}
    const sys = sysData.system || {}
    const cls = compact ? 'bar-card compact' : 'bar-card'
    const cpuPct = cpu.usage != null ? cpu.usage : 0
    const tempStr = cpu.temp != null ? `${cpu.temp}°C` : '—'

    return `
      <div class="${cls}">
        <div class="bar-top">
          <span class="bar-model" data-val="model">${esc(modelLabel(cpu, sys))}</span>
          <span class="bar-clock" data-val="uptime">${uptimeLabel(sys)}</span>
        </div>
        <div class="bar-main">
          <span class="bar-label" data-val="threads">${cpuLabel(cpu)}</span>
          <span class="bar-temp" data-val="temp">🌡 ${esc(tempStr)}</span>
        </div>
        <div class="bar-row">
          <div class="bar-track">
            <div class="bar-fill" data-fill="cpu"></div>
          </div>
          <span class="bar-pct" data-val="cpu">${Math.round(cpuPct)}%</span>
        </div>
        <div class="bar-sub">
          <span class="bar-sub-lbl" data-val="mem-lbl">${memLabel(mem)}</span>
          <div class="bar-track bar-track-sm">
            <div class="bar-fill bar-fill-mem" data-fill="mem"></div>
          </div>
          <span class="bar-sub-val" data-val="mem">${esc(mem.percent || 0)}%</span>
        </div>
        ${swap.total > 0 ? `
        <div class="bar-sub">
          <span class="bar-sub-lbl" data-val="swap-lbl">${swapLabel(swap)}</span>
          <div class="bar-track bar-track-sm">
            <div class="bar-fill bar-fill-swap" data-fill="swap"></div>
          </div>
          <span class="bar-sub-val" data-val="swap">${esc(swap.percent || 0)}%</span>
        </div>` : ''}
        <div class="bar-sub">
          <span class="bar-sub-lbl">LOAD</span>
          <span class="bar-sub-val" data-val="load">${loadStr(sys)}</span>
        </div>
      </div>`
  }

  function update(cardEl, sysData) {
    const cpu = sysData.cpu || {}
    const mem = sysData.memory || {}
    const swap = sysData.swap || {}
    const sys = sysData.system || {}

    const modelEl = cardEl.querySelector('[data-val="model"]')
    if (modelEl) modelEl.textContent = modelLabel(cpu, sys)
    const uptimeEl = cardEl.querySelector('[data-val="uptime"]')
    if (uptimeEl) uptimeEl.textContent = uptimeLabel(sys)
    const threadsEl = cardEl.querySelector('[data-val="threads"]')
    if (threadsEl) threadsEl.textContent = cpuLabel(cpu)

    const cpuFill = cardEl.querySelector('[data-fill="cpu"]')
    if (cpuFill) cpuFill.style.width = (cpu.usage || 0) + '%'

    const cpuText = cardEl.querySelector('[data-val="cpu"]')
    if (cpuText) cpuText.textContent = Math.round(cpu.usage || 0) + '%'

    const tempEl = cardEl.querySelector('[data-val="temp"]')
    if (tempEl) {
      tempEl.textContent = '🌡 ' + (cpu.temp != null ? cpu.temp + '°C' : '—')
      tempEl.style.color = tempColor(cpu.temp)
    }

    const memLbl = cardEl.querySelector('[data-val="mem-lbl"]')
    if (memLbl) memLbl.textContent = memLabel(mem)
    const memFill = cardEl.querySelector('[data-fill="mem"]')
    if (memFill) memFill.style.width = (mem.percent || 0) + '%'
    const memText = cardEl.querySelector('[data-val="mem"]')
    if (memText) memText.textContent = (mem.percent || 0) + '%'

    const swapLbl = cardEl.querySelector('[data-val="swap-lbl"]')
    if (swapLbl) swapLbl.textContent = swapLabel(swap)
    const swapFill = cardEl.querySelector('[data-fill="swap"]')
    if (swapFill) swapFill.style.width = (swap.percent || 0) + '%'
    const swapText = cardEl.querySelector('[data-val="swap"]')
    if (swapText) swapText.textContent = (swap.percent || 0) + '%'

    const loadText = cardEl.querySelector('[data-val="load"]')
    if (loadText) loadText.textContent = loadStr(sys)
  }

  function renderError(hostLabel, errorMsg) {
    return `
      <div class="bar-card bar-card-error">
        <div class="bar-top">
          <span class="bar-model">◆ ${esc(hostLabel)}</span>
        </div>
        <div class="bar-main">
          <span class="bar-label bar-label-error">Error</span>
        </div>
        <div class="bar-error-msg">${esc(errorMsg)}</div>
      </div>`
  }

  return { render, update, renderError }
})()
