// Phone skin detail page: one host's whole sample on one screen, opened by tapping its card.
// model() is pure (no DOM) so the tests can run it without a browser; update() draws it.

const PhoneDetail = (() => {
  const { kit } = PhoneCards
  const { finite, clampPct, fmtSize, fmtBytes, node } = kit

  // Virtual links repeat traffic that is already counted on the real network card.
  const VIRTUAL_NET = /^(lo$|veth|docker|br-)/
  const TOP_NETS = 3
  const TOP_PROCS = 5
  const MIN_PROC_AGE_SECS = 2
  const DOT = { ok: 'ok', error: 'err', waiting: 'wait' }

  function isObj(v) {
    return v !== null && typeof v === 'object'
  }

  function text(v) {
    return typeof v === 'string' ? v.trim() : ''
  }

  // Bytes per second, in the unit that reads best at that size.
  function fmtRate(n) {
    if (!finite(n) || n < 0) return '0 B/s'
    if (n < 1024) return Math.round(n) + ' B/s'
    if (n < 1048576) return Math.round(n / 1024) + ' K/s'
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' M/s'
    return (n / 1073741824).toFixed(1) + ' G/s'
  }

  function sysLine(info) {
    if (!isObj(info)) return ''
    return ['os', 'kernel', 'ip'].map((k) => text(info[k])).filter(Boolean).join(' · ')
  }

  function cpuLine(cpu) {
    const parts = []
    const model = text(cpu.model)
    if (model) parts.push(model)
    const { physicalCores, logicalCores, freq } = cpu
    if (finite(physicalCores) && physicalCores > 0 && finite(logicalCores) && logicalCores > 0) {
      parts.push(`${physicalCores} cores / ${logicalCores} threads`)
    }
    if (finite(freq) && freq > 0) parts.push((freq / 1000).toFixed(1) + ' GHz')
    return parts.join(' · ')
  }

  function coresOf(cpu) {
    return Array.isArray(cpu.perCore) ? cpu.perCore.map(clampPct) : []
  }

  function memLine(mem) {
    const parts = []
    if (finite(mem.cached) && mem.cached > 0) parts.push('cached ' + fmtSize(mem.cached))
    if (finite(mem.available)) parts.push('available ' + fmtSize(mem.available))
    return parts.join(' · ')
  }

  function disksOf(list) {
    if (!Array.isArray(list)) return []
    return list
      .filter((d) => isObj(d) && finite(d.capTotal) && d.capTotal > 0)
      .map((d) => ({
        name: text(d.mount) || text(d.name) || '?',
        pct: clampPct(d.capPercent),
        text: fmtBytes(d.capUsed) + ' / ' + fmtBytes(d.capTotal),
        rate: 'R ' + fmtRate(d.readBps) + ' · W ' + fmtRate(d.writeBps),
      }))
  }

  function netName(n) {
    return text(n.name) || '?'
  }

  function bytesOf(v) {
    return finite(v) ? v : 0
  }

  function netTotal(n) {
    return bytesOf(n.rxBytes) + bytesOf(n.txBytes)
  }

  // Sorted by lifetime bytes, not the current rate, so the rows do not reorder every second.
  function netsOf(list) {
    if (!Array.isArray(list)) return []
    const live = list.filter((n) => isObj(n) && [n.rxBytes, n.txBytes, n.rxBps, n.txBps].some((v) => finite(v) && v !== 0))
    const real = live.filter((n) => !VIRTUAL_NET.test(netName(n)))
    return (real.length ? real : live) // only links that carried traffic count when deciding the fallback
      .sort((a, b) => netTotal(b) - netTotal(a))
      .slice(0, TOP_NETS)
      .map((n) => ({ name: netName(n), down: '↓ ' + fmtRate(n.rxBps), up: '↑ ' + fmtRate(n.txBps) }))
  }

  function cpuOf(p) {
    return finite(p.cpuPercent) ? p.cpuPercent : 0
  }

  // The filter already returns a new array, so sorting it leaves the caller's list alone.
  // Linux sends a lifetime average, so a program alive under two seconds can read as hundreds of percent.
  function procsOf(list) {
    if (!Array.isArray(list)) return []
    return list
      .filter((p) => isObj(p) && !(finite(p.elapsedSecs) && p.elapsedSecs < MIN_PROC_AGE_SECS))
      .sort((a, b) => cpuOf(b) - cpuOf(a))
      .slice(0, TOP_PROCS)
      .map((p) => ({
        name: text(p.name) || text(p.command) || '?',
        cpu: finite(p.cpuPercent) ? Math.round(p.cpuPercent) + '%' : '—',
        mem: finite(p.memPercent) ? p.memPercent.toFixed(1) + '%' : '—',
      }))
  }

  function procCountOf(stats) {
    return isObj(stats) && finite(stats.total) ? stats.total + ' processes' : ''
  }

  function emptyDetail(label, state, card) {
    return {
      label, state, card, sysLine: '', cpuLine: '', cores: [], memLine: '',
      disks: [], nets: [], procs: [], procCount: '',
    }
  }

  function model(label, payload) {
    const card = PhoneCards.model(label, payload)
    if (card.state !== 'ok') return emptyDetail(label, card.state, card)
    const cpu = payload.cpu || {}
    return {
      label,
      state: 'ok',
      card,
      sysLine: sysLine(payload.hostinfo),
      cpuLine: cpuLine(cpu),
      cores: coresOf(cpu),
      memLine: memLine(payload.memory || {}),
      disks: disksOf(payload.disks),
      nets: netsOf(payload.network),
      procs: procsOf(payload.processes),
      procCount: procCountOf(payload.procStats),
    }
  }

  // ── DOM ─────────────────────────────────────────

  // The page's shape: a change here rebuilds it, a change in values only refills it.
  function signature(m) {
    const c = m.card
    return [m.state, m.cores.length, c.swap ? 1 : 0, c.gpus.length, c.holders.length,
      m.disks.length, m.nets.length, m.procs.length].join('|')
  }

  function buildSummary(m) {
    const dot = node('span', 'phone-dot')
    const host = node('span', 'phone-host')
    const uptime = node('span', 'phone-uptime')
    const head = node('div', 'phone-head')
    head.append(dot, host, uptime)
    const sys = node('div', 'phone-meta phone-wrap')
    const el = node('div', 'phone-card')
    el.append(head, sys)
    const refs = { el, dot, host, uptime, sys, note: null }
    if (m.state !== 'ok') {
      refs.note = node('div', m.state === 'error' ? 'phone-error' : 'phone-note')
      el.append(refs.note)
    }
    return refs
  }

  function buildCpu() {
    const el = node('div', 'phone-card')
    el.append(node('div', 'phone-sec', 'CPU'))
    const line = node('div', 'phone-meta phone-wrap')
    const bar = kit.barRow('CPU')
    const load = node('div', 'phone-meta')
    el.append(line, bar.el, load)
    return { el, line, bar, load, coreFills: [], grid: null }
  }

  // The core grid is added on build only when the host reports cores; its size is part of the signature.
  function addCores(refs, cores) {
    const grid = node('div', 'phone-cores')
    grid.setAttribute('role', 'img')
    grid.setAttribute('aria-label', cores.length + ' threads')
    refs.coreFills = cores.map(() => {
      const cell = node('div', 'phone-core')
      const fill = node('div', 'phone-core-fill')
      cell.append(fill)
      grid.append(cell)
      return fill
    })
    refs.el.append(grid)
  }

  function buildMemory(m) {
    const el = node('div', 'phone-card')
    el.append(node('div', 'phone-sec', 'Memory'))
    const bar = kit.barRow('MEM')
    const line = node('div', 'phone-meta')
    el.append(bar.el, line)
    const refs = { el, bar, line, swap: null }
    if (m.card.swap) {
      refs.swap = kit.barRow('SWP')
      el.append(refs.swap.el)
    }
    return refs
  }

  function buildGpus(m) {
    const el = node('div', 'phone-card')
    el.append(node('div', 'phone-sec', 'GPU'))
    const box = node('div', 'phone-gpus')
    const gpus = m.card.gpus.map(() => kit.buildGpu())
    const holders = m.card.holders.map(() => kit.holderRow())
    box.append(...gpus.map((g) => g.el), ...holders.map((h) => h.el))
    el.append(box)
    return { el, gpus, holders }
  }

  function buildDisks(m) {
    const el = node('div', 'phone-card')
    el.append(node('div', 'phone-sec', 'Disks'))
    const rows = m.disks.map(() => {
      const name = node('span', 'phone-gpu-name')
      const rate = node('span', 'phone-rate')
      const head = node('div', 'phone-gpu-head')
      head.append(name, rate)
      const bar = kit.barRow('USED')
      const block = node('div', 'phone-disk')
      block.append(head, bar.el)
      return { block, name, rate, bar }
    })
    el.append(...rows.map((r) => r.block))
    return { el, rows }
  }

  function buildNets(m) {
    const el = node('div', 'phone-card')
    el.append(node('div', 'phone-sec', 'Network'))
    const rows = m.nets.map(() => {
      const name = node('span', 'phone-net-name')
      const down = node('span', 'phone-rate')
      const up = node('span', 'phone-rate')
      const row = node('div', 'phone-net')
      row.append(name, down, up)
      return { row, name, down, up }
    })
    el.append(...rows.map((r) => r.row))
    return { el, rows }
  }

  function buildProcs(m) {
    const el = node('div', 'phone-card')
    const count = node('span', 'phone-uptime')
    const head = node('div', 'phone-head')
    head.append(node('span', 'phone-sec', 'Top programs'), count)
    const headRow = node('div', 'phone-proc phone-proc-head')
    headRow.append(node('span'), node('span', '', 'CPU'), node('span', '', 'MEM'))
    el.append(head, headRow)
    const rows = m.procs.map(() => {
      const name = node('span', 'phone-proc-name')
      const cpu = node('span', 'phone-proc-num')
      const mem = node('span', 'phone-proc-num')
      const row = node('div', 'phone-proc')
      row.append(name, cpu, mem)
      el.append(row)
      return { name, cpu, mem }
    })
    return { el, count, rows }
  }

  // The back listener is attached once per build and always calls the latest onBack.
  let backHandler = null

  function build(m) {
    const back = node('button', 'phone-back', '‹ All machines')
    back.type = 'button'
    back.addEventListener('click', () => {
      if (backHandler) backHandler()
    })
    const refs = { back, summary: buildSummary(m) }
    if (m.state !== 'ok') return refs
    refs.cpu = buildCpu()
    if (m.cores.length) addCores(refs.cpu, m.cores)
    refs.mem = buildMemory(m)
    if (m.card.gpus.length) refs.gpu = buildGpus(m)
    if (m.disks.length) refs.disks = buildDisks(m)
    if (m.nets.length) refs.nets = buildNets(m)
    if (m.procs.length) refs.procs = buildProcs(m)
    return refs
  }

  const FILLERS = { cpu: fillCpu, mem: fillMemory, gpu: fillGpus, disks: fillDisks, nets: fillNets, procs: fillProcs }

  // Appends the page's parts in order: summary card first, then each section that exists.
  function attach(container, refs) {
    container.append(refs.back, refs.summary.el)
    for (const key of Object.keys(FILLERS)) {
      if (refs[key]) container.append(refs[key].el)
    }
  }

  function fillSummary(r, m) {
    r.dot.className = 'phone-dot ' + DOT[m.state]
    r.host.textContent = m.label
    r.uptime.textContent = m.card.uptime
    r.sys.textContent = m.sysLine
    r.sys.hidden = m.sysLine === ''
    if (r.note) r.note.textContent = m.state === 'error' ? m.card.error : 'Waiting for data…'
  }

  function fillCpu(r, m) {
    const c = m.card
    kit.fillBar(r.bar, c.cpuPct)
    kit.setRight(r.bar.right, c.cpuTemp == null ? '' : c.cpuTemp + '°C', kit.tempLevel(c.cpuTemp))
    r.line.textContent = m.cpuLine
    r.line.hidden = m.cpuLine === ''
    r.load.textContent = 'load ' + c.load
    r.load.hidden = c.load === '—' // Windows has no load average
    m.cores.forEach((pct, i) => {
      const fill = r.coreFills[i]
      kit.setLevel(fill, kit.pctLevel(pct))
      fill.style.height = (pct == null ? 0 : pct) + '%'
    })
  }

  function fillMemory(r, m) {
    const c = m.card
    kit.fillBar(r.bar, c.memPct)
    r.bar.right.textContent = c.memText
    r.line.textContent = m.memLine
    r.line.hidden = m.memLine === ''
    if (r.swap) {
      kit.fillBar(r.swap, c.swap.pct)
      r.swap.right.textContent = c.swap.text
    }
  }

  function fillGpus(r, m) {
    r.gpus.forEach((g, i) => kit.fillGpu(g, m.card.gpus[i]))
    r.holders.forEach((h, i) => kit.fillHolder(h, m.card.holders[i], m.card.gpus.length))
  }

  function fillDisks(r, m) {
    r.rows.forEach((row, i) => {
      const d = m.disks[i]
      row.name.textContent = d.name
      row.rate.textContent = d.rate
      kit.fillBar(row.bar, d.pct)
      row.bar.right.textContent = d.text
    })
  }

  function fillNets(r, m) {
    r.rows.forEach((row, i) => {
      const n = m.nets[i]
      row.name.textContent = n.name
      row.down.textContent = n.down
      row.up.textContent = n.up
    })
  }

  function fillProcs(r, m) {
    r.count.textContent = m.procCount
    r.rows.forEach((row, i) => {
      const p = m.procs[i]
      row.name.textContent = p.name
      row.cpu.textContent = p.cpu
      row.mem.textContent = p.mem
    })
  }

  function fill(refs, m) {
    fillSummary(refs.summary, m)
    if (m.state !== 'ok') return
    for (const key of Object.keys(FILLERS)) {
      if (refs[key]) FILLERS[key](refs[key], m)
    }
  }

  let view = { container: null, label: null, sig: null, refs: null }

  function update(container, label, payload, onBack) {
    backHandler = typeof onBack === 'function' ? onBack : null
    const m = model(label, payload)
    const sig = signature(m)
    if (view.container !== container || view.label !== label || view.sig !== sig) {
      container.replaceChildren()
      view = { container, label, sig, refs: build(m) }
      attach(container, view.refs)
    }
    fill(view.refs, m)
  }

  return { model, update }
})()
