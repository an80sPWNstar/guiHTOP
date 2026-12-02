// guiHTOP renderer — subscribes to sys-data, routes to active tab.

// Force-close any modals that Chromium's session restore may have left open
document.getElementById('manage-hosts-modal').style.display = 'none'
document.getElementById('web-modal').style.display = 'none'

// A phone browser that has never picked a skin starts on the phone view; a saved choice wins.
function defaultSkin() {
  const phone = window.guiHTOP.isWeb && window.matchMedia('(max-width: 640px)').matches
  return phone ? 'phone' : 'htop'
}

const state = {
  hosts: [],
  selectedHost: null,
  data: {},          // { [hostLabel]: latestPayload }
  procsVisible: {},  // { [hostLabel]: bool }
  procSort: { col: null, asc: false },
  skin: localStorage.getItem('guihtop-skin') || defaultSkin(),
  // htop+btop dashboard UI state (per-host where it makes sense)
  dash: {
    activeDrive: {},   // { [hostLabel]: driveName }
    filterText: '',
    selPid: null,
    tree: true,
    threads: false,
    sort: { col: 'CPU%', asc: false },
  },
  claudeDock: localStorage.getItem('guihtop-claude-dock') || 'top',  // top | bottom | off
  claudeUsage: null,
  claudeSwap: null,
}

const isDash = () => state.skin === 'htop' || state.skin === 'vram'

function applySkinClass() {
  document.body.classList.toggle('skin-bars', state.skin === 'bars')
  document.body.classList.toggle('skin-corvette', state.skin === 'corvette')
  document.body.classList.toggle('skin-htop', isDash())
  document.body.classList.toggle('skin-vram', state.skin === 'vram')
  document.body.classList.toggle('skin-phone', state.skin === 'phone')

  // The dashboard and the legacy card skins occupy the same panels; only one shows.
  const dash = isDash()
  for (const id of ['dash-single', 'dash-multi']) {
    document.getElementById(id).style.display = dash ? '' : 'none'
  }
  for (const id of ['single-sys', 'multi-hosts']) {
    document.getElementById(id).style.display = dash ? 'none' : ''
  }
  if (dash) {
    document.getElementById('single-proc-toggle').style.display = 'none'
    document.getElementById('single-procs').style.display = 'none'
  }
}
applySkinClass()

// ── Tab switching ───────────────────────────────
const tabBtns = document.querySelectorAll('.tab-btn')
const panels = {
  single: document.getElementById('panel-single'),
  multi: document.getElementById('panel-multi'),
}

tabBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    tabBtns.forEach(b => b.classList.remove('active'))
    btn.classList.add('active')
    Object.values(panels).forEach(p => p.classList.remove('active'))
    panels[btn.dataset.tab].classList.add('active')
    renderActive()
  })
})

function activeTab() {
  const btn = document.querySelector('.tab-btn.active')
  return btn ? btn.dataset.tab : 'single'
}

// ── Skin switching ─────────────────────────────
const skinSelect = document.getElementById('skin-select')
skinSelect.value = state.skin
skinSelect.addEventListener('change', () => {
  state.skin = skinSelect.value
  localStorage.setItem('guihtop-skin', state.skin)
  applySkinClass()
  document.getElementById('single-sys').innerHTML = ''
  document.getElementById('multi-hosts').innerHTML = ''
  multiSig = ''
  renderActive()
  renderClaudeStrip()
})

// ── Claude usage strip ─────────────────────────
// Off unless main.js was launched with --claude (see CLAUDE_ENABLED there). When off, the
// toggle and both docks are hidden and nothing subscribes; the code below is otherwise untouched.
const claudeEnabled = !!(window.guiHTOP.features && window.guiHTOP.features.claude)
const sshAgentAvailable = !!(window.guiHTOP.features && window.guiHTOP.features.sshAgent)
if (sshAgentAvailable) document.getElementById('ah-pass').placeholder = 'SSH password (leave blank to use your SSH agent)'
const claudeTopEl = document.getElementById('claude-strip-top')
const claudeBottomEl = document.getElementById('claude-strip-bottom')
const claudeBtn = document.getElementById('claude-toggle')
const claudeArrow = claudeBtn.querySelector('.cu-arrow')

