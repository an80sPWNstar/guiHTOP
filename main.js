const { app, BrowserWindow, ipcMain, safeStorage } = require('electron')
const os = require('os')
const http = require('http')
const fs = require('fs')
const path = require('path')
const {
  loadHosts, validate, DEFAULT_HOSTS,
  loadSavedHosts, saveHostList,
  loadKnownHosts, saveKnownHost,
} = require('./src/config/hosts')
const { startHost } = require('./src/collectors/service')
const { startClaudeUsage } = require('./src/collectors/claude-usage')
const { startClaudeSwap } = require('./src/collectors/claude-swap')
const { testConnect } = require('./src/collectors/ssh')
const remote = require('./src/collectors/remote')
const { killCommand, reniceCommand, execLocalArgv, VIA_WSL } = require('./src/collectors/linux-cmds')
const { createWebServer } = require('./src/web/web-server')
const winFirewall = require('./src/web/win-firewall')
const { forWeb } = require('./src/web/web-redact')

const isDev = process.argv.includes('--dev')
const useMock = process.argv.includes('--mock')

// The debug server can drive the UI (switch tabs, resize, screenshot), so it is off in a normal
// run and never leaves this machine: --dev, --debug-server or GUIHTOP_DEBUG_SERVER=1 turn it on,
// and it binds 127.0.0.1 only.
const debugServerEnabled = isDev || process.argv.includes('--debug-server') || process.env.GUIHTOP_DEBUG_SERVER === '1'

// Claude usage/swap strip: off unless launched with --claude. The whole feature (collectors,
// preload channels, renderer strip) stays in the tree — this flag is the only switch, and it is
// forwarded to the renderer as a preload argument so both sides read one source of truth.
const CLAUDE_ENABLED = process.argv.includes('--claude')

// View-only LAN web view: off unless launched with --web. --web-port=N overrides the port.
// 17590 is the debug server, 17592 the web view (guiTOP uses 17580-17582).
const WEB_ENABLED = process.argv.includes('--web')
const WEB_PORT_DEFAULT = 17592

function webPort() {
  const m = process.argv.map(a => /^--web-port=(\d+)$/.exec(a)).find(Boolean)
  const p = m ? Number(m[1]) : NaN
  return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : WEB_PORT_DEFAULT
}

// Local host on Windows reads performance counters by default (real Windows metrics). --wsl-local
// forces the older path that reads WSL's /proc, which reports the VM rather than Windows.
const LOCAL_TRANSPORT = process.argv.includes('--wsl-local') ? 'wsl' : 'auto'
const WIN_LOCAL = process.platform === 'win32' && LOCAL_TRANSPORT !== 'wsl'
const winProc = process.platform === 'win32' ? require('./src/collectors/windows') : null

const PRELOAD = path.join(__dirname, 'preload.js')

let win = null
const activeHosts = []     // validated host entries
const rawHosts = []        // raw configs (for persistence — no passwords)
const hostHandles = {}     // { label: stopHandle }
const hostPasswords = {}   // { label: password } — in memory only, never persisted
// On Linux with no keyring Electron falls back to the 'basic_text' backend, which
// encrypts with a hardcoded password. Passwords then stay in memory only.
function canStorePasswords() {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false
  return true
}
let claudeUsageHandle = null
let claudeSwapHandle = null
const lastPayloads = {}    // { label: last sys-data payload } — replayed to a browser joining the web view

// Claude usage and account data never leave this PC; the browser page has the Claude strip switched off.
const WEB_CHANNELS = new Set(['sys-data', 'host-list'])

// One push reaches the window and, for the channels the web view shows, every browser on it.
function pushAll(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  // Browsers get the trimmed copy; the window keeps full command lines and error text.
  if (WEB_ENABLED && WEB_CHANNELS.has(channel) && webServer.status().clients > 0) {
    webServer.publish(channel, forWeb(channel, payload))
  }
}

// Nothing listens unless --web was given.
const webServer = createWebServer({
  root: __dirname,
  hostname: os.hostname(),
  api: { hosts: () => activeHosts.map(h => h.label) },
  getSnapshot: webSnapshot,
  log: (msg) => console.error(`[web] ${msg}`),
})
let webReady = Promise.resolve()

// A browser joining mid-session needs the current state, not just the next push.
function webSnapshot() {
  const snap = [['host-list', activeHosts.map(h => h.label)]]
  for (const h of activeHosts) {
    if (lastPayloads[h.label]) snap.push(['sys-data', forWeb('sys-data', lastPayloads[h.label])])
  }
  return snap
}

