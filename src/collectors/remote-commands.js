// Fixed remote command table. The stream transport identifies commands by NAME.
// Every command is a fixed string defined elsewhere; nothing here is interpolated.

const { SYS_CMD, CPU_INFO_CMD, HOST_INFO_CMD, PROC_CMD } = require('./linux-cmds')
const { HOLDER_CMD } = require('./gpu-holders')

const HOSTNAME_CMD = 'hostname'

// stream: true  -> sampled every loop iteration by the long-lived stream channel
// stream: false -> one-shot, sent over a plain channel on the pooled connection
const TABLE = Object.freeze([
  { name: 'sys',       cmd: SYS_CMD,       stream: true },
  { name: 'proc',      cmd: PROC_CMD,      stream: true },
  { name: 'cpu-info',  cmd: CPU_INFO_CMD,  stream: false },
  { name: 'host-info', cmd: HOST_INFO_CMD, stream: false },
  { name: 'holder',    cmd: HOLDER_CMD,    stream: false },
  { name: 'hostname',  cmd: HOSTNAME_CMD,  stream: false },
])

function byName(name) {
  return TABLE.find(e => e.name === name) || null
}

function byCmd(cmd) {
  return TABLE.find(e => e.cmd === cmd) || null
}

module.exports = { TABLE, byName, byCmd, HOSTNAME_CMD }
