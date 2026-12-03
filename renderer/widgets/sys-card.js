// System metrics card widget — car dashboard cluster gauge for CPU, bars for other metrics.
// Layout: [CPU Gauge center] [Load Avg right] then memory/swap/disk/network bars below.

const SysCard = (() => {
  const MAIN_SIZE = 240

  function prepareCanvas(canvas, cssW, cssH) {
    const dpr = window.devicePixelRatio || 1
    const pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr)
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw; canvas.height = ph
    }
    const ctx = canvas.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)
    return ctx
  }

  // ── HTML helpers ────────────────────────────────
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  // ── Card rendering ──────────────────────────────
  function render(sysData, compact) {
    const values = Gauge.gaugeValues(sysData)
    const cls = compact ? 'sys-card compact' : 'sys-card'

    return `
      <div class="${cls}">
        <div class="sys-header">
          <span class="sys-hostname" data-val="hostname">${esc(values.hostname)}</span>
          <span class="sys-model" data-val="model">${esc(values.model)}</span>
          <span class="sys-uptime" data-val="uptime">${values.uptime}</span>
        </div>
        <div class="gauge-row">
          <div class="gauge-col gauge-col-center">
            <canvas class="gauge-util sys-gauge-lg"></canvas>
          </div>
          <div class="sys-side-stats">
            <div class="sys-load">
              <div class="sys-load-row"><span class="sys-load-label">1m</span><span class="sys-load-val" data-val="load1">—</span></div>
              <div class="sys-load-row"><span class="sys-load-label">5m</span><span class="sys-load-val" data-val="load5">—</span></div>
              <div class="sys-load-row"><span class="sys-load-label">15m</span><span class="sys-load-val" data-val="load15">—</span></div>
            </div>
            <div class="sys-temp-row">
              <span class="sys-temp-label">CPU</span>
              <span class="sys-temp-val" data-val="temp">—</span>
            </div>
          </div>
        </div>
        <div class="sys-bars">
          <div class="sys-bar-row">
            <span class="sys-bar-label">MEM</span>
            <div class="bar-track bar-track-lg">
              <div class="bar-fill bar-fill-mem" data-fill="mem"></div>
            </div>
            <span class="sys-bar-val" data-val="mem">—</span>
          </div>
          ${values.hasSwap ? `
          <div class="sys-bar-row">
            <span class="sys-bar-label">SWAP</span>
            <div class="bar-track bar-track-sm">
              <div class="bar-fill bar-fill-swap" data-fill="swap"></div>
            </div>
            <span class="sys-bar-val" data-val="swap">—</span>
          </div>` : ''}
          <div class="sys-bar-row">
            <span class="sys-bar-label">DISK</span>
            <div class="bar-track bar-track-sm">
              <div class="bar-fill bar-fill-disk" data-fill="disk"></div>
            </div>
            <span class="sys-bar-val" data-val="disk">—</span>
          </div>
        </div>
      </div>`
  }

  function drawGauges(cardEl, sysData) {
    const values = Gauge.gaugeValues(sysData)
    cardEl.style.borderTopColor = values.accent

    const canvas = cardEl.querySelector('.gauge-util')
    if (canvas) {
      const size = canvas.clientWidth || MAIN_SIZE
      Gauge.drawSportGauge(prepareCanvas(canvas, size, size), {
        value: values.cpu, label: 'CPU LOAD', unit: '%', accentColor: values.accent, size,
      })
    }

    for (const [field, text] of Object.entries({
      hostname: values.hostname, model: values.model, uptime: values.uptime,
      load1: values.load[0], load5: values.load[1], load15: values.load[2],
      temp: values.temperature, mem: values.memoryText, swap: values.swapText,
      disk: values.diskText,
    })) {
      const element = cardEl.querySelector(`[data-val="${field}"]`)
      if (element) element.textContent = text
    }

    cardEl.querySelector('[data-val="temp"]').style.color = values.temperatureColor
    cardEl.querySelector('[data-val="mem"]').style.color = values.memoryColor
    for (const [field, percent] of Object.entries({ mem: values.memory, swap: values.swap, disk: values.disk })) {
      const fill = cardEl.querySelector(`[data-fill="${field}"]`)
      if (fill) fill.style.width = percent + '%'
    }
  }

  function renderError(hostLabel, errorMsg) {
    return `
      <div class="sys-card sys-card-error">
        <div class="sys-header">
          <span class="sys-hostname">${esc(hostLabel)}</span>
        </div>
        <div class="error-body">
          <div class="error-icon">!</div>
          <div class="error-msg">${esc(errorMsg)}</div>
        </div>
      </div>`
  }

  return { render, renderError, drawGauges }
})()
