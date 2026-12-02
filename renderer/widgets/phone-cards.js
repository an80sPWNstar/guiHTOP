// Phone skin: one compact card per monitored host, stacked in one column for a phone screen.
// model() is pure (no DOM) so the tests can run it without a browser; update() draws it.

const PhoneCards = (() => {
  function finite(n) {
    return typeof n === 'number' && Number.isFinite(n)
  }

  function clampPct(n) {
    return finite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null
  }

  // Windows reports fractional temperatures (27.73); the card shows whole degrees.
  function roundTemp(t) {
    return finite(t) ? Math.round(t) : null
  }

  // Memory sizes are in KB, the same unit fmtSize in sys-card-bars.js takes.
  function fmtSize(kb) {
    if (!finite(kb)) return '—'
    if (kb >= 1073741824) return (kb / 1073741824).toFixed(1) + 'T'
    if (kb >= 1048576) return (kb / 1048576).toFixed(1) + 'G'
    return Math.round(kb / 1024) + 'M' // sizes arrive in KB
  }

  // GPU memory is in bytes.
  function fmtBytes(bytes) {
    if (!finite(bytes)) return '—'
    if (bytes >= 1099511627776) return (bytes / 1099511627776).toFixed(1) + 'T'
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + 'G'
    return Math.round(bytes / 1048576) + 'M'
  }

  function fmtUptime(secs) {
    const d = Math.floor(secs / 86400)
    const h = Math.floor((secs % 86400) / 3600)
    const m = Math.floor((secs % 3600) / 60)
    if (d > 0) return `${d}d ${h}h`
    if (h > 0) return `${h}h ${m}m`
    return `${m}m`
  }

  function uptimeText(sys) {
    return finite(sys.uptime) ? 'up ' + fmtUptime(sys.uptime) : ''
  }

  // loadAvg is null on Windows hosts, which have no load average: a dash, not 0.00.
  function loadText(la) {
    if (!Array.isArray(la) || la.length !== 3 || !la.every(finite)) return '—'
    return la.map(n => n.toFixed(2)).join(' ')
  }

  function sizePair(used, total) {
    return fmtSize(used) + ' / ' + fmtSize(total)
  }

  function swapModel(swap) {
    if (!finite(swap.total) || swap.total <= 0) return null
    return { pct: clampPct(swap.percent), text: sizePair(swap.used, swap.total) }
  }

  // A context under 1024 tokens prints as the plain count; rounding it to "0k" would be wrong.
  function ctxText(n) {
    if (!finite(n) || n <= 0) return ''
    return (n < 1024 ? Math.round(n) : Math.round(n / 1024) + 'k') + ' ctx'
  }

  function holderModel(h) {
    if (!h) return null
    return {
      kind: h.kind === 'llm' || h.kind === 'sd' ? h.kind : 'other',
      program: h.program || '',
      name: h.name || '',
      ctx: ctxText(h.ctx),
    }
  }

  // "GeForce RTX 5070 Ti" reads better as "RTX 5070 Ti"; a name that would be left empty stays as it is.
  function gpuName(g, index) {
    const raw = String(g.name || 'GPU' + index)
    return raw.replace(/^GeForce /, '') || raw
  }

  function gpuModel(g, i) {
    const index = finite(g.index) ? g.index : i
    const hasTotal = finite(g.memTotal) && g.memTotal > 0
    return {
      index,
      name: gpuName(g, index),
      utilPct: clampPct(g.util),
      vramPct: hasTotal && finite(g.memUsed) ? clampPct((g.memUsed / g.memTotal) * 100) : null,
      vramText: fmtBytes(g.memUsed) + ' / ' + fmtBytes(g.memTotal),
      temp: roundTemp(g.temp),
    }
  }

  // GPUs that agree on kind, program, model file and context share one holder line.
  function holdersOf(rawGpus, gpus) {
    const byKey = new Map()
    rawGpus.forEach((g, i) => {
      const h = holderModel(g.holder)
      if (!h) return
      const key = [h.kind, h.program, h.name, h.ctx].join('\n')
      if (!byKey.has(key)) byKey.set(key, { ...h, gpus: [] })
      byKey.get(key).gpus.push(gpus[i].index)
    })
    return [...byKey.values()]
  }

  function emptyModel(label, state, error) {
    return {
      label,
      state,
      error,
      uptime: '',
      cpuPct: null,
      cpuTemp: null,
      load: '—',
      memPct: null,
      memText: '',
      swap: null,
      gpus: [],
      holders: [],
    }
  }

  function model(label, payload) {
    if (!payload) return emptyModel(label, 'waiting', '')
    if (payload.ok === false) return emptyModel(label, 'error', payload.error || 'Unknown error')
    const cpu = payload.cpu || {}
    const mem = payload.memory || {}
    const sys = payload.system || {}
    const rawGpus = (Array.isArray(payload.gpus) ? payload.gpus : []).filter(g => g !== null && typeof g === 'object')
    const gpus = rawGpus.map(gpuModel)
    return {
      label,
      state: 'ok',
      error: '',
      uptime: uptimeText(sys),
      cpuPct: clampPct(cpu.usage),
      cpuTemp: roundTemp(cpu.temp),
      load: loadText(sys.loadAvg),
      memPct: clampPct(mem.percent),
      memText: sizePair(mem.used, mem.total),
      swap: swapModel(payload.swap || {}),
      gpus,
      holders: holdersOf(rawGpus, gpus),
    }
  }

  // ── DOM ─────────────────────────────────────────

  function node(tag, cls, text) {
    const el = document.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }

  function pctLevel(p) {
    if (p == null) return ''
    if (p >= 85) return 'crit'
    if (p >= 60) return 'warn'
    return 'ok'
  }

  function tempLevel(t) {
    if (t == null) return ''
    if (t > 80) return 'crit'
    if (t > 70) return 'warn'
    return 'ok'
  }

  function setLevel(el, level) {
    el.classList.remove('ok', 'warn', 'crit')
    if (level) el.classList.add(level)
  }

  function setRight(cell, text, level) {
    cell.textContent = text
    setLevel(cell, level)
  }

  // Every bar row has the same four cells (label, bar, percentage, right cell) so the bars line up.
  function barRow(label) {
    const fill = node('div', 'phone-fill')
    const track = node('div', 'phone-track')
    track.append(fill)
    const val = node('span', 'phone-val')
    const right = node('span', 'phone-right')
    const el = node('div', 'phone-row')
    el.append(node('span', 'phone-lbl', label), track, val, right)
    return { el, fill, val, right }
  }

  function fillBar(row, pct) {
    const level = pctLevel(pct)
    row.fill.style.width = (pct == null ? 0 : pct) + '%'
    setLevel(row.fill, level)
    setLevel(row.val, level)
    row.val.textContent = pct == null ? '—' : pct + '%'
  }

  function holderRow() {
    const badge = node('span', 'badge')
    const file = node('span', 'phone-model')
    const ctx = node('span', 'phone-ctx')
    const gpus = node('span', 'phone-hgpus')
    const el = node('div', 'phone-holder')
    el.append(badge, file, ctx, gpus)
    return { el, badge, file, ctx, gpus }
  }

  // A GPU with no known holder gets no line: the probe may not have answered, so "idle" would be a guess.
  // A holder spread over every GPU needs no GPU list; the room goes to the model file name.
  function fillHolder(r, h, gpuCount) {
    r.badge.className = 'badge badge-' + h.kind
    r.badge.textContent = h.program || h.kind
    r.file.textContent = h.name
    r.ctx.textContent = h.ctx
    r.gpus.textContent = h.gpus.length === gpuCount ? '' : 'gpu ' + h.gpus.join(' ')
  }

  function buildGpu() {
    const idx = node('span', 'phone-idx')
    const name = node('span', 'phone-gpu-name')
    const util = node('span', 'phone-util')
    const temp = node('span', 'phone-temp')
    const head = node('div', 'phone-gpu-head')
    head.append(idx, name, util, temp)
    const vram = barRow('VRAM')
    const el = node('div', 'phone-gpu')
    el.append(head, vram.el)
    return { el, idx, name, util, temp, vram }
  }

  function fillGpu(r, g) {
    r.idx.textContent = '#' + g.index
    r.name.textContent = g.name
    setRight(r.util, g.utilPct == null ? '—' : g.utilPct + '%', pctLevel(g.utilPct))
    setRight(r.temp, g.temp == null ? '' : ' · ' + g.temp + '°C', tempLevel(g.temp))
    fillBar(r.vram, g.vramPct)
    r.vram.right.textContent = g.vramText
  }

  function buildNote(state, el) {
    const note = node('div', state === 'error' ? 'phone-error' : 'phone-note')
    el.append(note)
    return note
  }

  // Builds the card's shape only; fillCard sets every value, so render and update agree.
  function buildCard(m, tappable) {
    const dot = node('span', 'phone-dot')
    const label = node('span', 'phone-host')
    const uptime = node('span', 'phone-uptime')
    const head = node('div', 'phone-head')
    head.append(dot, label, uptime)
    const el = node('div', 'phone-card')
    if (tappable) {
      el.classList.add('phone-tap')
      el.setAttribute('role', 'button')
      el.tabIndex = 0
      el.setAttribute('aria-label', 'Open ' + m.label)
      const chev = node('span', 'phone-chev', '›')
      chev.setAttribute('aria-hidden', 'true')
      head.append(chev)
    }
    el.append(head)
    const r = { el, dot, label, uptime }

    if (m.state !== 'ok') {
      r.note = buildNote(m.state, el)
      return r
    }

    r.cpu = barRow('CPU')
    r.load = node('span', 'phone-load')
    r.meta = node('div', 'phone-meta')
    r.meta.append(r.load)
    r.mem = barRow('MEM')
    r.swap = m.swap ? barRow('SWP') : null
    el.append(r.cpu.el, r.meta, r.mem.el)
    if (r.swap) el.append(r.swap.el)

    r.gpus = m.gpus.map(buildGpu)
    r.holders = m.holders.map(holderRow)
    if (m.gpus.length) {
      const box = node('div', 'phone-gpus')
      box.append(...r.gpus.map(g => g.el), ...r.holders.map(h => h.el))
      el.append(box)
    }
    return r
  }

  const DOT = { ok: 'ok', error: 'err', waiting: 'wait' }

  function fillCard(r, m) {
    r.dot.className = 'phone-dot ' + DOT[m.state]
    r.label.textContent = m.label
    r.uptime.textContent = m.uptime
    if (r.note) {
      r.note.textContent = m.state === 'error' ? m.error : 'Waiting for data…'
      return
    }
    fillBar(r.cpu, m.cpuPct)
    setRight(r.cpu.right, m.cpuTemp == null ? '' : m.cpuTemp + '°C', tempLevel(m.cpuTemp))
    r.load.textContent = 'load ' + m.load
    r.meta.hidden = m.load === '—' // Windows has no load average; the line would only say so
    fillBar(r.mem, m.memPct)
    r.mem.right.textContent = m.memText
    if (r.swap) {
      fillBar(r.swap, m.swap.pct)
      r.swap.right.textContent = m.swap.text
    }
    r.gpus.forEach((g, i) => fillGpu(g, m.gpus[i]))
    r.holders.forEach((h, i) => fillHolder(h, m.holders[i], m.gpus.length))
  }

  // The host list and the card elements drawn for it, kept between calls.
  let view = { container: null, hosts: [], cards: [] }

  // One delegated listener pair per container, however many times update() runs.
  // The latest onOpen lives in a variable so the listeners never go stale.
  const wiredContainers = new WeakSet()
  let openHandler = null

  function openFrom(card) {
    if (card && card.classList.contains('phone-tap') && openHandler) openHandler(card.dataset.host)
  }

  function wire(container) {
    if (wiredContainers.has(container)) return
    wiredContainers.add(container)
    container.addEventListener('click', (e) => openFrom(e.target.closest('.phone-card')))
    container.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const card = e.target.closest('.phone-card')
      if (!card || !card.classList.contains('phone-tap')) return
      e.preventDefault() // Space would otherwise scroll the page
      openFrom(card)
    })
  }

  function sameHosts(container, hosts) {
    return view.container === container &&
      view.hosts.length === hosts.length &&
      hosts.every((h, i) => h === view.hosts[i])
  }

  // A card is rebuilt only when this changes; everything else is updated in place.
  function signature(m) {
    return m.state + '|' + m.gpus.length + '|' + (m.swap ? 1 : 0) + '|' + m.holders.length
  }

  function update(container, hosts, dataByHost, onOpen) {
    openHandler = typeof onOpen === 'function' ? onOpen : null
    wire(container)
    if (!hosts.length) {
      // Forgetting the container makes the next call with hosts start from a clean list.
      view = { container: null, hosts: [], cards: [] }
      container.replaceChildren(node('div', 'phone-note', 'No hosts yet. Add one with Manage Hosts in the desktop app.'))
      return
    }
    if (!sameHosts(container, hosts)) {
      view = { container, hosts: hosts.slice(), cards: [] }
      container.replaceChildren()
    }
    const tappable = openHandler !== null
    hosts.forEach((label, i) => {
      const m = model(label, dataByHost[label])
      const sig = signature(m)
      let card = view.cards[i]
      if (!card || card.sig !== sig || card.tappable !== tappable) {
        const refs = buildCard(m, tappable)
        if (card) card.refs.el.replaceWith(refs.el)
        else container.append(refs.el)
        card = { sig, tappable, refs }
        view.cards[i] = card
      }
      card.refs.el.dataset.host = label
      fillCard(card.refs, m)
    })
  }

  return {
    model,
    update,
    kit: {
      finite, clampPct, fmtSize, fmtBytes, node, pctLevel, tempLevel, setLevel, setRight,
      barRow, fillBar, buildGpu, fillGpu, holderRow, fillHolder,
    },
  }
})()
