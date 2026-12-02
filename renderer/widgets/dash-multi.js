// Multi-host dashboard — grid of mini cards.

const DashMulti = (() => {
  function esc(str) {
    const el = document.createElement('span')
    el.textContent = str
    return el.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
  }

  function fmtCtx(n) {
    return `${Math.round(n / 1024)}k`
  }

  let prevHosts = []
  let prevStates = {} // { host: 'ok' | 'error' | 'waiting' }
  let prevGpus = {} // { host: true if the card was built with GPU elements }
  let cardEls = {} // { host: { card, dotEl, cpuEl, canvas, memFill, memNum, netEl, loadEl, gpuEl } }

  function getState(data) {
    if (!data) return 'waiting'
    return data.ok ? 'ok' : 'error'
  }

  function hasGpuOf(data) {
    return !!(data && data.gpus && data.gpus.length > 0)
  }

  function shouldRebuild(hosts, dataByHost) {
    // Rebuild if host list changed, any host's state changed, or a host gained or lost its GPUs
    if (hosts.length !== prevHosts.length) return true
    if (hosts.some((h, i) => h !== prevHosts[i])) return true
    return hosts.some(h => getState(dataByHost[h]) !== prevStates[h] || hasGpuOf(dataByHost[h]) !== prevGpus[h])
  }

  function buildCards(container, hosts, dataByHost) {
    container.innerHTML = ''
    cardEls = {}
    prevHosts = [...hosts]
    prevStates = {}
    prevGpus = {}

    hosts.forEach(label => {
      const data = dataByHost[label]
      const state = getState(data)
      prevStates[label] = state
      prevGpus[label] = hasGpuOf(data)

      const card = document.createElement('div')
      card.className = 'card mini-card'
      card.dataset.host = label

      if (state === 'error') {
        // Error state: show error message, no graph
        const errorMsg = data.error || 'Unknown error'
        card.innerHTML = `
          <div class="mini-head">
            <span class="status-dot err"></span>
            <span class="mini-name">${esc(label)}</span>
          </div>
          <div class="mini-error">${esc(errorMsg)}</div>
        `
        container.appendChild(card)
        return
      }

      // OK or waiting state
      const hostinfo = (data && data.hostinfo) || {}
      const os = hostinfo.os || '—'
      const ip = hostinfo.ip || '—'
      const cpu = (data && data.cpu) || {}
      const sys = (data && data.system) || {}
      // loadAvg is null on Windows hosts, which have no equivalent metric.
      const loadTxt = Array.isArray(sys.loadAvg) && Number.isFinite(sys.loadAvg[0]) ? `load ${sys.loadAvg[0].toFixed(2)}` : 'load —'
      const cores = cpu.logicalCores || 0
      const hasGpus = data && data.gpus && data.gpus.length > 0

      card.innerHTML = `
        <div class="mini-head">
          <span class="status-dot${state === 'waiting' ? ' wait' : ''}"></span>
          <span class="mini-name">${esc(label)}</span>
          <span class="mini-os">${esc(os)} · ${esc(ip)}</span>
          <span class="mini-cpu">--</span>
        </div>
        <canvas class="graph"></canvas>
        <div class="bar-row">
          <span class="lbl">mem</span>
          <div class="bar-track">
            <div class="bar-fill f-mem"></div>
          </div>
          <span class="num">--</span>
        </div>
        <div class="mini-foot">
          <span class="net">▼ -- ▲ --</span>
          <span class="load">${loadTxt}</span>
          <span class="cores">${esc(cores)} cores</span>
          ${hasGpus ? `<span class="gpu-indicator v-cpu">--</span>` : ''}
        </div>
        ${hasGpus ? '<div class="holder-strip"></div>' : ''}
      `

      container.appendChild(card)

      // Cache element references
      const dotEl = card.querySelector('.status-dot')
      const cpuEl = card.querySelector('.mini-cpu')
      const canvas = card.querySelector('canvas')
      const memFill = card.querySelector('.bar-fill')
      const memNum = card.querySelector('.bar-row .num')
      const netEl = card.querySelector('.net')
      const loadEl = card.querySelector('.load')
      const gpuEl = hasGpus ? card.querySelector('.gpu-indicator') : null
      const holderEl = hasGpus ? card.querySelector('.holder-strip') : null

      cardEls[label] = {
        card, dotEl, cpuEl, canvas, memFill, memNum, netEl, loadEl, gpuEl, holderEl, holderSig: null
      }
    })
  }

  function update(container, hosts, dataByHost, histByHost, handlers) {
    const needsRebuild = shouldRebuild(hosts, dataByHost)

    if (needsRebuild) {
      buildCards(container, hosts, dataByHost)
    }

    // Setup click handler on container (only once)
    if (!container._dashMultiClickSetup) {
      container.addEventListener('click', (e) => {
        const card = e.target.closest('.mini-card')
        if (card && card.dataset.host) {
          handlers.onPick(card.dataset.host)
        }
      })
      container._dashMultiClickSetup = true
    }

    // Update text/widths per host
    hosts.forEach(label => {
      const els = cardEls[label]
      if (!els) return

      const data = dataByHost[label]
      if (!data || !data.ok) return // Don't update error/waiting states

      const hist = histByHost[label]
      const cpu = data.cpu || {}
      const mem = data.memory || {}
      const sys = data.system || {}

      // CPU%
      const cpuVal = cpu.usage != null ? Math.round(cpu.usage) + '%' : '--'
      if (els.cpuEl) els.cpuEl.textContent = cpuVal

      // Memory bar + text
      const memPct = mem.percent != null ? mem.percent : 0
      if (els.memFill) els.memFill.style.width = memPct + '%'
      if (els.memNum) {
        if (mem.used != null && mem.total != null) {
          // Memory is in kB; convert to bytes for fmtBytes
          const usedStr = DashGraph.fmtBytes(mem.used * 1024)
          const totalStr = DashGraph.fmtBytes(mem.total * 1024)
          els.memNum.textContent = `${usedStr} / ${totalStr}`
        } else {
          els.memNum.textContent = '-- / --'
        }
      }

      // Network rates
      if (els.netEl) {
        if (hist && hist.rx && hist.tx) {
          const rx = hist.rx[hist.rx.length - 1]
          const tx = hist.tx[hist.tx.length - 1]
          const rxStr = rx != null ? DashGraph.fmtRate(rx) : '--'
          const txStr = tx != null ? DashGraph.fmtRate(tx) : '--'
          els.netEl.textContent = `▼ ${rxStr} ▲ ${txStr}`
        } else {
          els.netEl.textContent = '▼ -- ▲ --'
        }
      }

      // Load average (already set in buildCards, no need to update every tick)
      // but we can update it anyway if it changes:
      // loadAvg is null on Windows hosts, which have no equivalent metric.
      const loadTxt = Array.isArray(sys.loadAvg) && Number.isFinite(sys.loadAvg[0]) ? `load ${sys.loadAvg[0].toFixed(2)}` : 'load —'
      if (els.loadEl) els.loadEl.textContent = loadTxt

      // GPU mean utilization (if present)
      if (els.gpuEl && data.gpus && data.gpus.length > 0 && hist && hist.gpu && hist.gpu.length > 0) {
        const gpuMean = hist.gpu[hist.gpu.length - 1]
        const gpuPct = gpuMean != null ? Math.round(gpuMean) + '%' : '--'
        els.gpuEl.textContent = `${data.gpus.length}× GPU ${gpuPct}`
      }

      // VRAM holder strip — rebuilt only when the attribution signature changes.
      if (els.holderEl && data.gpus) {
        const gpus = data.gpus
        const sig = JSON.stringify(gpus.map(g => (g.holder ? [g.holder.program, g.holder.name, g.holder.ctx, g.holder.kind] : null)))
        if (sig !== els.holderSig) {
          els.holderSig = sig
          els.holderEl.innerHTML = gpus.map((g, i) => {
            const h = g.holder
            if (!h) {
              return `<span class="seg"><span class="hs-label">GPU${i}</span> <span class="badge badge-idle">idle</span></span>`
            }
            const kind = h.kind === 'llm' || h.kind === 'sd' ? h.kind : 'other'
            const ctx = h.ctx ? ` <span class="sep">·</span> <span>${esc(fmtCtx(h.ctx))} ctx</span>` : ''
            return `<span class="seg"><span class="hs-label">GPU${i}</span> <span class="badge badge-${kind}">${esc(h.program)}</span> <span class="hs-model" title="${esc(h.name || '')}">${esc(h.name || '')}</span>${ctx}</span>`
          }).join('')
        }
      }

      // CPU history graph
      if (els.canvas && hist && hist.cpu) {
        DashGraph.draw(els.canvas, [{ data: hist.cpu, color: '#4C9AFF' }], { max: 100 })
      }
    })
  }

  return { update }
})()
