// System metrics card widget — car dashboard cluster gauge for CPU, bars for other metrics.
// Layout: [CPU Gauge center] [Load Avg right] then memory/swap/disk/network bars below.

const SysCard = (() => {
  const MAIN_SIZE = 240
  const SIDE_W = 140
  const SIDE_H = 140

  // ── Drawing primitives ──────────────────────────
  function clamp01(v) { return Math.max(0, Math.min(1, v)) }

  function disc(ctx, cx, cy, r, fill) {
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fillStyle = fill; ctx.fill()
  }

  function arcStroke(ctx, cx, cy, r, a0, a1, stroke, lw, cap) {
    ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1, false)
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineCap = cap || 'butt'; ctx.stroke()
  }

  function lineDraw(ctx, x0, y0, x1, y1, stroke, lw) {
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1)
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineCap = 'butt'; ctx.stroke()
  }

  function textDraw(ctx, str, x, y, fill, font, align, baseline) {
    ctx.fillStyle = fill; ctx.font = font
    ctx.textAlign = align || 'center'; ctx.textBaseline = baseline || 'middle'
    ctx.fillText(String(str), x, y)
  }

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

  function drawChromeKnob(ctx, cx, cy, size) {
    const cap = ctx.createRadialGradient(cx - 1, cy - 1, 0, cx, cy, size)
    cap.addColorStop(0, '#fff'); cap.addColorStop(0.4, '#ccc'); cap.addColorStop(1, '#555')
    disc(ctx, cx, cy, size, cap)
    disc(ctx, cx, cy, size * 0.35, '#222')
  }

  // ── Sport gauge (CPU) ───────────────────────────
  function drawSportGauge(canvas, opts) {
    const { value, min = 0, max = 100, label = '', unit = '', accentColor = '#2e6bff', size = 200 } = opts
    const ctx = prepareCanvas(canvas, size, size)
    const s = size, cx = s / 2, cy = s / 2, r = s / 2 - 6
    const startAngle = Math.PI * 0.75
    const endAngle = Math.PI * 2.25

    const range = max - min
    const step = Math.max(5, Math.ceil(range / 6 / 5) * 5)
    const numMajor = range % step === 0 ? range / step : 6
    const gaugeMax = min + numMajor * step

    const v = value != null ? value : 0
    const pct = clamp01((v - min) / (gaugeMax - min))
    const valAngle = startAngle + pct * (endAngle - startAngle)

    // Chrome outer ring
    const chrome = ctx.createLinearGradient(cx - r - 6, cy - r - 6, cx + r + 6, cy + r + 6)
    chrome.addColorStop(0, '#888'); chrome.addColorStop(0.4, '#ddd')
    chrome.addColorStop(0.6, '#fff'); chrome.addColorStop(1, '#666')
    disc(ctx, cx, cy, r + 5, chrome)

    // Dark face
    const face = ctx.createRadialGradient(cx, cy * 0.7, 0, cx, cy, r)
    face.addColorStop(0, '#1e2535'); face.addColorStop(0.6, '#0d1220'); face.addColorStop(1, '#080c16')
    disc(ctx, cx, cy, r, face)

    // Dot texture
    ctx.save()
    ctx.beginPath(); ctx.arc(cx, cy, r - 2, 0, Math.PI * 2); ctx.clip()
    ctx.fillStyle = 'rgba(255,255,255,0.025)'
    for (let row = 0; row < s; row += 6) {
      for (let col = (row % 12 === 0 ? 0 : 3); col < s; col += 6) {
        const dx = col - cx, dy = row - cy
        if (dx * dx + dy * dy < (r - 4) * (r - 4)) {
          ctx.beginPath(); ctx.arc(col, row, 0.8, 0, Math.PI * 2); ctx.fill()
        }
      }
    }
    ctx.restore()

    // Track + value arc
    arcStroke(ctx, cx, cy, r - 12, startAngle, endAngle, 'rgba(255,255,255,0.07)', 8, 'round')
    if (pct > 0) {
      ctx.shadowColor = accentColor; ctx.shadowBlur = 12
      arcStroke(ctx, cx, cy, r - 12, startAngle, valAngle, accentColor, 8, 'round')
      ctx.shadowBlur = 0
    }

    // Ticks
    for (let i = 0; i <= numMajor * 5; i++) {
      const a = startAngle + (i / (numMajor * 5)) * (endAngle - startAngle)
      const isMajor = i % 5 === 0
      const outer = r - 18, inner = isMajor ? r - 32 : r - 24
      lineDraw(ctx, cx + Math.cos(a) * outer, cy + Math.sin(a) * outer,
        cx + Math.cos(a) * inner, cy + Math.sin(a) * inner,
        isMajor ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.25)', isMajor ? 1.8 : 0.8)
      if (isMajor) {
        const tv = Math.round(min + (i / 5) * step)
        textDraw(ctx, tv, cx + Math.cos(a) * (r - 46), cy + Math.sin(a) * (r - 46),
          'rgba(255,255,255,0.75)', `600 ${Math.round(s * 0.085)}px Rajdhani, sans-serif`)
      }
    }

    // Needle
    ctx.save()
    ctx.translate(cx, cy); ctx.rotate(valAngle)
    const nLen = r - 26
    const ng = ctx.createLinearGradient(0, 0, nLen, 0)
    ng.addColorStop(0, 'rgba(255,255,255,0.9)'); ng.addColorStop(0.7, accentColor); ng.addColorStop(1, 'rgba(255,255,255,0.2)')
    ctx.beginPath()
    ctx.moveTo(-r * 0.15, 3.5); ctx.lineTo(nLen, 0.5); ctx.lineTo(nLen, -0.5); ctx.lineTo(-r * 0.15, -3.5); ctx.closePath()
    ctx.fillStyle = ng; ctx.shadowColor = accentColor; ctx.shadowBlur = 12; ctx.fill(); ctx.shadowBlur = 0
    ctx.restore()

    drawChromeKnob(ctx, cx, cy, s * 0.06)

    textDraw(ctx, label, cx, cy + r * 0.65, 'rgba(255,255,255,0.45)',
      `700 ${Math.round(s * 0.065)}px Rajdhani, sans-serif`)
    ctx.shadowColor = accentColor; ctx.shadowBlur = 14
    textDraw(ctx, unit, cx, cy + r * 0.82, accentColor,
      `700 ${Math.round(s * 0.09)}px Rajdhani, sans-serif`)
    ctx.shadowBlur = 0
  }

  // ── HTML helpers ────────────────────────────────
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

  function utilColor(v) {
    if (v == null) return '#00D4AA'
    if (v < 50) return '#00D4AA'
    if (v < 85) return '#4C9AFF'
    return '#F5A623'
  }

  function memColor(pct) {
    if (pct == null) return '' // missing is not an alarm: clears the inline colour
    if (pct < 50) return '#00D4AA'
    if (pct < 80) return '#F5A623'
    return '#FF4757'
  }

  function tempColor(t) {
    if (t == null) return '#00D4AA'
    if (t < 50) return '#00D4AA'
    if (t < 70) return '#F5A623'
    return '#FF4757'
  }

  // Shared by render and drawGauges so the two cannot drift apart.
  function hostnameText(sysData) {
    const sys = sysData.system || {}
    return sys.hostname || sysData.host || 'Unknown'
  }

  function uptimeLabel(sys) {
    return 'up ' + fmtUptime(sys.uptime)
  }

  // ── Card rendering ──────────────────────────────
  function render(sysData, compact) {
    const cpu = sysData.cpu || {}
    const swap = sysData.swap || {}
    const sys = sysData.system || {}
    const cls = compact ? 'sys-card compact' : 'sys-card'

    return `
      <div class="${cls}">
        <div class="sys-header">
          <span class="sys-hostname" data-val="hostname">${esc(hostnameText(sysData))}</span>
          <span class="sys-model" data-val="model">${esc(cpu.model || '')}</span>
          <span class="sys-uptime" data-val="uptime">${uptimeLabel(sys)}</span>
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
          ${swap.total > 0 ? `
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
    const cpu = sysData.cpu || {}
    const mem = sysData.memory || {}
    const swap = sysData.swap || {}
    const disks = sysData.disks || []
    const sys = sysData.system || {}

    cardEl.style.borderTopColor = utilColor(cpu.usage)

    // Header: render sets these once, so refresh them here
    const hostEl = cardEl.querySelector('[data-val="hostname"]')
    if (hostEl) hostEl.textContent = hostnameText(sysData)
    const modelEl = cardEl.querySelector('[data-val="model"]')
    if (modelEl) modelEl.textContent = cpu.model || ''
    const uptimeEl = cardEl.querySelector('[data-val="uptime"]')
    if (uptimeEl) uptimeEl.textContent = uptimeLabel(sys)

    // CPU gauge
    const utilCanvas = cardEl.querySelector('.gauge-util')
    if (utilCanvas) {
      drawSportGauge(utilCanvas, {
        value: cpu.usage,
        min: 0, max: 100,
        label: 'CPU LOAD', unit: '%',
        accentColor: utilColor(cpu.usage),
        size: utilCanvas.clientWidth || MAIN_SIZE,
      })
    }

    // Load averages
    // loadAvg is null on Windows hosts, which have no load average: show a dash, not 0.00.
    const loadVals = Array.isArray(sys.loadAvg) ? sys.loadAvg : []
    for (const [i, key] of ['load1', 'load5', 'load15'].entries()) {
      const el = cardEl.querySelector(`[data-val="${key}"]`)
      if (el) el.textContent = Number.isFinite(loadVals[i]) ? loadVals[i].toFixed(2) : '—'
    }

    // Temperature
    const tempEl = cardEl.querySelector('[data-val="temp"]')
    if (tempEl) {
      tempEl.textContent = cpu.temp != null ? `${cpu.temp}°C` : '—'
      tempEl.style.color = tempColor(cpu.temp)
    }

    // Memory bar
    const memFill = cardEl.querySelector('[data-fill="mem"]')
    if (memFill) memFill.style.width = (mem.percent || 0) + '%'
    const memVal = cardEl.querySelector('[data-val="mem"]')
    if (memVal) {
      memVal.textContent = `${fmtSize(mem.used)} / ${fmtSize(mem.total)}`
      memVal.style.color = memColor(mem.percent)
    }

    // Swap bar
    const swapFill = cardEl.querySelector('[data-fill="swap"]')
    if (swapFill) swapFill.style.width = (swap.percent || 0) + '%'
    const swapVal = cardEl.querySelector('[data-val="swap"]')
    if (swapVal) {
      swapVal.textContent = `${fmtSize(swap.used)} / ${fmtSize(swap.total)}`
    }

    // Disk bar (use first disk's ioTicks as utilization proxy)
    const diskFill = cardEl.querySelector('[data-fill="disk"]')
    if (diskFill && disks.length > 0) {
      const d = disks[0]
      const util = Math.min(100, (d.ioTicks || 0) / 100)
      diskFill.style.width = util + '%'
    }
    const diskVal = cardEl.querySelector('[data-val="disk"]')
    if (diskVal && disks.length > 0) {
      const d = disks[0]
      diskVal.textContent = `${d.name}`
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
