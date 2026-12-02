// Web view: the same renderer served to an ordinary browser on the LAN. In
// Electron, preload.js has already defined window.guiHTOP and this file does
// nothing. In a browser there is no preload, so this file provides the same
// surface over one Server-Sent Events stream and refuses every write.
(function () {
  if (window.guiHTOP) return

  document.body.classList.add('web-view')

  const CHANNELS = ['sys-data', 'host-list']
  const MUTATORS = [
    'addHost', 'removeHost', 'editHost',
    'killProcess', 'reniceProcess',
    'allowWebFirewall',
  ]
  // The page's scripts load as separate tags, so an event can arrive before
  // renderer.js has registered its callback. Hold those events for the first
  // subscriber. Capped so a page that never subscribes cannot grow without bound.
  const PENDING_CAP = 100

  const callbacks = {}
  const pending = {}
  CHANNELS.forEach(function (c) { callbacks[c] = []; pending[c] = [] })

  function deliver(channel, data) {
    if (callbacks[channel].length === 0) {
      pending[channel].push(data)
      if (pending[channel].length > PENDING_CAP) pending[channel].shift()
      return
    }
    callbacks[channel].forEach(function (cb) { cb(data) })
  }

  function subscribe(channel, cb) {
    callbacks[channel].push(cb)
    if (pending[channel].length) {
      const queued = pending[channel]
      pending[channel] = []
      queued.forEach(function (d) { cb(d) })
    }
  }

  // EventSource reconnects by itself after a dropped connection. A refused one
  // (503 when 16 streams are already open) is closed for good by the browser,
  // so that case is retried here.
  const RECONNECT_MS = 5000
  const CLOSED = 2

  // One stream for the whole page: the banner reports whether it is up.
  function connect() {
    const source = new EventSource('/events')
    CHANNELS.forEach(function (channel) {
      source.addEventListener(channel, function (ev) {
        let data
        try { data = JSON.parse(ev.data) } catch (e) { return } // ignore a bad frame
        deliver(channel, data)
      })
    })
    source.addEventListener('open', function () { document.body.classList.remove('web-offline') })
    source.addEventListener('error', function () {
      document.body.classList.add('web-offline')
      if (source.readyState !== CLOSED) return
      source.close()
      setTimeout(connect, RECONNECT_MS)
    })
  }
  connect()

  function fetchJson(path, fallback) {
    return fetch(path)
      .then(function (r) { return r.ok ? r.json() : fallback })
      .catch(function () { return fallback })
  }

  function refused() {
    return Promise.resolve({ ok: false, success: false, error: 'Read-only in web view' })
  }

  const api = {
    // Electron's Claude strip is never sent to a browser.
    features: Object.freeze({ claude: false, sshAgent: false }),
    onData: function (cb) { subscribe('sys-data', cb) },
    onClaudeUsage: function () {},
    onClaudeSwap: function () {},
    onHostList: function (cb) { subscribe('host-list', cb) },
    getHosts: function () { return fetchJson('/api/hosts', []) },
    getWebStatus: function () {
      return Promise.resolve({ enabled: false, running: false, port: null, wantedPort: null, urls: [], error: null })
    },
    // The firewall is a Windows-PC fact, not something a browser can see.
    getWebFirewall: function () { return Promise.resolve({ state: 'unknown' }) },
    isWeb: true,
  }
  MUTATORS.forEach(function (name) { api[name] = refused })

  window.guiHTOP = api
})()