function renderClaudeStrip() {
  if (!claudeEnabled) return
  const dock = state.claudeDock
  const on = dock !== 'off'
  const theme = ClaudeUsageStrip.theme(state.skin)

  claudeBtn.style.background = on ? theme.accent + '22' : ''
  claudeBtn.style.borderColor = on ? theme.accent + '88' : ''
  claudeBtn.style.color = on ? theme.accent : ''
  claudeArrow.textContent = on ? (dock === 'bottom' ? '▾' : '▴') : ''

  claudeTopEl.style.display = dock === 'top' ? 'block' : 'none'
  claudeBottomEl.style.display = dock === 'bottom' ? 'block' : 'none'

  const target = dock === 'top' ? claudeTopEl : dock === 'bottom' ? claudeBottomEl : null
  if (!target) return
  if (!target.querySelector('.cu-strip')) target.innerHTML = ClaudeUsageStrip.render()
  ClaudeUsageStrip.update(target, state.claudeUsage, state.skin, state.claudeSwap)
}

claudeBtn.addEventListener('click', () => {
  const order = ['top', 'bottom', 'off']
  state.claudeDock = order[(order.indexOf(state.claudeDock) + 1) % order.length]
  localStorage.setItem('guihtop-claude-dock', state.claudeDock)
  renderClaudeStrip()
})

if (claudeEnabled) {
  window.guiHTOP.onClaudeUsage((payload) => {
    state.claudeUsage = payload
    renderClaudeStrip()
  })

  window.guiHTOP.onClaudeSwap((payload) => {
    state.claudeSwap = payload
    renderClaudeStrip()
  })

  renderClaudeStrip()
} else {
  // Hide the entry points but leave the markup in place, so flipping the flag back on needs
  // no HTML change.
  claudeBtn.style.display = 'none'
  claudeTopEl.style.display = 'none'
  claudeBottomEl.style.display = 'none'
}

function skinModule() {
  if (state.skin === 'corvette') return { mod: SysCardCorvette, cls: '.corvette-card', upd: 'update' }
  if (state.skin === 'bars') return { mod: SysCardBars, cls: '.bar-card', upd: 'update' }
  return { mod: SysCard, cls: '.sys-card', upd: 'drawGauges' }
}

function renderSysCards(container, sysData, compact, hostLabel) {
  const { mod, cls, upd } = skinModule()
  const sig = (hostLabel || '') + '|' + state.skin
  const existing = container.querySelectorAll(cls)
  if (existing.length === 1 && container.dataset.cardSig === sig) {
    mod[upd](existing[0], sysData)
  } else {
    container.dataset.cardSig = sig
    container.innerHTML = mod.render(sysData, compact)
    const card = container.querySelector(cls)
    if (card) mod[upd](card, sysData)
  }
}

function renderErrorCard(host, msg) {
  return skinModule().mod.renderError(host, msg)
}

// ── Host select (Single tab) ────────────────────
const hostSelect = document.getElementById('host-select')
hostSelect.addEventListener('change', () => {
  state.selectedHost = hostSelect.value
  renderSingle()
})

function updateHostSelect() {
  const prev = hostSelect.value
  hostSelect.innerHTML = state.hosts
    .map(h => `<option value="${escapeHtml(h)}">${escapeHtml(h)}</option>`) // a label can be a remote machine's own hostname
    .join('')
  if (prev && state.hosts.includes(prev)) {
    hostSelect.value = prev
  }
  state.selectedHost = hostSelect.value
}

// ── Process table sorting ──────────────────────
const PROC_SORT_FIELDS = {
  'PID': 'pid',
  'USER': 'user',
  'CPU%': 'cpuPercent',
  'MEM%': 'memPercent',
  'STATE': 'state',
  'TIME': 'elapsedSecs',
  'COMMAND': 'command',
}

