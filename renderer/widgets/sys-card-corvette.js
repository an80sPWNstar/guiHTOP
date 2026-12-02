// System metrics card — C4 Corvette dashboard skin.
// CPU = tachometer wedge, Memory = fuel gauge, Load = secondary display.

const SysCardCorvette = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  function fmtUptime(secs) {
    if (secs == null) return '—'
    const d = Math.floor(secs / 86400)
    const h = Math.floor((secs % 86400) / 3600)
    if (d > 0) return `${d}d ${h}h`
    return `${h}h`
  }

  function fmtSize(kb) {
    if (kb == null) return '—'
    if (kb >= 1073741824) return (kb / 1073741824).toFixed(1) + 'T'
    if (kb >= 1048576) return (kb / 1048576).toFixed(1) + 'G'
    return Math.round(kb / 1024) + 'M' // sizes arrive in KB
  }

  // Shared by render and update so the two cannot drift apart.
  function uptimeLabel(sys) {
    return 'up ' + fmtUptime(sys.uptime)
  }

  function hostnameText(sysData) {
    return (sysData.system || {}).hostname || sysData.host || ''
  }

  function modelText(cpu) {
    return cpu.model && cpu.model !== 'Unknown CPU' ? cpu.model.split('@')[0].trim() : ''
  }

  // loadAvg is null on Windows hosts, which have no load average: show a dash, not 0.00.
  function loadLabel(sys) {
    const la = sys.loadAvg
    if (!Array.isArray(la) || !Number.isFinite(la[0])) return 'LOAD —'
    return `LOAD ${la[0].toFixed(2)}`
  }

  function render(sysData, compact) {
    const cpu = sysData.cpu || {}
    const mem = sysData.memory || {}
    const sys = sysData.system || {}
    const cls = compact ? 'corvette-card compact' : 'corvette-card'

    // Wedge bars: 30 segments for 0-100% CPU
    const wedgeBars = Array.from({ length: 30 }, (_, i) => {
      const pos = (i / 29) * 100
      return `<div class="cv-wedge-bar" data-role="wedge-bar" data-pos="${Math.round(pos)}"></div>`
    }).join('')

    // Temp segments: 12 segments for 0-120°C
    const tempSegs = Array.from({ length: 12 }, (_, i) => {
      const t = (i / 11) * 120
      return `<div class="cv-temp-seg" data-role="temp-seg" data-temp="${Math.round(t)}"></div>`
    }).join('')

    // Fuel segments: 14 segments for memory %
    const fuelSegs = Array.from({ length: 14 }, (_, i) => {
      const p = (i / 13) * 100
      return `<div class="cv-fuel-seg" data-role="fuel-seg" data-pct="${Math.round(p)}"></div>`
    }).join('')

    return `
      <div class="${cls}">
        <div class="cv-header">
          <span class="cv-hostname" data-val="hostname">${esc(hostnameText(sysData))}</span>
          <span class="cv-uptime" data-val="uptime">${uptimeLabel(sys)}</span>
        </div>
        <div class="cv-body">
          <div class="cv-left">
            <div class="cv-label">RPM x1000</div>
            <div class="cv-wedge">${wedgeBars}</div>
            <div class="cv-scale">
              <span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span>
            </div>
            <div class="cv-readout">
              <span class="cv-readout-val" data-val="cpu">${cpu.usage != null ? Math.round(cpu.usage) : '—'}</span>
              <span class="cv-readout-unit">% CPU</span>
            </div>
          </div>
          <div class="cv-right">
            <div class="cv-label">TEMP</div>
            <div class="cv-temp-gauge">${tempSegs}</div>
            <div class="cv-temp-readout">
              <span data-val="temp">${cpu.temp != null ? esc(cpu.temp + '°C') : '—'}</span>
            </div>
            <div class="cv-label cv-label-gap">MEM</div>
            <div class="cv-fuel-gauge">${fuelSegs}</div>
            <div class="cv-fuel-readout">
              <span data-val="mem">${fmtSize(mem.used)} / ${fmtSize(mem.total)}</span>
            </div>
          </div>
        </div>
        <div class="cv-footer">
          <span class="cv-footer-item" data-val="load">${loadLabel(sys)}</span>
          <span class="cv-footer-item" data-val="model">${esc(modelText(cpu))}</span>
        </div>
      </div>`
  }

  function update(cardEl, sysData) {
    const cpu = sysData.cpu || {}
    const mem = sysData.memory || {}
    const sys = sysData.system || {}

    // Header hostname and uptime, footer load and model
    const hostEl = cardEl.querySelector('[data-val="hostname"]')
    if (hostEl) hostEl.textContent = hostnameText(sysData)
    const uptimeEl = cardEl.querySelector('[data-val="uptime"]')
    if (uptimeEl) uptimeEl.textContent = uptimeLabel(sys)
    const loadEl = cardEl.querySelector('[data-val="load"]')
    if (loadEl) loadEl.textContent = loadLabel(sys)
    const modelEl = cardEl.querySelector('[data-val="model"]')
    if (modelEl) modelEl.textContent = modelText(cpu)

    // CPU readout
    const cpuVal = cardEl.querySelector('[data-val="cpu"]')
    if (cpuVal) cpuVal.textContent = cpu.usage != null ? Math.round(cpu.usage) : '—'

    // Temp readout
    const tempVal = cardEl.querySelector('[data-val="temp"]')
    if (tempVal) tempVal.textContent = cpu.temp != null ? cpu.temp + '°C' : '—'

    // Mem readout
    const memVal = cardEl.querySelector('[data-val="mem"]')
    if (memVal) memVal.textContent = fmtSize(mem.used) + ' / ' + fmtSize(mem.total)

    // Wedge bars
    const wedgeBars = cardEl.querySelectorAll('[data-role="wedge-bar"]')
    wedgeBars.forEach(bar => {
      const pos = parseFloat(bar.dataset.pos)
      let color = 'rgba(255,255,255,0.07)'
      if (cpu.usage != null && pos <= cpu.usage) {
        if (pos < 50) color = '#00D4AA'
        else if (pos < 85) color = '#4C9AFF'
        else color = '#F5A623'
      }
      bar.style.background = color
    })

    // Temp segments
    const tempSegs = cardEl.querySelectorAll('[data-role="temp-seg"]')
    tempSegs.forEach(seg => {
      const t = parseFloat(seg.dataset.temp)
      let color = 'rgba(255,255,255,0.07)'
      if (cpu.temp != null && t <= cpu.temp) {
        if (t < 50) color = '#00D4AA'
        else if (t < 75) color = '#F5A623'
        else color = '#FF4757'
      }
      seg.style.background = color
    })

    // Fuel segments
    const fuelSegs = cardEl.querySelectorAll('[data-role="fuel-seg"]')
    fuelSegs.forEach(seg => {
      const p = parseFloat(seg.dataset.pct)
      let color = 'rgba(255,255,255,0.07)'
      if (mem.percent != null && p <= mem.percent) {
        if (p < 50) color = '#00D4AA'
        else if (p < 80) color = '#F5A623'
        else color = '#FF4757'
      }
      seg.style.background = color
    })
  }

  function renderError(hostLabel, errorMsg) {
    return `
      <div class="corvette-card corvette-card-error">
        <div class="cv-header">
          <span class="cv-hostname">${esc(hostLabel)}</span>
        </div>
        <div class="cv-body">
          <div class="cv-error">${esc(errorMsg)}</div>
        </div>
      </div>`
  }

  return { render, update, renderError }
})()