function webStatus() {
  const st = webServer.status()
  const urls = []
  if (st.running) {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        // Node reports family as the string 'IPv4' or the number 4, depending on version.
        if ((a.family === 'IPv4' || a.family === 4) && !a.internal) urls.push(`http://${a.address}:${st.port}`)
      }
    }
  }
  return { enabled: WEB_ENABLED, running: st.running, port: st.port, wantedPort: webPort(), urls, error: st.error }
}

function broadcastHostList() {
  pushAll('host-list', activeHosts.map(h => h.label))
}

// Attach in-memory password + known host key for SSH — shared by the collector
// and the process-action handlers below, so credentials are assembled once.
function withCredentials(hostEntry) {
  const enriched = { ...hostEntry }
  if (!enriched.local) {
    if (hostPasswords[enriched.label]) enriched.password = hostPasswords[enriched.label]
    const known = loadKnownHosts(app.getPath('userData'))
    const hk = `${enriched.host}:${enriched.port || 22}`
    if (known[hk]) enriched.knownHostKey = known[hk]
  }
  return enriched
}

function startCollector(hostEntry) {
  const enriched = withCredentials(hostEntry)
  hostHandles[hostEntry.label] = startHost(enriched, (payload) => {
    lastPayloads[payload.host] = payload
    pushAll('sys-data', payload)
  }, { useMock, localTransport: LOCAL_TRANSPORT })
}

// Shared by kill-process/renice-process: look up the host, build the command
// (which re-validates pid/signal/niceValue and throws on bad input), then run
// it locally (argv, no shell) or over SSH (fixed cmd string).
async function runProcessAction(label, buildCommand, buildWindowsCommand) {
  const hostEntry = activeHosts.find(h => h.label === label)
  if (!hostEntry) return { ok: false, error: `Host "${label}" not found` }
  // Mock rows carry made-up PIDs; acting on one would hit whatever real process owns that number.
  if (useMock) return { ok: false, error: 'Process actions are off in mock mode' }

  // A Windows PID is not a WSL PID: when the local host is polled through performance counters,
  // its process actions must use the Windows builder and a non-WSL exec.
  const winLocal = hostEntry.local && WIN_LOCAL

  let built
  try {
    built = winLocal ? buildWindowsCommand() : buildCommand()
  } catch (err) {
    return { ok: false, error: err.message }
  }

  try {
    if (winLocal) {
      const [file, args] = built.argv
      await winProc.execArgv(file, args)
    } else if (hostEntry.local) {
      const [file, args] = built.argv
      await execLocalArgv(file, args)
    } else {
      await remote.execRemote(withCredentials(hostEntry), built.cmd)
    }
    return { ok: true }
  } catch (err) {
    const raw = err.message || String(err)
    return { ok: false, error: winLocal ? winProc.friendlyError(raw) : raw }
  }
}

ipcMain.handle('kill-process', (_e, label, pid, signal) =>
  runProcessAction(label, () => killCommand(pid, signal), () => winProc.killCommand(pid, signal)))

ipcMain.handle('renice-process', (_e, label, pid, niceValue) =>
  runProcessAction(label, () => reniceCommand(pid, niceValue), () => winProc.reniceCommand()))

function createWindow() {
  win = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 320,
    minHeight: 200,
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      // Feature flags reach the renderer as preload argv (see CLAUDE_ENABLED).
      additionalArguments: [
        ...(CLAUDE_ENABLED ? ['--feature-claude'] : []),
        ...(process.env.SSH_AUTH_SOCK ? ['--feature-ssh-agent'] : []),
      ],
    },
  })

  win.loadFile('renderer/index.html')
  if (isDev) win.webContents.openDevTools({ mode: 'detach' })

  win.webContents.once('did-finish-load', () => {
    const saved = loadSavedHosts(app.getPath('userData'))
    const initial = (saved && saved.length > 0) ? saved : DEFAULT_HOSTS

    // Always refresh local host label to current hostname
    const currentHostname = os.hostname()
    for (const entry of initial) {
      // Say so when the local card is really WSL's /proc rather than Windows itself.
      if (entry.local) entry.label = (VIA_WSL && !WIN_LOCAL) ? currentHostname + ' (WSL)' : currentHostname
    }

    const hosts = loadHosts(initial)

    rawHosts.push(...initial)
    activeHosts.push(...hosts)

    // Restore encrypted passwords from saved host entries
    if (canStorePasswords()) {
      for (const raw of rawHosts) {
        if (raw.encryptedPassword) {
          try {
            hostPasswords[raw.label] = safeStorage.decryptString(
              Buffer.from(raw.encryptedPassword, 'base64')
            )
          } catch (_) { /* decryption failed — user will be prompted */ }
        }
      }
    }

    for (const h of hosts) startCollector(h)
    broadcastHostList()

    if (CLAUDE_ENABLED) {
      claudeUsageHandle = startClaudeUsage((payload) => pushAll('claude-usage', payload))
      claudeSwapHandle = startClaudeSwap((payload) => pushAll('claude-swap', payload))
    }
  })
}

