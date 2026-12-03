// System metrics card — bar-based skin.
// Compact layout: model line, CPU bar, memory bar, swap bar, load avg row.

const SysCardBars = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  function render(sysData, compact) {
    const values = BarsFormat.barsValues(sysData)
    const cls = compact ? 'bar-card compact' : 'bar-card'

    return `
      <div class="${cls}">
        <div class="bar-top">
          <span class="bar-model" data-val="model">${esc(values.model)}</span>
          <span class="bar-clock" data-val="uptime">${values.uptime}</span>
        </div>
        <div class="bar-main">
          <span class="bar-label" data-val="threads">${values.threads}</span>
          <span class="bar-temp" data-val="temp">${esc(values.temperature)}</span>
        </div>
        <div class="bar-row">
          <div class="bar-track">
            <div class="bar-fill" data-fill="cpu"></div>
          </div>
          <span class="bar-pct" data-val="cpu">${Math.round(values.cpu)}%</span>
        </div>
        <div class="bar-sub">
          <span class="bar-sub-lbl" data-val="mem-lbl">${values.memoryLabel}</span>
          <div class="bar-track bar-track-sm">
            <div class="bar-fill bar-fill-mem" data-fill="mem"></div>
          </div>
          <span class="bar-sub-val" data-val="mem">${esc(values.memory)}%</span>
        </div>
        ${values.hasSwap ? `
        <div class="bar-sub">
          <span class="bar-sub-lbl" data-val="swap-lbl">${values.swapLabel}</span>
          <div class="bar-track bar-track-sm">
            <div class="bar-fill bar-fill-swap" data-fill="swap"></div>
          </div>
          <span class="bar-sub-val" data-val="swap">${esc(values.swap)}%</span>
        </div>` : ''}
        <div class="bar-sub">
          <span class="bar-sub-lbl">LOAD</span>
          <span class="bar-sub-val" data-val="load">${values.load}</span>
        </div>
      </div>`
  }

  function update(cardEl, sysData) {
    const values = BarsFormat.barsValues(sysData)
    for (const [field, text] of Object.entries({
      model: values.model,
      uptime: values.uptime,
      threads: values.threads,
      temp: values.temperature,
      cpu: Math.round(values.cpu) + '%',
      'mem-lbl': values.memoryLabel,
      mem: values.memory + '%',
      'swap-lbl': values.swapLabel,
      swap: values.swap + '%',
      load: values.load,
    })) {
      const element = cardEl.querySelector(`[data-val="${field}"]`)
      if (element) element.textContent = text
    }

    const temp = cardEl.querySelector('[data-val="temp"]')
    if (temp) {
      temp.style.color = values.temperatureColor
      temp.style.opacity = values.temperatureOpacity
    }
    for (const [field, percent] of Object.entries({ cpu: values.cpu, mem: values.memory, swap: values.swap })) {
      const fill = cardEl.querySelector(`[data-fill="${field}"]`)
      if (fill) fill.style.width = percent + '%'
    }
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
