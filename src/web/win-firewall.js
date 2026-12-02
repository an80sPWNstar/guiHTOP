// Windows Firewall state for the web view.
//
// Once the firewall prompt is dismissed for an exe, Windows keeps an inbound
// BLOCK rule for it and never prompts again, so other devices on the LAN fail
// to connect with no message anywhere. This module detects that state and, when
// the owner approves a UAC prompt, disables the block rules and adds one narrow
// allow rule of our own.
//
// Only child_process is used, so this file loads without Electron.
// PowerShell is passed with -EncodedCommand (UTF-16LE base64), the same way
// win-ps-host.js does it, so no shell quoting is involved.

const childProcess = require('child_process')
const path = require('path')

const RULE_NAME = 'guiHTOP-web-view'
// The rules Windows writes when its own prompt is dismissed are named
// "TCP Query User{GUID}<path>" and "UDP Query User{GUID}<path>". Only those are
// switched off; a block rule an administrator wrote is not ours to override.
const QUERY_USER_RULE = '* Query User{*'
const CHECK_TIMEOUT_MS = 15000
// The owner may sit at the UAC prompt for a while before answering it.
const ALLOW_TIMEOUT_MS = 120000
const PORT_MIN = 1
const PORT_MAX = 65535
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-EncodedCommand']
// Characters that would end a single-line PowerShell literal early.
const FORBIDDEN_CHARS = /[\0\r\n]/

// PowerShell also accepts U+2018, U+2019, U+201A and U+201B as single quotes,
// so any of the five ends a literal and all five are doubled. Measured: a path
// holding a curly quote closed an ASCII-quoted literal and ran what followed.
const PS_QUOTES = /['\u2018\u2019\u201A\u201B]/g

// A PowerShell single-quoted literal does not expand $ or backticks, so only
// the quote characters need doubling.
function psQuote(s) {
  if (typeof s !== 'string') throw new TypeError('psQuote expects a string')
  if (FORBIDDEN_CHARS.test(s)) throw new TypeError('psQuote rejects NUL, CR and LF')
  return "'" + s.replace(PS_QUOTES, '$&$&') + "'"
}

// Never the bare name: that is looked up on PATH, and one of these runs elevated.
function powershellPath() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function encode(script) {
  return Buffer.from(script, 'utf16le').toString('base64')
}

function validPort(port) {
  if (!Number.isInteger(port) || port < PORT_MIN || port > PORT_MAX) {
    throw new RangeError('port must be an integer ' + PORT_MIN + '-' + PORT_MAX)
  }
  return port
}

// Read-only: reports BLOCK if any enabled inbound rule for this exe blocks it,
// otherwise ALLOW or NONE. Runs without elevation.
function buildCheckScript(exePath) {
  return [
    `$p = ${psQuote(exePath)}`,
    "$rules = @(Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' })",
    "if ($rules | Where-Object { $_.Action -eq 'Block' }) { 'BLOCK' } elseif ($rules | Where-Object { $_.Action -eq 'Allow' }) { 'ALLOW' } else { 'NONE' }",
  ].join('\n')
}

// Runs ELEVATED. The block rules Windows made from its prompt are disabled
// rather than deleted so the change can be undone by hand. They must go because
// an explicit block overrides any allow. Any other block rule is left alone.
// Public networks are left out of the profile list on purpose.
function buildAllowScript(exePath, port) {
  const portNumber = validPort(port)
  return [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    `  $p = ${psQuote(exePath)}`,
    `  Get-NetFirewallApplicationFilter -Program $p -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' -and $_.Enabled -eq 'True' -and $_.Name -like '${QUERY_USER_RULE}' } | Disable-NetFirewallRule`,
    `  Remove-NetFirewallRule -Name '${RULE_NAME}' -ErrorAction SilentlyContinue`,
    `  New-NetFirewallRule -Name '${RULE_NAME}' -DisplayName 'guiHTOP web view' -Direction Inbound -Program $p -Action Allow -Profile Private,Domain -Protocol TCP -LocalPort ${portNumber} | Out-Null`,
    '  exit 0',
    '} catch { exit 1 }',
  ].join('\n')
}

// Non-elevated wrapper: raises UAC for the inner script and reports one word.
// $PSHOME is the folder of the PowerShell already running this, which runPs
// started by full path, so the elevated copy is the same binary and not a PATH lookup.
// DECLINED covers both a refused prompt and a prompt that could not be raised.
function buildElevateScript(innerScript) {
  return [
    'try {',
    `  $pr = Start-Process (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encode(innerScript)}'`,
    "  if ($pr.ExitCode -eq 0) { 'OK' } else { 'FAIL' }",
    "} catch { 'DECLINED' }",
  ].join('\n')
}

// The last non-empty line is the answer; anything printed before it is noise.
function lastLine(text) {
  const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  return lines.length ? lines[lines.length - 1] : ''
}

function parseCheck(stdout) {
  const word = lastLine(stdout)
  if (word === 'BLOCK') return 'blocked'
  if (word === 'ALLOW') return 'allowed'
  if (word === 'NONE') return 'none'
  return 'unknown'
}

// Never rejects: a failed or timed-out run comes back as ok: false.
function runPs(script, timeoutMs) {
  return new Promise((resolve) => {
    try {
      // Called through the module object so a test can replace it.
      childProcess.execFile(powershellPath(), [...PS_ARGS, encode(script)],
        { timeout: timeoutMs, windowsHide: true },
        (err, stdout) => resolve({ ok: !err, stdout: stdout || '' }))
    } catch (e) {
      resolve({ ok: false, stdout: '' })
    }
  })
}

async function check(exePath) {
  if (process.platform !== 'win32') return { state: 'unknown' }
  try {
    const r = await runPs(buildCheckScript(exePath), CHECK_TIMEOUT_MS)
    if (!r.ok) return { state: 'unknown' }
    return { state: parseCheck(r.stdout) }
  } catch (e) {
    return { state: 'unknown' }
  }
}

// Port and path are validated while the script is built, before any process
// starts, so an invalid request never reaches PowerShell.
async function allow(exePath, port) {
  if (process.platform !== 'win32') {
    return { ok: false, state: 'unknown', error: 'Only available on Windows.' }
  }
  let inner
  try {
    inner = buildAllowScript(exePath, port)
  } catch (e) {
    const error = e instanceof RangeError ? 'Invalid port.' : 'Invalid program path.'
    return { ok: false, state: 'unknown', error }
  }
  try {
    const r = await runPs(buildElevateScript(inner), ALLOW_TIMEOUT_MS)
    const word = r.ok ? lastLine(r.stdout) : ''
    if (word === 'DECLINED') {
      return { ok: false, state: 'blocked', error: 'Permission was not given, or Windows could not show the prompt. Nothing was changed.' }
    }
    if (word !== 'OK') {
      return { ok: false, state: 'blocked', error: 'Windows Firewall could not be changed.' }
    }
    // Re-check rather than trust the wrapper: the rule must actually take effect.
    const after = await check(exePath)
    const allowed = after.state === 'allowed'
    return {
      ok: allowed,
      state: after.state,
      error: allowed ? null : 'The rule was added, but another firewall rule still blocks guiHTOP. It was not made by the Windows prompt, so it was left alone.',
    }
  } catch (e) {
    return { ok: false, state: 'blocked', error: 'Windows Firewall could not be changed.' }
  }
}

module.exports = {
  check,
  allow,
  psQuote,
  encode,
  buildCheckScript,
  buildAllowScript,
  buildElevateScript,
  parseCheck,
  powershellPath,
  RULE_NAME,
}