function sortProcesses(processes) {
  const { col, asc } = state.procSort
  if (!col || !processes) return processes
  const field = PROC_SORT_FIELDS[col]
  if (!field) return processes
  const sorted = [...processes].sort((a, b) => {
    const va = a[field] != null ? a[field] : (typeof a[field] === 'string' ? '' : -Infinity)
    const vb = b[field] != null ? b[field] : (typeof b[field] === 'string' ? '' : -Infinity)
    if (typeof va === 'string' && typeof vb === 'string') {
      const cmp = va.localeCompare(vb)
      return asc ? cmp : -cmp
    }
    if (va < vb) return asc ? -1 : 1
    if (va > vb) return asc ? 1 : -1
    return 0
  })
  return sorted
}

// ── htop+btop dashboard ─────────────────────────
const dashSingleEl = document.getElementById('dash-single')
const dashMultiEl = document.getElementById('dash-multi')
let dashMounted = false

function mountDash() {
  if (dashMounted) return
  const metrics = document.createElement('div')
  metrics.className = 'dash-metrics'
  dashSingleEl.append(metrics)

  DashSingle.mount(metrics, {
    onDrive: (name) => {
      if (state.selectedHost) state.dash.activeDrive[state.selectedHost] = name
      renderActive()
    },
  })

  const procs = metrics.querySelector('[data-r="procs-slot"]')
  DashProcs.mount(procs, {
    onKill: (pid, signal) => window.guiHTOP.killProcess(state.selectedHost, pid, signal),
    onRenice: (pid, niceValue) => window.guiHTOP.reniceProcess(state.selectedHost, pid, niceValue),
    onChange: () => renderActive(),
  })
  dashMounted = true
}

function renderDashSingle() {
  const payload = state.data[state.selectedHost]
  mountDash()
  const metrics = dashSingleEl.querySelector('.dash-metrics')
  const procs = dashSingleEl.querySelector('[data-r="procs-slot"]')

  if (!payload || !payload.ok) {
    metrics.classList.add('hidden')
    procs.classList.add('hidden')
    let note = dashSingleEl.querySelector('.dash-note')
    if (!note) {
      note = document.createElement('div')
      note.className = 'dash-note dim-note'
      dashSingleEl.prepend(note)
    }
    note.textContent = !payload
      ? 'Waiting for data...'
      : `${payload.host}: ${payload.error || 'Unknown error'}`
    return
  }

  const note = dashSingleEl.querySelector('.dash-note')
  if (note) note.remove()
  metrics.classList.remove('hidden')
  procs.classList.remove('hidden')

  const ui = state.dash
  DashSingle.update(metrics, payload, DashHistory.get(payload.host), {
    activeDrive: ui.activeDrive[payload.host],
  })
  DashProcs.update(procs, payload, ui)
}

function renderDashMulti() {
  const hist = {}
  for (const label of state.hosts) hist[label] = DashHistory.get(label)
  // DashMulti wipes the container it is given, so the grid wrapper has to be its own
  // element rather than a class on the panel.
  let grid = dashMultiEl.querySelector('.multi-grid')
  if (!grid) {
    grid = document.createElement('div')
    grid.className = 'multi-grid'
    dashMultiEl.append(grid)
  }
  DashMulti.update(grid, state.hosts, state.data, hist, {
    onPick: (label) => {
      hostSelect.value = label
      state.selectedHost = label
      document.querySelector('.tab-btn[data-tab="single"]').click()
    },
  })
}

// ── Rendering ───────────────────────────────────

function renderSingle() {
  if (isDash()) return renderDashSingle()
  const container = document.getElementById('single-sys')
  const procsDiv = document.getElementById('single-procs')
  const toggle = document.getElementById('single-proc-toggle')
  const payload = state.data[state.selectedHost]

  if (!payload) {
    container.innerHTML = '<div class="dim-note">Waiting for data...</div>'
    toggle.style.display = 'none'
    procsDiv.style.display = 'none'
    return
  }

  if (!payload.ok) {
    delete container.dataset.cardSig // the error card replaces the live one: force a full render on recovery
    container.innerHTML = renderErrorCard(payload.host, payload.error || 'Unknown error')
    toggle.style.display = 'none'
    procsDiv.style.display = 'none'
    return
  }

  renderSysCards(container, payload, false, payload.host)

  // Process toggle
  toggle.style.display = 'block'
  const show = state.procsVisible[state.selectedHost] || false
  toggle.textContent = show ? 'Hide Processes' : 'Show Processes'
  procsDiv.style.display = show ? 'block' : 'none'
  if (show) {
    procsDiv.innerHTML = ProcessTable.render(sortProcesses(payload.processes), state.procSort)
  }
}