ipcMain.handle('get-hosts', () => activeHosts.map(h => h.label))

ipcMain.handle('get-web-status', async () => {
  await webReady
  return webStatus()
})

ipcMain.handle('web-firewall-check', () => {
  if (!WEB_ENABLED) return { state: 'unknown' }
  return winFirewall.check(process.execPath)
})

ipcMain.handle('web-firewall-allow', () => {
  const st = webServer.status()
  if (!st.running) return { ok: false, state: 'unknown', error: 'Web view is not running.' }
  return winFirewall.allow(process.execPath, st.port)
})

ipcMain.handle('add-host', async (_e, config) => {
  const { password, acceptFingerprint, _fingerprint, ...hostData } = config
  const idx = activeHosts.length

  let entry
  try {
    entry = validate(hostData, idx)
  } catch (err) {
    return { ok: false, error: err.message }
  }

  // For remote hosts, test the connection first
  if (!entry.local) {
    const hk = `${entry.host}:${entry.port || 22}`
    const known = loadKnownHosts(app.getPath('userData'))
    const knownHostKey = known[hk] || null

    const testConfig = {
      ...entry,
      password,
      knownHostKey: acceptFingerprint ? _fingerprint : knownHostKey,
    }

    try {
      const result = await testConnect(testConfig)
      if (result.fingerprint && !known[hk]) {
        saveKnownHost(app.getPath('userData'), hk, result.fingerprint)
      }
    } catch (err) {
      if (err && err.needsAccept) {
        return { ok: false, needsAccept: true, fingerprint: err.fingerprint }
      }
      return { ok: false, error: err.message || String(err) }
    }

    if (acceptFingerprint && _fingerprint) {
      saveKnownHost(app.getPath('userData'), hk, _fingerprint)
    }

    // Resolve actual hostname if label matches the IP (auto-discover)
    if (entry.label === entry.host) {
      try {
        const resolveConfig = { ...entry, password }
        const knownAll = loadKnownHosts(app.getPath('userData'))
        if (knownAll[hk]) resolveConfig.knownHostKey = knownAll[hk]
        const name = await remote.execRemote(resolveConfig, 'hostname')
        if (name && name.trim()) {
          entry.label = name.trim()
          hostData.label = entry.label
        }
      } catch (_) { /* keep IP as label */ }
    }
  }

  if (activeHosts.some(h => h.label === entry.label)) {
    return { ok: false, error: `Host "${entry.label}" already exists` }
  }

  if (password) {
    hostPasswords[entry.label] = password
    if (canStorePasswords()) {
      hostData.encryptedPassword = safeStorage.encryptString(password).toString('base64')
    }
  }

  rawHosts.push(hostData)
  activeHosts.push(entry)
  startCollector(entry)
  saveHostList(app.getPath('userData'), rawHosts)
  broadcastHostList()
  return { ok: true, label: entry.label }
})

ipcMain.handle('edit-host', async (_e, label, config) => {
  const idx = activeHosts.findIndex(h => h.label === label)
  if (idx === -1) return { ok: false, error: `Host "${label}" not found` }

  const entry = activeHosts[idx]
  const { password } = config

  // Update password in memory and persist encrypted copy
  if (password) {
    hostPasswords[entry.label] = password
    if (canStorePasswords()) {
      const rawIdx = rawHosts.findIndex(r => r.label === label)
      if (rawIdx !== -1) {
        rawHosts[rawIdx].encryptedPassword = safeStorage.encryptString(password).toString('base64')
        saveHostList(app.getPath('userData'), rawHosts)
      }
    }
  }

  // Restart collector with new credentials
  if (hostHandles[label]) {
    hostHandles[label].stop()
    delete hostHandles[label]
  }
  delete lastPayloads[label]
  startCollector(entry)
  return { ok: true }
})

ipcMain.handle('remove-host', (_e, label) => {
  const idx = activeHosts.findIndex(h => h.label === label)
  if (idx === -1) return { ok: false, error: `Host "${label}" not found` }

  if (hostHandles[label]) {
    hostHandles[label].stop()
    delete hostHandles[label]
  }
  delete hostPasswords[label]
  delete lastPayloads[label]

  activeHosts.splice(idx, 1)
  rawHosts.splice(idx, 1)
  saveHostList(app.getPath('userData'), rawHosts)
  broadcastHostList()
  return { ok: true }
})

