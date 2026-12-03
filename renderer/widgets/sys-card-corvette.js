// System metrics card — C4 Corvette dashboard skin.
// CPU = tachometer wedge, Memory = fuel gauge, Load = secondary display.

const SysCardCorvette = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  function renderSegments(segments, cls, role, attribute) {
    return segments.map(({ position }) =>
      `<div class="${cls}" data-role="${role}" data-${attribute}="${position}"></div>`
    ).join('')
  }

  function render(sysData, compact) {
    const values = CorvetteFormat.corvetteValues(sysData)
    const cls = compact ? 'corvette-card compact' : 'corvette-card'
    const wedgeBars = renderSegments(values.wedge, 'cv-wedge-bar', 'wedge-bar', 'pos')
    const tempSegs = renderSegments(values.coolant, 'cv-temp-seg', 'temp-seg', 'temp')
    const fuelSegs = renderSegments(values.fuel, 'cv-fuel-seg', 'fuel-seg', 'pct')

    return `
      <div class="${cls}">
        <div class="cv-header">
          <span class="cv-hostname" data-val="hostname">${esc(values.hostname)}</span>
          <span class="cv-uptime" data-val="uptime">${values.uptime}</span>
        </div>
        <div class="cv-body">
          <div class="cv-left">
            <div class="cv-label">RPM x1000</div>
            <div class="cv-wedge">${wedgeBars}</div>
            <div class="cv-scale">
              <span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span>
            </div>
            <div class="cv-readout">
              <span class="cv-readout-val" data-val="cpu">${values.cpu}</span>
              <span class="cv-readout-unit">% CPU</span>
            </div>
          </div>
          <div class="cv-right">
            <div class="cv-label">TEMP</div>
            <div class="cv-temp-gauge">${tempSegs}</div>
            <div class="cv-temp-readout">
              <span data-val="temp">${esc(values.temperature)}</span>
            </div>
            <div class="cv-label cv-label-gap">MEM</div>
            <div class="cv-fuel-gauge">${fuelSegs}</div>
            <div class="cv-fuel-readout">
              <span data-val="mem">${values.memory}</span>
            </div>
          </div>
        </div>
        <div class="cv-footer">
          <span class="cv-footer-item" data-val="load">${values.load}</span>
          <span class="cv-footer-item" data-val="model">${esc(values.model)}</span>
        </div>
      </div>`
  }

  function update(cardEl, sysData) {
    const values = CorvetteFormat.corvetteValues(sysData)
    for (const [field, text] of Object.entries({
      hostname: values.hostname, uptime: values.uptime, load: values.load, model: values.model,
      cpu: values.cpu, temp: values.temperature, mem: values.memory,
    })) {
      const element = cardEl.querySelector(`[data-val="${field}"]`)
      if (element) element.textContent = text
    }

    for (const [role, segments] of Object.entries({
      'wedge-bar': values.wedge, 'temp-seg': values.coolant, 'fuel-seg': values.fuel,
    })) {
      cardEl.querySelectorAll(`[data-role="${role}"]`).forEach((element, index) => {
        element.style.background = segments[index].color ?? 'rgba(255,255,255,0.07)'
      })
    }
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
