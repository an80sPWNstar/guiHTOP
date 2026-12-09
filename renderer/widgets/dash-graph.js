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
  // DPR-aware backing store, per-layer gradient fill + stroke, layers in array
  // order. Grid and fill are themeable through CSS custom properties.
  function draw(canvas, layers, opts) {
    // Use the content box: a skinned canvas may carry padding (Win98 wells draw
    // their bevel there), and the bitmap is painted inside it.
    const cs = getComputedStyle(canvas)
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
    const w = canvas.clientWidth - padX
    const h = canvas.clientHeight - padY
    if (!w || !h) return // hidden canvas — nothing to size the backing store to

    const dpr = window.devicePixelRatio || 1
    canvas.width = w * dpr
    canvas.height = h * dpr
    const ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, w, h)

    // A skin can switch to a full square grid (--graph-grid-step) and drop the
    // gradient fill (--graph-fill: 0) to match the classic Win32 charts.
    const gridStep = parseFloat(cssValue(canvas, '--graph-grid-step', '0')) || 0
    const filled = cssValue(canvas, '--graph-fill', '1') !== '0'
    const lineWidth = parseFloat(cssValue(canvas, '--graph-line-width', '1.5')) || 1.5
    const snap = cssValue(canvas, '--graph-snap', '0') === '1'

    ctx.strokeStyle = gridColor(canvas)
    ctx.lineWidth = 1
    if (gridStep > 0) {
      ctx.beginPath()
      for (let x = w - 1; x >= 0; x -= gridStep) {
        ctx.moveTo(x + 0.5, 0)
        ctx.lineTo(x + 0.5, h)
      }
      for (let y = h - 1; y >= 0; y -= gridStep) {
        ctx.moveTo(0, y + 0.5)
        ctx.lineTo(w, y + 0.5)
      }
      ctx.stroke()
    } else {
      ;[0.25, 0.5, 0.75].forEach(f => {
        ctx.beginPath()
        ctx.moveTo(0, h * f)
        ctx.lineTo(w, h * f)
        ctx.stroke()
      })
    }

    const max = (opts && opts.max) || autoMax(layers.map(l => l.data))

    layers.forEach(({ data, color }) => {
      const len = data.length
      if (len < 2) return
      const step = w / (len - 1)
      // Snap to half-pixels so 1px lines stay crisp (classic GDI look).
      const xAt = i => {
        const x = i * step
        return snap ? Math.min(w - 1, Math.round(x)) + 0.5 : x
      }
      const y = v => {
        const yy = h - (Math.max(0, Math.min(max, v)) / max) * h
        return snap ? Math.max(0, Math.min(h - 1, Math.round(yy - 0.5))) + 0.5 : yy
      }

      if (filled) {
        ctx.beginPath()
        ctx.moveTo(0, h)
        data.forEach((v, i) => ctx.lineTo(xAt(i), y(v)))
        ctx.lineTo(w, h)
        ctx.closePath()
        const g = ctx.createLinearGradient(0, 0, 0, h)
        g.addColorStop(0, color + '55')
        g.addColorStop(1, color + '08')
        ctx.fillStyle = g
        ctx.fill()
      }

      ctx.beginPath()
      data.forEach((v, i) => (i ? ctx.lineTo(xAt(i), y(v)) : ctx.moveTo(xAt(i), y(v))))
      ctx.strokeStyle = color
      ctx.lineWidth = lineWidth
      ctx.stroke()
    })
  }

  // ── Theme colours ───────────────────────────────
  // DashGraph.draw needs literal hex (it does `color + '55'` string concat), so the
  // skin palette is resolved from the --color-* custom properties on the root.
  function cssValue(el, name, fallback) {
    if (!el) return fallback
    const value = getComputedStyle(el).getPropertyValue(name).trim()
    return value || fallback
  }

  function palette(el) {
    return {
      cpu: cssValue(el, '--color-cpu', '#4C9AFF'),
      mem: cssValue(el, '--color-mem', '#F5A623'),
      netRx: cssValue(el, '--color-net-rx', '#00D4AA'),
      netTx: cssValue(el, '--color-net-tx', '#7EC8E3'),
      diskR: cssValue(el, '--color-disk-r', '#FFD60A'),
      diskW: cssValue(el, '--color-disk-w', '#FF9500'),
    }
  }

  function gridColor(el) {
    return cssValue(el, '--graph-grid', 'rgba(255,255,255,0.05)')
  }

  // ── Formatters ───────────────────────────────────
  const { fmtBytes, fmtRate, fmtUptime, fmtClock } = DashFormat

  // Caller applies its own default color when this returns null.
  function pctColor(v) {
    if (v > 85) return 'var(--color-critical)'
    if (v > 65) return 'var(--color-warning)'
    return null
  }

  return { HIST, series, push, draw, autoMax, palette, fmtBytes, fmtRate, fmtUptime, fmtClock, pctColor }
})()
