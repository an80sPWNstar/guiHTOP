// Remote transport dispatcher: table entries marked stream:true go over the long-lived
// stream channel, everything else over the pooled exec path. Steady state is then one
// login and one channel per host for the per-tick samples, while one-shots stay cheap.
// Lazy requires inside functions avoid load-time cycles.

function execRemote(hostEntry, cmd, opts) {
  const entry = require('./remote-commands').byCmd(cmd)
  if (entry && entry.stream) return require('./ssh-stream').exec(hostEntry, entry)
  return require('./ssh').execRemote(hostEntry, cmd, opts)
}

function closeHost(h) {
  require('./ssh-stream').closeHost(h)
  return require('./ssh').closeHost(h)
}

function closeAll() {
  require('./ssh-stream').closeAll()
  return require('./ssh').closeAll()
}

function stats() {
  return { ssh: require('./ssh').stats(), stream: require('./ssh-stream').stats() }
}

module.exports = { execRemote, closeHost, closeAll, stats }