let multiSig = ''

function renderMulti() {
  if (isDash()) return renderDashMulti()

  const container = document.getElementById('multi-hosts')

  const sig = state.hosts.map(label => {
    const p = state.data[label]
    if (!p) return label + ':wait'
    if (!p.ok) return label + ':err:' + (p.error || '')
    return label + ':ok'
  }).join('|') + '|' + state.skin

  if (sig !== multiSig) {
    multiSig = sig
    let html = ''
    for (const label of state.hosts) {
      const payload = state.data[label]
      html += `<div class="host-header">${escapeHtml(label)}</div>`
      if (!payload) {
        html += '<div class="dim-note">Waiting...</div>'
      } else if (!payload.ok) {
        html += `<div class="host-error">${escapeHtml(payload.error || 'Unknown error')}</div>`
      } else {
        html += `<div class="sys-grid" data-host-grid="${escapeHtml(label)}"></div>`
      }
    }
    container.innerHTML = html
  }

  for (const label of state.hosts) {
    const payload = state.data[label]
    if (!payload || !payload.ok) continue
    const grid = container.querySelector(`.sys-grid[data-host-grid="${CSS.escape(label)}"]`)
    if (!grid) continue
    renderSysCards(grid, payload, true, label)
  }
}

function renderActive() {
  if (state.skin === 'phone') {
    renderPhone()
    return
  }
  if (activeTab() === 'single') renderSingle()
  else renderMulti()
}

// ── Phone skin: host list and per-host detail page ──
// The open host lives in the URL hash, so the browser back gesture returns to the list.
let phoneOpenedHere = false // a tap made this history entry, so history.back() consumes it
let phoneScrollY = 0

function phoneHostFromHash() {
  const m = /^#box\/(.+)$/.exec(location.hash)
  if (!m) return null
  try {
    return decodeURIComponent(m[1])
  } catch {
    return null
  }
}

function renderPhone() {
  const open = phoneHostFromHash()
  const label = open !== null && state.hosts.includes(open) ? open : null // a removed host shows the list
  const listEl = document.getElementById('phone-hosts')
  const detailEl = document.getElementById('phone-detail')
  listEl.hidden = label !== null
  detailEl.hidden = label === null
  if (label !== null) PhoneDetail.update(detailEl, label, state.data[label], closePhoneDetail)
  else PhoneCards.update(listEl, state.hosts, state.data, openPhoneDetail)
}

function openPhoneDetail(label) {
  phoneScrollY = window.scrollY
  phoneOpenedHere = true
  location.hash = '#box/' + encodeURIComponent(label)
}

function closePhoneDetail() {
  if (phoneOpenedHere) {
    history.back() // consumes the entry the tap made; the hashchange then shows the list
    return
  }
  // Opened straight from a link: there is no earlier entry to go back to.
  history.replaceState(null, '', location.pathname + location.search)
  onPhoneHashChange()
}

function onPhoneHashChange() {
  if (state.skin !== 'phone') return
  renderActive()
  const detailShowing = !document.getElementById('phone-detail').hidden
  if (detailShowing) {
    window.scrollTo(0, 0)
  } else {
    window.scrollTo(0, phoneScrollY)
    phoneOpenedHere = false
  }
}

window.addEventListener('hashchange', onPhoneHashChange)

// ── Process toggle ──────────────────────────────
document.getElementById('single-proc-toggle').addEventListener('click', () => {
  const host = state.selectedHost
  state.procsVisible[host] = !state.procsVisible[host]
  renderSingle()
})

