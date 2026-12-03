// dash-procs.js — htop layer: process tree, filter, sort, kill/renice.
// Global: DashProcs. Owns the toolbar/table DOM inside a passed-in root; no id attributes,
// query everything by class within root so single + multi can each host an instance.

const DashProcs = (() => {
  const STATE = new WeakMap() // root -> { payload, ui, handlers, confirmMode, resultMsg }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]))
  }

  const { COLUMNS, normalizeSortCol, buildRows } = ProcessRows

  function cpuClass(v) {
    if (v == null) return ''
    return v > 100 ? 'hi-cpu' : v > 50 ? 'md-cpu' : ''
  }

  const STATE_CLASSES = ['R', 'S', 'D', 'Z', 'T']
  function stateClass(s) { return STATE_CLASSES.includes(s) ? s : '' }

  function renderRow(row, selected) {
    const p = row.process
    const rss = p.rss != null ? p.rss : p.memBytes
    const cpu = p.cpuPercent != null ? p.cpuPercent : 0
    const mem = p.memPercent != null ? p.memPercent : 0
    const cls = []
    if (selected) cls.push('sel')
    if (row.ctx) cls.push('ctx')
    const name = p.name || p.command || ''
    return `<tr data-pid="${esc(p.pid)}" class="${cls.join(' ')}">` +
      `<td class="num">${esc(p.pid)}</td>` +
      `<td>${esc(p.user || '')}</td>` +
      `<td class="num ${cpuClass(cpu)}">${cpu.toFixed(1)}</td>` +
      `<td class="num">${mem.toFixed(1)}</td>` +
      `<td class="num">${esc(DashGraph.fmtBytes(rss || 0))}</td>` +
      `<td><span class="state ${stateClass(p.state)}">${esc(p.state || '?')}</span></td>` +
      `<td class="num">${esc(DashGraph.fmtClock(p.elapsedSecs || 0))}</td>` +
      `<td class="cmd"><span class="tree">${esc(row.prefix)}</span>${esc(name)} <span class="args">${esc(p.args || '')}</span></td>` +
      `</tr>`
  }

  // ── Mount: build skeleton once, wire listeners ─
  function mount(root, handlers) {
    root.classList.add('card', 'card-procs')
    root.innerHTML = `
      <div class="card-head tight">
        <div class="card-title dp-title">Processes · 0 total · 0 running</div>
      </div>
      <div class="proc-toolbar">
        <input class="proc-filter dp-filter" placeholder="filter processes…">
        <button class="toggle-btn dp-tree-toggle on">⌥ Tree</button>
        <button class="toggle-btn dp-threads-toggle">Threads</button>
        <div class="proc-actions">
          <span class="sub center dp-sel-lbl">no PID selected</span>
          <button class="act-btn nice dp-btn-nice" disabled>renice</button>
          <button class="act-btn kill dp-btn-kill" disabled>kill…</button>
          <button class="act-btn nice dp-confirm-dec hidden">-5</button>
          <button class="act-btn nice dp-confirm-inc hidden">+5</button>
          <button class="act-btn kill dp-confirm-term hidden">SIGTERM</button>
          <button class="act-btn kill dp-confirm-kill hidden">SIGKILL</button>
          <button class="act-btn dp-confirm-cancel hidden">cancel</button>
        </div>
      </div>
      <table class="procs">
        <thead>
          <tr>
            ${COLUMNS.map(c => `<th class="${c.cls}" data-col="${c.col}" data-label="${c.label}">${c.label}</th>`).join('')}
          </tr>
        </thead>
        <tbody></tbody>
      </table>`

    STATE.set(root, { payload: null, ui: null, handlers: handlers || {}, confirmMode: null, resultMsg: null })

    root.querySelector('.dp-filter').addEventListener('input', (e) => {
      const st = STATE.get(root)
      if (!st || !st.ui) return
      st.ui.filterText = e.target.value
      renderAll(root, st)
    })

    root.querySelector('.dp-tree-toggle').addEventListener('click', () => {
      const st = STATE.get(root)
      if (!st || !st.ui) return
      st.ui.tree = !st.ui.tree
      renderAll(root, st)
    })

    root.querySelector('.dp-threads-toggle').addEventListener('click', () => {
      const st = STATE.get(root)
      if (!st || !st.ui) return
      st.ui.threads = !st.ui.threads // honest no-op filter — we don't fetch per-thread rows yet
      renderAll(root, st)
    })

    root.querySelector('thead').addEventListener('click', (e) => {
      const th = e.target.closest('th[data-col]')
      if (!th) return
      const st = STATE.get(root)
      if (!st || !st.ui) return
      const col = normalizeSortCol(th.dataset.col)
      if (st.ui.sort.col === col) st.ui.sort.asc = !st.ui.sort.asc
      else { st.ui.sort.col = col; st.ui.sort.asc = false }
      renderAll(root, st)
    })

    root.querySelector('table.procs').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-pid]')
      if (!tr) return
      const st = STATE.get(root)
      if (!st || !st.ui) return
      st.ui.selPid = Number(tr.dataset.pid)
      st.confirmMode = null
      st.resultMsg = null
      renderAll(root, st)
    })

    root.querySelector('.dp-btn-kill').addEventListener('click', () => {
      const st = STATE.get(root)
      if (!st || !st.ui || st.ui.selPid == null) return
      st.confirmMode = 'kill'
      renderAll(root, st)
    })
    root.querySelector('.dp-btn-nice').addEventListener('click', () => {
      const st = STATE.get(root)
      if (!st || !st.ui || st.ui.selPid == null) return
      st.confirmMode = 'renice'
      renderAll(root, st)
    })
    root.querySelector('.dp-confirm-cancel').addEventListener('click', () => {
      const st = STATE.get(root)
      if (!st) return
      st.confirmMode = null
      renderAll(root, st)
    })
    root.querySelector('.dp-confirm-term').addEventListener('click', () => doKill(root, 'SIGTERM'))
    root.querySelector('.dp-confirm-kill').addEventListener('click', () => doKill(root, 'SIGKILL'))
    root.querySelector('.dp-confirm-dec').addEventListener('click', () => doRenice(root, -5))
    root.querySelector('.dp-confirm-inc').addEventListener('click', () => doRenice(root, 5))
  }

  function doKill(root, signal) {
    const st = STATE.get(root)
    if (!st || !st.ui || st.ui.selPid == null) return
    const pid = st.ui.selPid
    st.confirmMode = null
    st.resultMsg = `sending ${signal} to ${pid}…`
    renderAll(root, st)
    const onKill = st.handlers && st.handlers.onKill
    if (typeof onKill !== 'function') {
      st.resultMsg = `no kill handler wired for PID ${pid}`
      renderAll(root, st)
      return
    }
    Promise.resolve(onKill(pid, signal)).then(res => {
      const cur = STATE.get(root)
      if (!cur) return
      cur.resultMsg = (res && res.ok) ? `sent ${signal} to ${pid}` : `kill failed: ${(res && res.error) || 'unknown error'}`
      renderAll(root, cur)
    }).catch(err => {
      const cur = STATE.get(root)
      if (!cur) return
      cur.resultMsg = `kill failed: ${err && err.message ? err.message : String(err)}`
      renderAll(root, cur)
    })
  }

  function doRenice(root, delta) {
    const st = STATE.get(root)
    if (!st || !st.ui || st.ui.selPid == null) return
    const pid = st.ui.selPid
    const processes = (st.payload && st.payload.processes) || []
    const proc = processes.find(p => p.pid === pid)
    const curNice = proc && proc.nice != null ? proc.nice : 0
    const niceValue = Math.max(-20, Math.min(19, curNice + delta))
    st.confirmMode = null
    st.resultMsg = `renicing PID ${pid} to ${niceValue}…`
    renderAll(root, st)
    const onRenice = st.handlers && st.handlers.onRenice
    if (typeof onRenice !== 'function') {
      st.resultMsg = `no renice handler wired for PID ${pid}`
      renderAll(root, st)
      return
    }
    Promise.resolve(onRenice(pid, niceValue)).then(res => {
      const cur = STATE.get(root)
      if (!cur) return
      cur.resultMsg = (res && res.ok) ? `renice ${pid} → ${niceValue}` : `renice failed: ${(res && res.error) || 'unknown error'}`
      renderAll(root, cur)
    }).catch(err => {
      const cur = STATE.get(root)
      if (!cur) return
      cur.resultMsg = `renice failed: ${err && err.message ? err.message : String(err)}`
      renderAll(root, cur)
    })
  }

  // ── Update: rebuild tbody only, mutate toolbar in place ─
  function update(root, payload, ui) {
    ui.filterText = ui.filterText || ''
    ui.tree = ui.tree !== false
    ui.threads = !!ui.threads
    ui.sort = ui.sort || { col: 'cpu', asc: false }
    ui.sort.col = normalizeSortCol(ui.sort.col) // seeded value may be a display label ('CPU%')
    ui.selPid = ui.selPid != null ? ui.selPid : null

    const st = STATE.get(root)
    if (!st) throw new Error('DashProcs.update called before mount')
    st.payload = payload
    st.ui = ui
    renderAll(root, st)
  }

  function renderAll(root, st) {
    const payload = st.payload || {}
    const ui = st.ui
    // defensive: tolerate any payload shape from docs/dash-spec.md §2 — missing procStats,
    // an empty/absent processes array, null-ish per-process fields, or a garbage entry.
    const processes = (payload.processes || []).filter(p => p && p.pid != null)
    const stats = payload.procStats || { total: 0, running: 0 }

    const hasSel = ui.selPid != null && processes.some(p => p.pid === ui.selPid)
    if (!hasSel) { ui.selPid = null; st.confirmMode = null }

    root.querySelector('.dp-title').textContent =
      `Processes · ${stats.total || 0} total · ${stats.running || 0} running`

    root.querySelector('.dp-tree-toggle').classList.toggle('on', !!ui.tree)
    root.querySelector('.dp-threads-toggle').classList.toggle('on', !!ui.threads)

    root.querySelectorAll('table.procs thead th[data-col]').forEach(th => {
      const active = th.dataset.col === ui.sort.col
      th.classList.toggle('sorted', active)
      th.textContent = active ? `${th.dataset.label} ${ui.sort.asc ? '▲' : '▼'}` : th.dataset.label
    })

    const mainNice = root.querySelector('.dp-btn-nice')
    const mainKill = root.querySelector('.dp-btn-kill')
    const cDec = root.querySelector('.dp-confirm-dec')
    const cInc = root.querySelector('.dp-confirm-inc')
    const cTerm = root.querySelector('.dp-confirm-term')
    const cKill = root.querySelector('.dp-confirm-kill')
    const cCancel = root.querySelector('.dp-confirm-cancel')
    mainNice.disabled = !hasSel
    mainKill.disabled = !hasSel
    const mode = hasSel ? st.confirmMode : null
    mainNice.classList.toggle('hidden', mode != null)
    mainKill.classList.toggle('hidden', mode != null)
    cDec.classList.toggle('hidden', mode !== 'renice')
    cInc.classList.toggle('hidden', mode !== 'renice')
    cTerm.classList.toggle('hidden', mode !== 'kill')
    cKill.classList.toggle('hidden', mode !== 'kill')
    cCancel.classList.toggle('hidden', mode == null)

    const selLbl = root.querySelector('.dp-sel-lbl')
    if (st.resultMsg) {
      selLbl.textContent = st.resultMsg
    } else if (hasSel) {
      const proc = processes.find(p => p.pid === ui.selPid)
      selLbl.textContent = proc ? `PID ${ui.selPid} (${proc.name || proc.command || ''}) selected →` : `PID ${ui.selPid} selected →`
    } else {
      selLbl.textContent = 'no PID selected'
    }

    const rows = buildRows(processes, ui)
    root.querySelector('table.procs tbody').innerHTML =
      rows.map(r => renderRow(r, r.process.pid === ui.selPid)).join('')
  }

  return { mount, update }
})()
