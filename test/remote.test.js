// Remote transport dispatcher: stream for table entries marked stream:true, pooled
// exec for everything else, and close/stats fan out to both layers. The two layers
// are stubbed through require.cache so no real ssh connection is ever made.

const path = require('path')
const { SYS_CMD, PROC_CMD, CPU_INFO_CMD, HOST_INFO_CMD } = require('../src/collectors/linux-cmds')
const { HOLDER_CMD } = require('../src/collectors/gpu-holders')
const remoteCommands = require('../src/collectors/remote-commands')

let pass = 0, fail = 0
function ok(label, cond) {
  if (cond) pass++
  else { fail++; console.log(`  FAIL ${label}`) }
}
function eq(label, actual, expected) {
  ok(`${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`, actual === expected)
}
function deepEq(label, actual, expected) {
  const match = JSON.stringify(actual) === JSON.stringify(expected)
  if (!match) console.log(`  FAIL ${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`)
  ok(label, match)
}

// ---- stubs for the two transport layers ----

const log = []
const fakeSsh = {
  execRemote(h, cmd) { log.push(['ssh.execRemote', cmd]); return Promise.resolve('ssh-out') },
  closeHost(h) { log.push(['ssh.closeHost', h.label]); return 'ssh-closed' },
  closeAll() { log.push(['ssh.closeAll']); return 'ssh-all' },
  stats() { return { pooled: 1 } },
}
const fakeStream = {
  exec(h, entry) { log.push(['stream.exec', entry.name]); return Promise.resolve('stream-out') },
  closeHost(h) { log.push(['stream.closeHost', h.label]) },
  closeAll() { log.push(['stream.closeAll']) },
  stats() { return { streams: 1 } },
}
for (const [mod, exports] of [['ssh', fakeSsh], ['ssh-stream', fakeStream]]) {
  const file = require.resolve(path.join(__dirname, '..', 'src', 'collectors', mod))
  require.cache[file] = { id: file, filename: file, loaded: true, exports }
}
const remote = require('../src/collectors/remote')

const HOST = { label: 'h1', host: '10.0.0.1', username: 'u' }

// ---- tests ------------------------------------------------------------------

async function main() {
  // 1. Table structure.
  ok('TABLE has entries', remoteCommands.TABLE.length > 0)
  ok('TABLE is frozen', Object.isFrozen(remoteCommands.TABLE))
  const names = remoteCommands.TABLE.map(e => e.name)
  eq('table names unique', new Set(names).size, names.length)
  ok('every cmd is a non-empty string',
    remoteCommands.TABLE.every(e => typeof e.cmd === 'string' && e.cmd.length > 0))

  const sys = remoteCommands.byCmd(SYS_CMD)
  ok('byCmd(SYS_CMD) is sys', sys && sys.name === 'sys')
  eq('sys is stream', sys && sys.stream, true)
  const proc = remoteCommands.byCmd(PROC_CMD)
  ok('byCmd(PROC_CMD) is proc', proc && proc.name === 'proc')
  eq('proc is stream', proc && proc.stream, true)
  for (const name of ['cpu-info', 'host-info', 'holder', 'hostname']) {
    const e = remoteCommands.byName(name)
    eq(`${name} is one-shot`, e ? e.stream : null, false)
  }
  eq('byCmd unknown command is null', remoteCommands.byCmd('kill -TERM 123'), null)

  // 2. Routing: stream entries go to the stream layer, the rest to pooled exec.
  log.length = 0
  eq('stream routing result', await remote.execRemote(HOST, SYS_CMD), 'stream-out')
  deepEq('sys goes to stream only', log, [['stream.exec', 'sys']])

  log.length = 0
  eq('stream routing result: proc', await remote.execRemote(HOST, PROC_CMD), 'stream-out')
  deepEq('proc goes to stream only', log, [['stream.exec', 'proc']])

  log.length = 0
  eq('one-shot routing result', await remote.execRemote(HOST, CPU_INFO_CMD, { x: 1 }), 'ssh-out')
  deepEq('cpu-info goes to pooled exec only', log, [['ssh.execRemote', CPU_INFO_CMD]])

  log.length = 0
  await remote.execRemote(HOST, HOST_INFO_CMD)
  deepEq('host-info goes to pooled exec only', log, [['ssh.execRemote', HOST_INFO_CMD]])

  log.length = 0
  await remote.execRemote(HOST, HOLDER_CMD)
  deepEq('holder goes to pooled exec only', log, [['ssh.execRemote', HOLDER_CMD]])

  // 3. Unknown command falls back to pooled exec, never the stream.
  log.length = 0
  eq('unknown command result', await remote.execRemote(HOST, 'kill -TERM 123'), 'ssh-out')
  deepEq('unknown command goes to pooled exec only', log, [['ssh.execRemote', 'kill -TERM 123']])

  // 4. closeHost and closeAll call both layers, stream first.
  log.length = 0
  eq('closeHost returns the pooled layer result', remote.closeHost(HOST), 'ssh-closed')
  deepEq('closeHost calls both layers', log, [['stream.closeHost', 'h1'], ['ssh.closeHost', 'h1']])

  log.length = 0
  eq('closeAll returns the pooled layer result', remote.closeAll(), 'ssh-all')
  deepEq('closeAll calls both layers', log, [['stream.closeAll'], ['ssh.closeAll']])

  // 5. stats shape.
  deepEq('stats has ssh and stream keys', remote.stats(), { ssh: { pooled: 1 }, stream: { streams: 1 } })

  console.log(`${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}

// A test awaiting a promise nothing will settle drains the loop and exits 0, which run.js would count as a pass.
process.on('beforeExit', () => { console.log('  FAIL harness hung: event loop drained before the test finished'); process.exit(1) })
main().catch((err) => { console.log('  FAIL harness crashed:', err && err.stack || err); process.exit(1) })
