// Windows metric transport: one long-lived PowerShell that answers sample requests.
//
// Why a persistent process: PowerShell startup is ~700ms and CIM's first query on a cold WMI
// service takes seconds, so spawning per tick cannot hold a 1s cadence. Instead the script below
// is written once to a temp file, run with -File (so stdin stays free), and then answers one line
// of JSON per request line it reads. Warm cost measured on a 48-thread box: ~370ms per sample.
//
// The script emits RAW counters only. All rate math lives in windows-parse.js.

const { spawn, execFile } = require('child_process')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

const { parseGpu } = require('./linux-parse')
const { isPid } = require('./linux-cmds')

// One line of JSON per request, marked so a stray warning on stdout cannot be mistaken for data.
const MARKER = '===SAMPLE==='

const PS_SCRIPT = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Get-Sample([bool]$full) {
  $sample = [ordered]@{}

  $sample.cpu = @(Get-CimInstance Win32_PerfRawData_PerfOS_Processor \`
    -Property Name,PercentProcessorTime,Timestamp_Sys100NS |
    Select-Object Name,PercentProcessorTime,Timestamp_Sys100NS)

  $sample.os = Get-CimInstance Win32_OperatingSystem \`
    -Property TotalVisibleMemorySize,FreePhysicalMemory,SizeStoredInPagingFiles,FreeSpaceInPagingFiles |
    Select-Object TotalVisibleMemorySize,FreePhysicalMemory,SizeStoredInPagingFiles,FreeSpaceInPagingFiles

  $sample.network = @(Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface \`
    -Property Name,BytesReceivedPersec,BytesSentPersec,PacketsReceivedPersec,PacketsSentPersec |
    Select-Object Name,BytesReceivedPersec,BytesSentPersec,PacketsReceivedPersec,PacketsSentPersec)

  $sample.disks = @(Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk \`
    -Property Name,DiskReadBytesPersec,DiskWriteBytesPersec,DiskReadsPersec,DiskWritesPersec |
    Select-Object Name,DiskReadBytesPersec,DiskWriteBytesPersec,DiskReadsPersec,DiskWritesPersec)

  $sample.processes = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process \`
    -Property IDProcess,CreatingProcessID,PercentProcessorTime,WorkingSetPrivate,ThreadCount,ElapsedTime,Frequency_Object,Timestamp_Object,Timestamp_Sys100NS,Name |
    Select-Object IDProcess,CreatingProcessID,PercentProcessorTime,WorkingSetPrivate,ThreadCount,ElapsedTime,Frequency_Object,Timestamp_Object,Timestamp_Sys100NS,Name)

  if ($full) {
    $osFull = Get-CimInstance Win32_OperatingSystem \`
      -Property Caption,Version,BuildNumber,OSArchitecture,LastBootUpTime,CSName
    $sample.statics = [ordered]@{
      hostname = $osFull.CSName
      bootTimeMs = [int64]([DateTimeOffset]$osFull.LastBootUpTime).ToUnixTimeMilliseconds()
      os = ($osFull | Select-Object Caption,Version,BuildNumber,OSArchitecture)
      cpu = (Get-CimInstance Win32_Processor -Property Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed |
        Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed)
      volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -Property DeviceID,Size,FreeSpace |
        Select-Object DeviceID,Size,FreeSpace)
      ipAddresses = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=true' -Property IPAddress |
        ForEach-Object { $_.IPAddress } | Where-Object { $_ })
    }
  }

  return $sample
}

function Get-GpuMem {
  $byPid = @{}
  $inst = Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUProcessMemory \`
    -Property Name,DedicatedUsage
  foreach ($i in $inst) {
    if ($i.Name -match '^pid_(\\d+)_') {
      $p = [int]$matches[1]
      if ($byPid.ContainsKey($p)) { $byPid[$p] = [int64]$byPid[$p] + [int64]$i.DedicatedUsage }
      else { $byPid[$p] = [int64]$i.DedicatedUsage }
    }
  }
  $mem = @($byPid.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object {
    @{ pid = [int]$_.Key; bytes = [int64]$_.Value }
  })
  $cmd = @{}
  $topPids = @($mem | Select-Object -First 12 | ForEach-Object { $_.pid })
  if ($topPids.Count -gt 0) {
    $filter = ($topPids | ForEach-Object { "ProcessId=$_" }) -join ' OR '
    foreach ($proc in @(Get-CimInstance Win32_Process -Filter $filter -Property ProcessId,CommandLine)) {
      if ($proc.CommandLine) { $cmd[[string]$proc.ProcessId] = $proc.CommandLine }
    }
  }
  return [ordered]@{ mem = $mem; cmd = $cmd }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line -eq 'QUIT') { break }
  if ($line -eq '') { continue }
  try {
    if ($line -eq 'GPUMEM') { $s = Get-GpuMem } else { $s = Get-Sample ($line -eq 'FULL') }
    Write-Output ('${MARKER}' + (ConvertTo-Json $s -Compress -Depth 5))
  } catch {
    Write-Output ('${MARKER}' + (ConvertTo-Json @{ error = $_.Exception.Message } -Compress))
  }
}
`

const SCRIPT_PATH = path.join(os.tmpdir(), 'guihtop-winsample.ps1')
const REQUEST_TIMEOUT_MS = 15000

// The script is our own constant, never user input — writing it out is what lets stdin carry
// requests instead of the script body (powershell -Command - consumes stdin as source).
function ensureScript() {
  fs.writeFileSync(SCRIPT_PATH, PS_SCRIPT, 'utf8')
  return SCRIPT_PATH
}

function startShell() {
  const child = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-NoLogo', '-ExecutionPolicy', 'Bypass',
    '-File', ensureScript(),
  ], { windowsHide: true })

  let buffer = ''
  let pending = null // { resolve, reject, timer }
  let dead = null    // Error once the shell is gone

  const fail = (err) => {
    dead = err
    if (pending) {
      clearTimeout(pending.timer)
      pending.reject(err)
      pending = null
    }
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let nl
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith(MARKER) || !pending) continue

      const body = line.slice(MARKER.length)
      const req = pending
      pending = null
      clearTimeout(req.timer)
      try {
        const parsed = JSON.parse(body)
        if (parsed && parsed.error) req.reject(new Error(String(parsed.error)))
        else req.resolve(parsed)
      } catch (err) {
        req.reject(new Error(`bad sample JSON: ${err.message}`))
      }
    }
  })

  child.stderr.setEncoding('utf8')
  let stderrTail = ''
  child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-400) })

  child.on('error', (err) => fail(err))
  child.on('exit', (code) => {
    fail(new Error(`powershell exited (${code})${stderrTail ? `: ${stderrTail.trim()}` : ''}`))
  })

  function request(kind) {
    if (dead) return Promise.reject(dead)
    if (pending) return Promise.reject(new Error('sample already in flight'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending = null
        reject(new Error('powershell sample timed out'))
      }, REQUEST_TIMEOUT_MS)
      pending = { resolve, reject, timer }
      child.stdin.write(`${kind}\n`, (err) => { if (err) fail(err) })
    })
  }

  function stop() {
    dead = dead || new Error('shell stopped')
    if (pending) { clearTimeout(pending.timer); pending = null }
    try { child.stdin.write('QUIT\n') } catch (_) { /* already gone */ }
    try { child.kill() } catch (_) { /* already gone */ }
  }

  return { request, stop, get alive() { return !dead } }
}

