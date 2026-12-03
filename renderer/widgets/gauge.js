// The original sport gauge and its readings, shared by Electron and Qt.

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

function drawChromeKnob(ctx, cx, cy, size) {
  const cap = ctx.createRadialGradient(cx - 1, cy - 1, 0, cx, cy, size)
  cap.addColorStop(0, '#fff'); cap.addColorStop(0.4, '#ccc'); cap.addColorStop(1, '#555')
  disc(ctx, cx, cy, size, cap)
  disc(ctx, cx, cy, size * 0.35, '#222')
}

// ── Sport gauge (CPU) ───────────────────────────
function drawSportGauge(ctx, opts) {
  const { value, min = 0, max = 100, label = '', unit = '', accentColor = '#2e6bff', size = 200 } = opts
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
  ctx.beginPath()
  for (let row = 0; row < s; row += 6) {
    for (let col = (row % 12 === 0 ? 0 : 3); col < s; col += 6) {
      const dx = col - cx, dy = row - cy
      if (dx * dx + dy * dy < (r - 4) * (r - 4)) {
        ctx.moveTo(col + 0.8, row); ctx.arc(col, row, 0.8, 0, Math.PI * 2)
      }
    }
  }
  ctx.fill()
  ctx.restore()

  // Track + value arc
  arcStroke(ctx, cx, cy, r - 12, startAngle, endAngle, 'rgba(255,255,255,0.07)', 8, 'round')
  if (pct > 0) {
    ctx.save()
    ctx.shadowColor = accentColor; ctx.shadowBlur = 12
    arcStroke(ctx, cx, cy, r - 12, startAngle, valAngle, accentColor, 8, 'round')
    ctx.restore()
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
        'rgba(255,255,255,0.75)', `600 ${Math.round(s * 0.085)}px "Rajdhani", sans-serif`)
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
  ctx.fillStyle = ng; ctx.shadowColor = accentColor; ctx.shadowBlur = 12; ctx.fill()
  ctx.restore()

  drawChromeKnob(ctx, cx, cy, s * 0.06)

  textDraw(ctx, label, cx, cy + r * 0.65, 'rgba(255,255,255,0.45)',
    `700 ${Math.round(s * 0.065)}px "Rajdhani", sans-serif`)
  ctx.save()
  ctx.shadowColor = accentColor; ctx.shadowBlur = 14
  textDraw(ctx, unit, cx, cy + r * 0.82, accentColor,
    `700 ${Math.round(s * 0.09)}px "Rajdhani", sans-serif`)
  ctx.restore()
}

function gaugeSize(kb) {
  if (kb == null) return '—'
  if (kb >= 1073741824) return (kb / 1073741824).toFixed(1) + 'T'
  if (kb >= 1048576) return (kb / 1048576).toFixed(1) + 'G'
  return Math.round(kb / 1024) + 'M' // sizes arrive in KB
}

function gaugeUptime(secs) {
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
  return 'up ' + gaugeUptime(sys.uptime)
}

function gaugeValues(data) {
  const sample = data || {}
  const cpu = sample.cpu || {}
  const mem = sample.memory || {}
  const swap = sample.swap || {}
  const sys = sample.system || {}
  const load = Array.isArray(sys.loadAvg) ? sys.loadAvg : []
  const disk = sample.disks?.[0]

  return {
    hostname: hostnameText(sample),
    model: cpu.model || '',
    uptime: uptimeLabel(sys),
    cpu: cpu.usage,
    accent: utilColor(cpu.usage),
    load: [0, 1, 2].map(i => Number.isFinite(load[i]) ? load[i].toFixed(2) : '—'),
    temperature: cpu.temp != null ? `${cpu.temp}°C` : '—',
    temperatureColor: tempColor(cpu.temp),
    memory: mem.percent || 0,
    memoryText: `${gaugeSize(mem.used)} / ${gaugeSize(mem.total)}`,
    memoryColor: memColor(mem.percent),
    hasSwap: swap.total > 0,
    swap: swap.percent || 0,
    swapText: `${gaugeSize(swap.used)} / ${gaugeSize(swap.total)}`,
    // The original dial skin uses Linux's cumulative busy-time counter as a proxy.
    disk: Math.min(100, (disk?.ioTicks || 0) / 100),
    diskText: disk?.name ?? '—',
  }
}

const Gauge = { drawSportGauge, gaugeValues }