app.whenReady().then(() => {
  createWindow()
  if (WEB_ENABLED) webReady = webServer.start({ port: webPort() }).catch(() => {})

  // Debug server — GET http://127.0.0.1:17590/screenshot saves a PNG and returns its path. Port 17581
  // is taken by guiTOP's remote agent on monitored hosts, so this one stays clear of it.
  const DEBUG_PORT = 17590
  const SCREENSHOT_PATH = path.join(app.getPath('temp'), 'guihtop-screenshot.png')
  const debugServer = http.createServer(async (req, res) => {
    // Binding to loopback is not enough: a web page can point its own name at 127.0.0.1
    // (DNS rebinding), so only a loopback Host header is served.
    const debugHost = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase()
    if (debugHost !== '127.0.0.1' && debugHost !== 'localhost') {
      res.writeHead(403); res.end('forbidden')
      return
    }
    if (req.url === '/debug/remote') {
      // Login and channel counters per remote host: how the SSH login budget is checked live.
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        ok: true,
        hosts: activeHosts.map(h => ({ label: h.label, local: !!h.local })),
        stats: remote.stats(),
      }))
    } else if ((req.url === '/tab/single' || req.url === '/tab/multi') && win && !win.isDestroyed()) {
      const tab = req.url === '/tab/multi' ? 'multi' : 'single'
      try {
        await win.webContents.executeJavaScript(
          `document.querySelector('.tab-btn[data-tab="${tab}"]').click()`)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, tab }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    } else if (req.url.startsWith('/host/') && win && !win.isDestroyed()) {
      const idx = parseInt(req.url.split('/')[2], 10)
      if (!Number.isInteger(idx) || idx < 0 || idx > 99) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: 'bad index' }))
      } else {
        try {
          await win.webContents.executeJavaScript(
            `(() => { const s = document.getElementById('host-select'); s.selectedIndex = ${idx}; s.dispatchEvent(new Event('change')); return s.value })()`)
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, index: idx }))
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: String(err) }))
        }
      }
    } else if (req.url === '/claude/toggle' && !CLAUDE_ENABLED) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'claude strip disabled — relaunch with --claude' }))
    } else if (req.url === '/claude/toggle' && win && !win.isDestroyed()) {
      try {
        await win.webContents.executeJavaScript(
          `document.getElementById('claude-toggle').click()`)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    } else if (req.url === '/procs/toggle' && win && !win.isDestroyed()) {
      try {
        await win.webContents.executeJavaScript(
          `document.getElementById('single-proc-toggle').click()`)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    } else if ((req.url === '/skin/gauges' || req.url === '/skin/bars' || req.url === '/skin/corvette' || req.url === '/skin/htop' || req.url === '/skin/vram' || req.url === '/skin/phone' || req.url === '/skin/win98') && win && !win.isDestroyed()) {
      const skin = req.url.split('/')[2]
      try {
        await win.webContents.executeJavaScript(
          `(() => { const s = document.getElementById('skin-select'); s.value = '${skin}'; s.dispatchEvent(new Event('change')); })()`)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, skin }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    } else if (req.url === '/debug/gauges' && win && !win.isDestroyed()) {
      try {
        const info = await win.webContents.executeJavaScript(
          `(() => Array.from(document.querySelectorAll('.gauge-util')).map(c => ({
            visible: !!c.offsetParent, cw: c.clientWidth, ch: c.clientHeight,
            bw: c.width, bh: c.height, dpr: window.devicePixelRatio
          }))())`)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, info }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    } else if (req.url.startsWith('/resize') && win && !win.isDestroyed()) {
      const params = new URL(req.url, 'http://localhost').searchParams
      const clamp = (v, fallback) => {
        const n = parseInt(v, 10)
        return Math.min(Math.max(Number.isFinite(n) ? n : fallback, 300), 4000) // 0 clamps up, it is not "missing"
      }
      const w = clamp(params.get('w'), 500)
      const h = clamp(params.get('h'), 400)
      win.setSize(w, h)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, width: w, height: h }))
    } else if (req.url === '/screenshot' && win && !win.isDestroyed()) {
      try {
        const img = await win.webContents.capturePage()
        fs.writeFileSync(SCREENSHOT_PATH, img.toPNG())
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, path: SCREENSHOT_PATH }))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    } else {
      res.writeHead(404); res.end('not found')
    }
  })
  if (debugServerEnabled) {
    // A port already in use must not take the app down: without this listener the 'error' event
    // is an uncaught main-process exception.
    debugServer.on('error', (err) => {
      console.error(`debug server not started on 127.0.0.1:${DEBUG_PORT}: ${err.message}`)
    })
    debugServer.listen(DEBUG_PORT, '127.0.0.1')
  }
})

app.on('window-all-closed', () => app.quit())

app.on('before-quit', () => {
  for (const h of Object.values(hostHandles)) h.stop()
  remote.closeAll()
  if (claudeUsageHandle) claudeUsageHandle.stop()
  if (claudeSwapHandle) claudeSwapHandle.stop()
  webServer.stop().catch(() => {})
})
