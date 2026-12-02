// Linux system monitoring command definitions.
// SECURITY: all strings are fixed and hard-coded. The only interpolated values
// are integers validated by isPid()/isNiceValue() and signal names checked
// against a fixed whitelist.

const { execFile } = require('child_process')

// ── Remote command strings (for SSH transport) ────────────────

// One-shot: all per-tick metrics with section markers for reliable parsing.
// Every optional command is guarded so the whole pipeline still exits 0.
const SYS_CMD = [
  'echo "===STAT==="; cat /proc/stat 2>/dev/null',
  'echo "===MEMINFO==="; cat /proc/meminfo 2>/dev/null',
  'echo "===LOADAVG==="; cat /proc/loadavg 2>/dev/null',
  'echo "===UPTIME==="; cat /proc/uptime 2>/dev/null',
  'echo "===DISKSTATS==="; cat /proc/diskstats 2>/dev/null',
  'echo "===NETDEV==="; cat /proc/net/dev 2>/dev/null',
  'echo "===DF==="; df -B1 -P 2>/dev/null | grep "^/dev/" || true',
  'echo "===GPU==="; nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits 2>/dev/null || true',
  'echo "===PROCCOUNT==="; ps -eo stat= 2>/dev/null | wc -l; ps -eo stat= 2>/dev/null | grep -c "^R" || true',
].join('; ')

// CPU info + freq + thermal (run once per host, cached after first poll)
const CPU_INFO_CMD = [
  "grep -E '^(model name|cpu cores|siblings|processor)' /proc/cpuinfo 2>/dev/null",
  "cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo 0",
  "cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo 0"
].join('; ')

// OS / kernel / arch / ip — static per host, fetched once at connect
const HOST_INFO_CMD = [
  'echo "===OSRELEASE==="; cat /etc/os-release 2>/dev/null || true',
  'echo "===KERNEL==="; uname -r 2>/dev/null || true',
  'echo "===ARCH==="; uname -m 2>/dev/null || true',
  'echo "===IP==="; hostname -I 2>/dev/null || true',
].join('; ')

// Processes: full arg lines with ppid so the renderer can build a tree.
// args= must stay last — it is the only field that can contain spaces.
const PROC_CMD = 'ps -eo pid=,ppid=,user:32=,pcpu=,pmem=,rss=,stat=,pri=,ni=,vsz=,etime=,nlwp=,args= --sort=-pcpu 2>/dev/null | head -300'

// ── Process actions ───────────────────────────────────────────

const SIGNALS = ['TERM', 'KILL', 'INT', 'HUP', 'QUIT', 'STOP', 'CONT']

function isPid(pid) {
  return Number.isInteger(pid) && pid > 0 && pid <= 4194304
}

function isNiceValue(n) {
  return Number.isInteger(n) && n >= -20 && n <= 19
}

// Both builders throw on invalid input rather than emitting a partial command.
function killCommand(pid, signal) {
  if (!isPid(pid)) throw new Error(`Invalid PID: ${pid}`)
  const sig = String(signal || 'TERM').toUpperCase()
  if (!SIGNALS.includes(sig)) throw new Error(`Invalid signal: ${signal}`)
  return { cmd: `kill -${sig} ${pid}`, argv: ['kill', [`-${sig}`, String(pid)]] }
}

function reniceCommand(pid, niceValue) {
  if (!isPid(pid)) throw new Error(`Invalid PID: ${pid}`)
  if (!isNiceValue(niceValue)) throw new Error(`Invalid nice value: ${niceValue}`)
  return {
    cmd: `renice -n ${niceValue} -p ${pid}`,
    argv: ['renice', ['-n', String(niceValue), '-p', String(pid)]],
  }
}

// ── Local exec helpers ────────────────────────────────────────

// Windows has no /proc, so "local" polling is routed through WSL, which does. What that reports
// is the WSL VM, not Windows: its own CPU accounting (a busy Windows process shows 0%), its
// memory slice, the ext4 VHD instead of C:, and the NAT adapter instead of the real NIC. Only
// nvidia-smi crosses the boundary and reports the true host GPUs.
const VIA_WSL = process.platform === 'win32'

function execLocal(cmd) {
  const file = VIA_WSL ? 'wsl.exe' : 'sh'
  const args = VIA_WSL ? ['-e', 'sh', '-c', cmd] : ['-c', cmd]
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 8000, maxBuffer: 4 << 20 }, (err, stdout) => {
      if (err) return reject(err)
      resolve(stdout)
    })
  })
}

// No shell: argv form, so nothing in the arguments can be reinterpreted. Under WSL the argv is
// handed to wsl.exe unchanged — still no shell, so the same guarantee holds.
function execLocalArgv(file, args) {
  const spawnFile = VIA_WSL ? 'wsl.exe' : file
  const spawnArgs = VIA_WSL ? ['-e', file, ...args] : args
  return new Promise((resolve, reject) => {
    execFile(spawnFile, spawnArgs, { timeout: 8000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || '').trim()))
      resolve(stdout)
    })
  })
}

async function fetchLocal() {
  const [sysOut, cpuOut, procOut] = await Promise.all([
    execLocal(SYS_CMD),
    execLocal(CPU_INFO_CMD),
    execLocal(PROC_CMD),
  ])
  return { sysOut, cpuOut, procOut }
}

module.exports = {
  SYS_CMD, CPU_INFO_CMD, HOST_INFO_CMD, PROC_CMD,
  SIGNALS, isPid, isNiceValue, killCommand, reniceCommand,
  execLocal, execLocalArgv, fetchLocal, VIA_WSL,
}
