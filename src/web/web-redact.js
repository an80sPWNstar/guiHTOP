// What a browser may see of a payload. The web view has no password, and a
// command line can carry a token or a password, so browsers get program names only.

const AUTH_PHRASES = ['no ssh agent or password', 'authentication fail', 'auth fail', 'all configured authentication']
// Neither message may contain "authentication fail" or "auth fail": the page matches on those.
const AUTH_ERROR_WEB = 'Sign-in to this host was refused. Details are shown in the guiHTOP app.'
const HOST_ERROR_WEB = 'This host is not reporting. Details are shown in the guiHTOP app.'

function programName(p) {
  // name is set by the collector; command is the fallback for older payloads
  if (typeof p.name === 'string' && p.name !== '') return p.name
  const first = String(p.command || '').trim().split(/\s+/)[0]
  return first || ''
}

function stripArgs(p) {
  if (p === null || typeof p !== 'object') return p
  const name = programName(p)
  return { ...p, name, args: '', command: name }
}

// Raw error text can name a host address, a user or a key path, so browsers get a fixed sentence.
function webError(error) {
  const text = typeof error === 'string' ? error.toLowerCase() : ''
  const isAuth = AUTH_PHRASES.some((phrase) => text.includes(phrase))
  return isAuth ? AUTH_ERROR_WEB : HOST_ERROR_WEB
}

function forWebSysData(payload) {
  const needsError = Boolean(payload.error)
  const needsStrip = Array.isArray(payload.processes)
  if (!needsError && !needsStrip) return payload
  const out = { ...payload }
  if (needsError) out.error = webError(payload.error)
  if (needsStrip) out.processes = payload.processes.map(stripArgs)
  return out
}

// Returns the payload to publish to browsers. Never mutates its input: the same
// object goes to the app's own window and is kept for the next snapshot.
function forWeb(channel, payload) {
  if (channel !== 'sys-data') return payload
  if (payload === null || typeof payload !== 'object') return payload
  return forWebSysData(payload)
}

module.exports = { forWeb }
