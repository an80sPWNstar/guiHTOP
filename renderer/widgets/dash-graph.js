// Scrolling history graph — btop-style layer shared by dash-single/dash-multi.
// Plain canvas drawing + a handful of formatters; no DOM built here.

const DashGraph = (() => {
  const HIST = 120

  // ── Ring buffer helpers ─────────────────────────
  function series(len = HIST, fill = 0) {
    return new Array(len).fill(fill)
  }

  function push(arr, v) {
    arr.push(v)
    arr.shift()
    return v
  }

  // ── Scaling ──────────────────────────────────────
  // Round a raw max up to a "nice" bound (1/2/5 * 10^n) so the graph doesn't
  // rescale on every tiny wobble. Never returns 0 — a flat-zero series still
  // needs a usable height.
  function niceMax(v) {
    if (!(v > 0)) return 1
    const mag = Math.pow(10, Math.floor(Math.log10(v)))
    const norm = v / mag
    let nice
    if (norm <= 1) nice = 1
    else if (norm <= 2) nice = 2
    else if (norm <= 5) nice = 5
    else nice = 10
    return nice * mag
  }

  function autoMax(arrays) {
    let max = 0
    for (const arr of arrays) {
      if (!arr) continue
      for (const v of arr) {
        if (v > max) max = v
      }
    }
    return niceMax(max)
  }

  // ── Drawing ──────────────────────────────────────
  // Reproduces the mockup's drawGraph exactly: DPR-aware backing store, three
  // grid lines, per-layer gradient fill + stroke, layers in array order.
  function draw(canvas, layers, opts) {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return // hidden canvas — nothing to size the backing store to

    const dpr = window.devicePixelRatio || 1
    canvas.width = w * dpr
    canvas.height = h * dpr
    const ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, w, h)

    ctx.strokeStyle = 'rgba(255,255,255,0.05)'
    ctx.lineWidth = 1
    ;[0.25, 0.5, 0.75].forEach(f => {
      ctx.beginPath()
      ctx.moveTo(0, h * f)
      ctx.lineTo(w, h * f)
      ctx.stroke()
    })

    const max = (opts && opts.max) || autoMax(layers.map(l => l.data))

    layers.forEach(({ data, color }) => {
      const len = data.length
      if (len < 2) return
      const step = w / (len - 1)
      const y = v => h - (Math.max(0, Math.min(max, v)) / max) * h

      ctx.beginPath()
      ctx.moveTo(0, h)
      data.forEach((v, i) => ctx.lineTo(i * step, y(v)))
      ctx.lineTo(w, h)
      ctx.closePath()
      const g = ctx.createLinearGradient(0, 0, 0, h)
      g.addColorStop(0, color + '55')
      g.addColorStop(1, color + '08')
      ctx.fillStyle = g
      ctx.fill()

      ctx.beginPath()
      data.forEach((v, i) => (i ? ctx.lineTo(i * step, y(v)) : ctx.moveTo(0, y(v))))
      ctx.strokeStyle = color
      ctx.lineWidth = 1.5
      ctx.stroke()
    })
  }

  // ── Formatters ───────────────────────────────────
  function fmtBytes(bytes) {
    if (bytes == null || isNaN(bytes)) return '—'
    const units = ['B', 'K', 'M', 'G', 'T']
    let v = bytes
    let i = 0
    while (Math.abs(v) >= 1024 && i < units.length - 1) {
      v /= 1024
      i++
    }
    return (i === 0 ? Math.round(v) : v.toFixed(1)) + units[i]
  }

  function fmtRate(bytesPerSec) {
    if (bytesPerSec == null || isNaN(bytesPerSec)) return '—'
    const units = ['B/s', 'KB/s', 'MB/s', 'GB/s']
    let v = bytesPerSec
    let i = 0
    while (Math.abs(v) >= 1024 && i < units.length - 1) {
      v /= 1024
      i++
    }
    return (i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i]
  }

  function fmtUptime(secs) {
    if (secs == null || isNaN(secs)) return '—'
    const s = Math.max(0, Math.floor(secs))
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    const m = Math.floor((s % 3600) / 60)
    if (d > 0) return `${d}d ${h}h ${m}m`
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }

  function fmtClock(secs) {
    if (secs == null || isNaN(secs)) return '—'
    const s = Math.max(0, Math.floor(secs))
    const hh = Math.floor(s / 3600)
    const mm = Math.floor((s % 3600) / 60)
    const ss = s % 60
    if (hh > 0) return `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    return `${mm}:${String(ss).padStart(2, '0')}`
  }

  // Caller applies its own default color when this returns null.
  function pctColor(v) {
    if (v > 85) return 'var(--color-critical)'
    if (v > 65) return 'var(--color-warning)'
    return null
  }

  return { HIST, series, push, draw, autoMax, fmtBytes, fmtRate, fmtUptime, fmtClock, pctColor }
})()