// nvidia-smi ships with the Windows driver and reports the real GPUs — the one metric WSL could
// also see. Absent tool or no NVIDIA card → [], same as on Linux.
function fetchGpus() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', [
      '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
      '--format=csv,noheader,nounits',
    ], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve([])
      resolve(parseGpu(stdout))
    })
  })
}

// ── Process actions ───────────────────────────────────────────

// A Windows PID is not a WSL PID, so the local kill path must not go through wsl.exe. Same rule
// as the Linux builders: argv form only, pid validated as an integer, nothing interpolated.
function killCommand(pid, signal = 'TERM') {
  if (!isPid(pid)) throw new Error(`invalid pid: ${pid}`)
  const force = String(signal).toUpperCase().replace(/^SIG/, '') === 'KILL'
  const args = ['/PID', String(pid)]
  if (force) args.push('/F')
  return { cmd: null, argv: ['taskkill', args] }
}

// Windows priority classes are not nice values, and there is no built-in CLI that maps them, so
// this is reported as unsupported rather than silently doing something else.
function reniceCommand() {
  throw new Error('renice is not available on Windows hosts')
}

// taskkill's wording is about its own flags, which the user never types. Translate the three
// common failures into the choice the toolbar actually offers.
function friendlyError(message) {
  const msg = String(message || '').trim()
  if (/forcefully/i.test(msg)) return 'Windows cannot close this process gracefully — use SIGKILL'
  if (/not found/i.test(msg)) return 'No such process'
  if (/access is denied/i.test(msg)) return 'Access denied — needs an elevated guiHTOP'
  return msg
}

// Plain execFile: deliberately NOT execLocalArgv, which routes through WSL on win32.
function execArgv(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 8000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || '').trim()))
      resolve(stdout)
    })
  })
}

// Local model-server probes only: 127.0.0.1, short timeout, body returned as text for the caller
// to JSON.parse. Anything non-2xx or a timeout is a rejection, so the probe step can swallow it.
function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return reject(new Error(`invalid port: ${port}`))
    }
    const req = http.get({ host: '127.0.0.1', port, path, timeout: 1000 }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume()
        return reject(new Error(`HTTP ${res.statusCode}`))
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolve(body))
    })
    req.on('timeout', () => req.destroy(new Error('http timeout')))
    req.on('error', reject)
  })
}

module.exports = {
  startShell, fetchGpus, killCommand, reniceCommand, execArgv, friendlyError, httpGet,
  PS_SCRIPT, SCRIPT_PATH, MARKER,
}