// ── Process table column sort (event delegation) ──
document.getElementById('single-procs').addEventListener('click', (e) => {
  const th = e.target.closest('th')
  if (!th) return
  const col = th.dataset.col
  if (!col || !PROC_SORT_FIELDS[col]) return
  if (state.procSort.col === col) {
    state.procSort.asc = !state.procSort.asc
  } else {
    state.procSort.col = col
    state.procSort.asc = false
  }
  renderSingle()
})

// Canvas graphs are sized from their client box, so a resize needs a redraw.
let resizeTimer = null
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(renderActive, 80)
})

// ── Data subscription ───────────────────────────
const statusText = document.getElementById('status-text')

window.guiHTOP.onData((payload) => {
  state.data[payload.host] = payload
  if (payload.ok) DashHistory.push(payload.host, payload)

  const d = new Date(payload.ts)
  statusText.textContent = `Last update: ${d.toLocaleTimeString()}`

  renderActive()
})

window.guiHTOP.onHostList((hosts) => {
  state.hosts = hosts
  updateHostSelect()
  renderActive()
})

// Fetch host list on load (in case event was missed)
window.guiHTOP.getHosts().then((hosts) => {
  if (hosts && hosts.length && state.hosts.length === 0) {
    state.hosts = hosts
    updateHostSelect()
  }
})

// ── Manage Hosts modal ──────────────────────────
const manageModal = document.getElementById('manage-hosts-modal')
const mhList = document.getElementById('mh-list')
const mhAddForm = document.getElementById('mh-add-form')
const mhAddToggle = document.getElementById('mh-add-toggle')
const ahError = document.getElementById('ah-error')
const ahFingerprint = document.getElementById('ah-fingerprint')
const ahFpHash = document.getElementById('ah-fp-hash')
const ahSubmit = document.getElementById('ah-submit')
let pendingFingerprint = null

