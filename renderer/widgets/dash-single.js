// Single-host dashboard — btop-style history graphs + per-core meters, host-info strip,
// GPU/network/disk cards. The htop process panel is DashProcs; this file leaves an empty
// `.card-procs` slot in the grid for it and never touches process rows itself.

const DashSingle = (() => {
  // DashGraph.draw needs literal hex (it does `color + '55'` string concat), so these
  // mirror the --color-* custom properties dash.css defines — keep them in sync.
  const HEX = {
    cpu: '#4C9AFF',
    mem: '#F5A623',
    netRx: '#00D4AA',
    netTx: '#7EC8E3',
    diskR: '#FFD60A',
    diskW: '#FF9500',
  }

  function esc(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]))
  }

  // Per-root rebuild cache (core/GPU/drive DOM is expensive to rebuild — only do it when
  // the shape actually changes). WeakMap so nothing leaks if a root is torn down.
  const stateMap = new WeakMap()

  function skeleton() {
    return `
      <div class="host-strip">
        <span class="os-logo">⬢</span>
        <span>OS <b data-f="os">—</b></span>
        <span class="dot">·</span>
        <span>kernel <b data-f="kernel">—</b></span>
        <span class="dot">·</span>
        <span>arch <b data-f="arch">—</b></span>
        <span class="dot">·</span>
        <span>up <b data-f="up">—</b></span>
        <span class="dot">·</span>
        <span>ip <b data-f="ip">—</b></span>
        <span class="dot">·</span>
        <span>sshd <b data-f="sshd">—</b></span>
      </div>
      <div class="dash">
        <div class="card card-cpu">
          <div class="card-head">
            <div class="card-title" data-f="cpu-title">CPU</div>
            <span class="sub" data-f="load">load — — —</span>
            <div class="card-val v-cpu" data-f="cpu-val">—</div>
          </div>
          <canvas class="graph" data-r="cpu-graph"></canvas>
          <div class="core-grid" data-r="core-grid"></div>
        </div>

        <div class="card card-mem">
          <div class="card-head">
            <div class="card-title">Memory</div>
            <div class="card-val v-mem" data-f="mem-val">—</div>
          </div>
          <canvas class="graph" data-r="mem-graph"></canvas>
          <div class="bar-row"><span class="lbl">mem</span><div class="bar-track"><div class="bar-fill f-mem" data-f="mem-fill"></div></div><span class="num" data-f="mem-num">—</span></div>
          <div class="bar-row"><span class="lbl">swap</span><div class="bar-track"><div class="bar-fill f-swap" data-f="swap-fill"></div></div><span class="num" data-f="swap-num">—</span></div>
        </div>

        <div class="card card-gpu" data-r="gpu-card">
          <div class="card-head">
            <div class="card-title" data-f="gpu-title">GPU</div>
            <div class="legend">
              <span><i class="k-cpu"></i>util</span>
              <span><i class="k-mem"></i>vram</span>
            </div>
            <div class="card-val v-cpu" data-f="gpu-val">—</div>
          </div>
          <div class="gpu-body">
            <canvas class="graph" data-r="gpu-graph"></canvas>
            <div class="gpu-rows" data-r="gpu-rows"></div>
          </div>
        </div>

        <div class="card card-net">
          <div class="card-head">
            <div class="card-title" data-f="net-title">Network</div>
            <div class="legend">
              <span><i class="k-rx"></i>rx</span>
              <span><i class="k-tx"></i>tx</span>
            </div>
            <div class="card-val v-net v-sm" data-f="net-val">—</div>
          </div>
          <canvas class="graph" data-r="net-graph"></canvas>
        </div>

        <div class="card card-disk">
          <div class="card-head">
            <div class="card-title">Disk</div>
            <div class="drive-chips" data-r="drive-chips"></div>
            <div class="card-val v-disk v-sm" data-f="disk-val">—</div>
          </div>
          <canvas class="graph" data-r="disk-graph"></canvas>
          <div class="bar-row"><span class="lbl">used</span><div class="bar-track"><div class="bar-fill f-cap" data-f="disk-cap-fill"></div></div><span class="num" data-f="disk-cap-num">—</span></div>
        </div>

        <div class="card card-procs" data-r="procs-slot"></div>
      </div>`
  }

  function mount(root, handlers) {
    root.innerHTML = skeleton()
    stateMap.set(root, { cores: -1, gpuKey: '', driveKey: '', coreFills: [], gpuRows: [] })

    // Delegated listener — the container element persists across chip rebuilds, so this
    // stays wired even after `.chip` children are replaced.
    const chips = root.querySelector('[data-r="drive-chips"]')
    if (chips) {
      chips.addEventListener('click', e => {
        const btn = e.target.closest ? e.target.closest('.chip') : null
        if (!btn || !handlers || !handlers.onDrive) return
        handlers.onDrive(btn.dataset.drive)
      })
    }
  }

  function setText(root, field, text) {
    const el = root.querySelector(`[data-f="${field}"]`)
    if (el) el.textContent = text
  }

  function zeros() {
    return DashGraph.series()
  }

  function fmtCtx(n) {
    return `${Math.round(n / 1024)}k`
  }

  function buildCoreGrid(root, s, count) {
    const grid = root.querySelector('[data-r="core-grid"]')
    if (!grid) return
    grid.style.gridTemplateColumns = `repeat(${Math.min(12, count) || 1}, 1fr)`
    grid.innerHTML = Array.from({ length: count }, (_, i) =>
      `<div class="core"><span class="lbl">${i}</span><div class="fill f-cpu"></div></div>`
    ).join('')
    s.coreFills = Array.from(grid.querySelectorAll('.fill'))
    s.cores = count
  }

  function buildGpuRows(root, s, gpus) {
    const rows = root.querySelector('[data-r="gpu-rows"]')
    if (!rows) return
    rows.innerHTML = gpus.map(g => `
      <div class="gpu-item">
        <div class="gpu-row">
          <span class="gname">${esc(g.name)}</span>
          <div class="bar-track"><div class="bar-fill f-util"></div></div>
          <span class="gnum"></span>
          <div class="bar-track"><div class="bar-fill f-vram"></div></div>
          <span class="gnum"></span>
          <span class="gpu-temp"></span>
        </div>
        <div class="gpu-holder"><span class="badge"></span><span class="gh-file"></span><span class="gh-ctx"></span><span class="gh-gb"></span></div>
      </div>`).join('')
    s.gpuRows = Array.from(rows.children).map(item => {
      const row = item.querySelector('.gpu-row')
      const fills = row.querySelectorAll('.bar-fill')
      const nums = row.querySelectorAll('.gnum')
      const holder = item.querySelector('.gpu-holder')
      return {
        util: fills[0], utilNum: nums[0], vram: fills[1], vramNum: nums[1], temp: row.querySelector('.gpu-temp'),
        badge: holder.querySelector('.badge'), file: holder.querySelector('.gh-file'),
        ctx: holder.querySelector('.gh-ctx'), gb: holder.querySelector('.gh-gb'),
      }
    })
    s.gpuKey = gpus.map(g => g.name).join('|') + ':' + gpus.length
  }

  function buildDriveChips(root, s, disks) {
    const chipsEl = root.querySelector('[data-r="drive-chips"]')
    if (!chipsEl) return
    chipsEl.innerHTML = disks.map(d =>
      `<button type="button" class="chip" data-drive="${esc(d.name)}">${esc(d.name)}</button>`
    ).join('')
    s.driveKey = disks.map(d => d.name).join('|')
  }

  function update(root, payload, hist, ui) {
    const s = stateMap.get(root)
    if (!s) return
    hist = hist || {}

    // ── Host strip ──
    const hostinfo = payload.hostinfo
    setText(root, 'os', hostinfo ? hostinfo.os : '—')
    setText(root, 'kernel', hostinfo ? hostinfo.kernel : '—')
    setText(root, 'arch', hostinfo ? hostinfo.arch : '—')
    setText(root, 'ip', hostinfo && hostinfo.ip ? hostinfo.ip : '—')
    setText(root, 'up', DashGraph.fmtUptime(payload.system && payload.system.uptime))
    const sshdEl = root.querySelector('[data-f="sshd"]')
    if (sshdEl) {
      sshdEl.textContent = payload.ok ? 'connected' : 'disconnected'
      sshdEl.style.color = payload.ok ? 'var(--color-normal)' : 'var(--color-critical)'
    }

    // ── CPU ──
    const cpu = payload.cpu || {}
    // Windows reports no load average (loadAvg null) — say so rather than showing a fake 0.00.
    const load = payload.system && payload.system.loadAvg
    setText(root, 'cpu-title', `CPU · ${cpu.model || 'Unknown CPU'}`)
    setText(root, 'load', Array.isArray(load)
      ? `load ${load[0].toFixed(2)} ${load[1].toFixed(2)} ${load[2].toFixed(2)}`
      : 'load —')
    setText(root, 'cpu-val', `${Math.round(cpu.usage || 0)}%`)

    const perCore = cpu.perCore || []
    if (perCore.length !== s.cores) buildCoreGrid(root, s, perCore.length)
    perCore.forEach((v, i) => {
      const fill = s.coreFills[i]
      if (!fill) return
      const pct = Math.max(0, Math.min(100, v || 0))
      fill.style.height = pct + '%'
      const crit = pct > 85
      fill.classList.toggle('crit', crit)
      fill.classList.toggle('warn', !crit && pct > 65)
    })
    DashGraph.draw(root.querySelector('[data-r="cpu-graph"]'), [{ data: hist.cpu || zeros(), color: HEX.cpu }], { max: 100 })

    // ── Memory ──
    const mem = payload.memory || {}
    const swap = payload.swap || {}
    const memUsedB = (mem.used || 0) * 1024
    const memTotalB = (mem.total || 0) * 1024
    const swapUsedB = (swap.used || 0) * 1024
    setText(root, 'mem-val', `${DashGraph.fmtBytes(memUsedB)} / ${DashGraph.fmtBytes(memTotalB)}`)
    const memFill = root.querySelector('[data-f="mem-fill"]')
    if (memFill) memFill.style.width = (mem.percent || 0) + '%'
    setText(root, 'mem-num', `${mem.percent || 0}%`)
    const swapFill = root.querySelector('[data-f="swap-fill"]')
    if (swapFill) swapFill.style.width = (swap.percent || 0) + '%'
    setText(root, 'swap-num', `${DashGraph.fmtBytes(swapUsedB)} · ${swap.percent || 0}%`)
    DashGraph.draw(root.querySelector('[data-r="mem-graph"]'), [{ data: hist.mem || zeros(), color: HEX.mem }], { max: 100 })

    // ── GPU (whole card hidden when empty) ──
    const gpus = payload.gpus || []
    const gpuCard = root.querySelector('[data-r="gpu-card"]')
    if (!gpus.length) {
      if (gpuCard) gpuCard.classList.add('hidden')
    } else {
      if (gpuCard) gpuCard.classList.remove('hidden')
      const gpuKey = gpus.map(g => g.name).join('|') + ':' + gpus.length
      if (gpuKey !== s.gpuKey) buildGpuRows(root, s, gpus)
      setText(root, 'gpu-title', `GPU · ${gpus.length} device${gpus.length > 1 ? 's' : ''}`)
      const utils = gpus.map(g => g.util).filter(v => v != null)
      const avg = utils.length ? utils.reduce((a, b) => a + b, 0) / utils.length : 0
      setText(root, 'gpu-val', `avg ${Math.round(avg)}%`)
      gpus.forEach((g, i) => {
        const row = s.gpuRows[i]
        if (!row) return
        row.util.style.width = (g.util != null ? g.util : 0) + '%'
        row.utilNum.textContent = g.util != null ? `${Math.round(g.util)}% util` : '— util'
        const vramPct = g.memTotal ? (g.memUsed / g.memTotal) * 100 : 0
        row.vram.style.width = vramPct + '%'
        row.vramNum.textContent = `${DashGraph.fmtBytes(g.memUsed || 0)} / ${DashGraph.fmtBytes(g.memTotal || 0)}`
        row.temp.textContent = g.temp != null ? `${g.temp}°C` : '—'
        const tCrit = g.temp != null && g.temp > 80
        const tWarn = g.temp != null && !tCrit && g.temp > 70
        row.temp.classList.toggle('crit', tCrit)
        row.temp.classList.toggle('warn', tWarn)
        row.temp.classList.toggle('ok', g.temp != null && !tCrit && !tWarn)

        const holder = g.holder
        if (holder) {
          const kind = holder.kind === 'llm' || holder.kind === 'sd' ? holder.kind : 'other'
          row.badge.textContent = holder.program
          row.badge.className = `badge badge-${kind}`
          row.file.textContent = holder.name || ''
          row.file.title = holder.name || ''
          row.ctx.textContent = holder.ctx ? `· ${fmtCtx(holder.ctx)} ctx` : ''
          row.gb.textContent = holder.vram != null ? `· ${DashGraph.fmtBytes(holder.vram)}` : ''
        } else {
          row.badge.textContent = 'idle'
          row.badge.className = 'badge badge-idle'
          row.file.textContent = ''
          row.file.title = ''
          row.ctx.textContent = ''
          row.gb.textContent = ''
        }
      })
      const gpuHist = hist.gpu && hist.gpu.length ? hist.gpu : zeros()
      DashGraph.draw(root.querySelector('[data-r="gpu-graph"]'), [{ data: gpuHist, color: HEX.cpu }], { max: 100 })
    }

    // ── Network (aggregated across every interface) ──
    const net = payload.network || []
    setText(root, 'net-title', net.length === 1 ? `Network · ${net[0].name}` : `Network · ${net.length} ifaces`)
    const rxNow = net.reduce((a, n) => a + (n.rxBps || 0), 0)
    const txNow = net.reduce((a, n) => a + (n.txBps || 0), 0)
    setText(root, 'net-val', `▼ ${DashGraph.fmtRate(rxNow)} · ▲ ${DashGraph.fmtRate(txNow)}`)
    DashGraph.draw(root.querySelector('[data-r="net-graph"]'), [
      { data: hist.rx || zeros(), color: HEX.netRx },
      { data: hist.tx || zeros(), color: HEX.netTx },
    ])

    // ── Disk ──
    const disks = payload.disks || []
    const driveKey = disks.map(d => d.name).join('|')
    if (driveKey !== s.driveKey) buildDriveChips(root, s, disks)

    let activeDrive = ui && ui.activeDrive
    if (!disks.some(d => d.name === activeDrive)) {
      // Prefer the system drive, then the largest measured one: real hosts list unmounted spares
      // first (/proc/diskstats) and those have no capacity to show at all.
      const measured = disks.filter(d => d.capTotal != null)
      const system = measured.find(d => d.mount === '/' || /^C:/.test(d.mount || ''))
      const pick = system || (measured.length
        ? measured.reduce((a, b) => (b.capTotal > a.capTotal ? b : a))
        : disks[0])
      activeDrive = pick ? pick.name : null
    }
    root.querySelectorAll('[data-r="drive-chips"] .chip').forEach(c => {
      c.classList.toggle('active', c.dataset.drive === activeDrive)
    })

    const active = disks.find(d => d.name === activeDrive)
    const capFill = root.querySelector('[data-f="disk-cap-fill"]')
    if (active) {
      setText(root, 'disk-val', `R ${DashGraph.fmtRate(active.readBps || 0)} · W ${DashGraph.fmtRate(active.writeBps || 0)}`)
      if (active.capPercent != null) {
        if (capFill) {
          capFill.style.width = active.capPercent + '%'
          const crit = active.capPercent > 85
          capFill.classList.toggle('crit', crit)
          capFill.classList.toggle('warn', !crit && active.capPercent > 70)
        }
        setText(root, 'disk-cap-num', `${DashGraph.fmtBytes(active.capUsed || 0)} / ${DashGraph.fmtBytes(active.capTotal || 0)}`)
      } else {
        if (capFill) {
          capFill.style.width = '0%'
          capFill.classList.remove('crit', 'warn')
        }
        setText(root, 'disk-cap-num', '—')
      }
      const dh = (hist.drives && hist.drives[activeDrive]) || { r: zeros(), w: zeros() }
      DashGraph.draw(root.querySelector('[data-r="disk-graph"]'), [
        { data: dh.r || zeros(), color: HEX.diskR },
        { data: dh.w || zeros(), color: HEX.diskW },
      ])
    } else {
      setText(root, 'disk-val', '—')
      setText(root, 'disk-cap-num', '—')
      if (capFill) {
        capFill.style.width = '0%'
        capFill.classList.remove('crit', 'warn')
      }
      DashGraph.draw(root.querySelector('[data-r="disk-graph"]'), [])
    }
  }

  return { mount, update }
})()