function escapeHtml(s) {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML.replace(/"/g, '&quot;') // innerHTML leaves quotes alone; values also land in attributes
}

function resetAddForm() {
  ahError.style.display = 'none'
  ahFingerprint.style.display = 'none'
  pendingFingerprint = null
  ahSubmit.textContent = 'Add'
  ahSubmit.disabled = false
  document.getElementById('ah-host').value = ''
  document.getElementById('ah-user').value = ''
  document.getElementById('ah-pass').value = ''
  document.getElementById('ah-port').value = '22'
  document.getElementById('ah-label').value = ''
}

function isAuthError(error) {
  if (!error) return false
  const s = error.toLowerCase()
  return s.includes('no ssh agent or password') ||
    s.includes('authentication fail') ||
    s.includes('auth fail') ||
    s.includes('all configured authentication')
}

function renderHostList() {
  if (state.hosts.length === 0) {
    mhList.innerHTML = '<div class="dim-note">No hosts configured</div>'
    return
  }
  mhList.innerHTML = state.hosts.map(label => {
    const payload = state.data[label]
    const hasError = payload && !payload.ok
    const needsAuth = hasError && isAuthError(payload.error)
    const statusClass = hasError ? 'mh-status-error' : (payload ? 'mh-status-ok' : 'mh-status-wait')
    const statusText = hasError ? (needsAuth ? 'Needs password' : 'Error') : (payload ? 'Connected' : 'Waiting...')
    return `<div class="mh-row">
      <div class="mh-info">
        <span class="mh-label">${escapeHtml(label)}</span>
        <span class="${statusClass}">${statusText}</span>
        ${hasError && !needsAuth ? `<div class="mh-error-detail">${escapeHtml(payload.error || '')}</div>` : ''}
      </div>
      <div class="mh-actions">
        <button class="mh-btn mh-reconnect" data-label="${escapeHtml(label)}">Reconnect</button>
        <button class="mh-btn mh-remove" data-label="${escapeHtml(label)}">Remove</button>
      </div>
    </div>`
  }).join('')

  for (const label of state.hosts) {
    const payload = state.data[label]
    if (payload && !payload.ok && isAuthError(payload.error)) {
      const btn = mhList.querySelector(`.mh-reconnect[data-label="${CSS.escape(label)}"]`)
      if (btn) btn.click()
    }
  }
}

document.getElementById('manage-hosts-btn').addEventListener('click', () => {
  renderHostList()
  mhAddForm.style.display = 'none'
  mhAddToggle.textContent = '+ Add Host'
  resetAddForm()
  manageModal.style.display = 'flex'
})

document.getElementById('mh-close').addEventListener('click', () => {
  manageModal.style.display = 'none'
})

manageModal.addEventListener('click', (e) => {
  if (e.target === manageModal) manageModal.style.display = 'none'
})

mhAddToggle.addEventListener('click', () => {
  const showing = mhAddForm.style.display === 'block'
  mhAddForm.style.display = showing ? 'none' : 'block'
  mhAddToggle.textContent = showing ? '+ Add Host' : 'Cancel'
  if (!showing) {
    resetAddForm()
    document.getElementById('ah-host').focus()
  }
})

mhList.addEventListener('click', async (e) => {
  const btn = e.target.closest('.mh-btn')
  if (!btn) return
  const label = btn.dataset.label

  if (btn.classList.contains('mh-remove')) {
    await window.guiHTOP.removeHost(label)
    delete state.data[label]
    delete state.dash.activeDrive[label]
    DashHistory.forget(label)
    renderHostList()
    return
  }

  if (btn.classList.contains('mh-reconnect')) {
    const row = btn.closest('.mh-row')
    const existing = row.querySelector('.mh-pass-form')
    if (existing) { existing.remove(); return }

    const form = document.createElement('div')
    form.className = 'mh-pass-form'
    form.innerHTML = `<input type="password" class="modal-input mh-pass-input" placeholder="${sshAgentAvailable ? 'Password (blank to retry with your SSH agent)' : 'Enter password'}" />
      <button class="modal-btn submit mh-pass-go">Connect</button>`
    row.appendChild(form)

    const input = form.querySelector('.mh-pass-input')
    input.focus()

    const submit = async () => {
      const pw = input.value
      if (!pw && !sshAgentAvailable) return
      const result = await window.guiHTOP.editHost(label, { password: pw })
      if (result.ok) {
        form.remove()
        renderHostList()
      }
    }

    form.querySelector('.mh-pass-go').addEventListener('click', submit)
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') submit() })
  }
})

ahSubmit.addEventListener('click', async () => {
  const host = document.getElementById('ah-host').value.trim()
  const username = document.getElementById('ah-user').value.trim()
  const password = document.getElementById('ah-pass').value
  const port = parseInt(document.getElementById('ah-port').value, 10) || 22
  const label = document.getElementById('ah-label').value.trim() || host

  ahError.style.display = 'none'

  if (!host) {
    ahError.textContent = 'Hostname / IP is required'
    ahError.style.display = 'block'
    return
  }
  if (!username) {
    ahError.textContent = 'Username is required for remote hosts'
    ahError.style.display = 'block'
    return
  }
  if (!password && !sshAgentAvailable) {
    ahError.textContent = 'Password is required'
    ahError.style.display = 'block'
    return
  }

  ahSubmit.textContent = 'Connecting...'
  ahSubmit.disabled = true

  const config = { label, host, username, port, password }
  if (pendingFingerprint) {
    config.acceptFingerprint = true
    config._fingerprint = pendingFingerprint
  }

  const result = await window.guiHTOP.addHost(config)

  ahSubmit.disabled = false

  if (result.needsAccept) {
    pendingFingerprint = result.fingerprint
    ahFpHash.textContent = result.fingerprint
    ahFingerprint.style.display = 'block'
    ahSubmit.textContent = 'Accept & Add'
    return
  }

  if (!result.ok) {
    ahError.textContent = result.error
    ahError.style.display = 'block'
    ahSubmit.textContent = pendingFingerprint ? 'Accept & Add' : 'Add'
    return
  }

  // Success
  mhAddForm.style.display = 'none'
  mhAddToggle.textContent = '+ Add Host'
  resetAddForm()
  renderHostList()
})

// ── Web view indicator ──────────────────────────
// Shows whether the LAN web view is serving this window. Never shown in a browser
// (window.guiHTOP.isWeb), where refreshWeb() returns at once and the button stays hidden.
const webBtn = document.getElementById('web-indicator')
const webModal = document.getElementById('web-modal')
const webStatusMsg = document.getElementById('web-status-msg')
const webUrlList = document.getElementById('web-url-list')
const webFirewallBox = document.getElementById('web-firewall')
const webFirewallMsg = document.getElementById('web-firewall-msg')
const webFirewallFix = document.getElementById('web-firewall-fix')
const webClose = document.getElementById('web-close')

function setWebState(name) {
  webBtn.classList.remove('web-ok', 'web-warn', 'web-err')
  webBtn.classList.add('web-' + name)
}

async function refreshWeb() {
  if (window.guiHTOP.isWeb) return
  const st = await window.guiHTOP.getWebStatus().catch(() => null)
  if (!st) return
  if (!st.enabled) {
    webFirewallSeq++
    webBtn.hidden = true
    return
  }

  const urls = st.urls || []
  webUrlList.textContent = ''
  if (st.running && urls.length) {
    webBtn.textContent = 'WEB · ' + urls[0].replace(/^http:\/\//, '')
    setWebState('ok')
    webStatusMsg.textContent = 'Open one of these addresses in a browser on another device on your network:'
    for (const url of urls) {
      const row = document.createElement('div')
      row.textContent = url
      webUrlList.append(row)
    }
  } else if (st.running) {
    webBtn.textContent = 'WEB · no network address'
    setWebState('warn')
    webStatusMsg.textContent = 'The web view is running, but this PC has no network address right now.'
  } else {
    webBtn.textContent = 'WEB · not running'
    setWebState('err')
    webStatusMsg.textContent = (st.error || 'The web view could not start.') +
      ' Close the program using port ' + st.wantedPort +
      ', or start guiHTOP with --web-port= and another port number.'
  }
  webBtn.hidden = false

  if (st.running) {
    updateWebFirewall()
  } else {
    webFirewallSeq++
    webFirewallBox.hidden = true
  }
}

// seq drops a late answer when refreshWeb ran again meanwhile, including a
// refresh that found the server stopped and so started no new check.
let webFirewallSeq = 0
async function updateWebFirewall() {
  const seq = ++webFirewallSeq
  const fw = await window.guiHTOP.getWebFirewall().catch(() => null)
  if (seq !== webFirewallSeq) return
  if (fw && fw.state === 'blocked') {
    webBtn.textContent = 'WEB · blocked by firewall'
    setWebState('warn')
    webFirewallMsg.textContent = 'Windows Firewall is blocking guiHTOP on this PC, so other devices cannot open this page yet. ' +
      'The button asks for administrator permission (the prompt names Windows PowerShell), switches off the block rules Windows made for guiHTOP, ' +
      'and allows the web view port on private and work networks only.'
    webFirewallFix.disabled = false
    webFirewallBox.hidden = false
  } else {
    webFirewallBox.hidden = true
  }
}

webFirewallFix.addEventListener('click', async () => {
  webFirewallFix.disabled = true
  webFirewallMsg.textContent = 'Waiting for permission…'
  const r = await window.guiHTOP.allowWebFirewall().catch(() => null)
  if (r && r.ok) {
    // Re-enable first: if the refresh cannot read the status, the button must not stay dead.
    webFirewallFix.disabled = false
    webFirewallMsg.textContent = 'Allowed. Checking…'
    refreshWeb()
    return
  }
  webFirewallMsg.textContent = (r && r.error) || 'Windows Firewall could not be changed.'
  webFirewallFix.disabled = false
})

webBtn.addEventListener('click', () => {
  webModal.style.display = 'flex'
  refreshWeb()
})

function closeWebModal() {
  webModal.style.display = 'none'
}
webClose.addEventListener('click', closeWebModal)
webModal.addEventListener('click', (e) => {
  if (e.target === webModal) closeWebModal()
})

refreshWeb()
