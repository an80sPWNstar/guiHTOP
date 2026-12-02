// Windows Firewall helper: quoting, script contents, parsing, the platform and
// port guards, and check()/allow() end to end with execFile replaced by a fake.
// No test here starts PowerShell. Every call to check() or allow() runs inside
// withFakeExec, which swaps child_process.execFile for a recorder before the call.

const cp = require('child_process')
const { check, allow, psQuote, encode, buildCheckScript, buildAllowScript,
  buildElevateScript, parseCheck, powershellPath, RULE_NAME } = require('../src/web/win-firewall')

const PORT = 17592
const EXE = 'C:\\Program Files\\guiHTOP\\guiHTOP.exe'
const FIXTURE_EXE = 'C:\\Apps\\guiHTOP\\guiHTOP.exe'
// The five characters PowerShell treats as single quotes, written as escapes.
const PS_QUOTE_CHARS = ["'", '\u2018', '\u2019', '\u201A', '\u201B']

let pass = 0, fail = 0
function ok(label, cond) {
  if (cond) pass++
  else { fail++; console.log(`  FAIL ${label}`) }
}
function eq(label, actual, expected) {
  ok(`${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`, actual === expected)
}
function throwsOf(fn, ErrorType) {
  try { fn() } catch (e) { return e instanceof ErrorType }
  return false
}

// Replaces child_process.execFile with a recorder for the duration of fn.
// answers: one entry per expected call, { err, stdout } or { throws } to throw
// synchronously. A call beyond the answers is a failure and gets an error back.
// The platform is stubbed for the whole async run, and both are restored in finally.
async function withFakeExec(answers, fn, platform = 'win32') {
  const realExecFile = cp.execFile
  const realDesc = Object.getOwnPropertyDescriptor(process, 'platform')
  const remaining = answers.slice()
  const calls = []
  cp.execFile = function fakeExecFile(file, args, options, callback) {
    calls.push({
      file,
      args,
      script: Buffer.from(args[args.length - 1], 'base64').toString('utf16le'),
    })
    if (remaining.length === 0) {
      ok('no unexpected execFile call', false)
      setImmediate(() => callback(new Error('unexpected call'), ''))
      return
    }
    const answer = remaining.shift()
    if (answer.throws) throw answer.throws
    setImmediate(() => callback(answer.err || null, answer.stdout || ''))
  }
  Object.defineProperty(process, 'platform', { value: platform })
  try {
    return await fn(calls)
  } finally {
    cp.execFile = realExecFile
    Object.defineProperty(process, 'platform', realDesc)
  }
}

function argsOk(call) {
  return call.args.length === 4 && call.args[0] === '-NoProfile' &&
    call.args[1] === '-NonInteractive' && call.args[2] === '-EncodedCommand'
}

// Models PowerShell's rule for a single-quoted literal: strip the outer quotes,
// then any of the five quote characters must be followed by another one (the
// pair is read as one quote). A lone one means the literal ended early: null.
function unquote(literal) {
  if (literal.length < 2 || literal[0] !== "'" || literal[literal.length - 1] !== "'") return null
  const body = literal.slice(1, -1)
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (!PS_QUOTE_CHARS.includes(c)) { out += c; continue }
    if (i + 1 < body.length && PS_QUOTE_CHARS.includes(body[i + 1])) { out += c; i++; continue }
    return null
  }
  return out
}

async function main() {
  // psQuote
  eq('psQuote plain path', psQuote(EXE), "'C:\\Program Files\\guiHTOP\\guiHTOP.exe'")
  eq("psQuote doubles '", psQuote("C:\\Users\\O'Brien\\x.exe"), "'C:\\Users\\O''Brien\\x.exe'")
  eq('psQuote leaves $ and backtick', psQuote('C:\\a$b`c.exe'), "'C:\\a$b`c.exe'")
  for (const bad of ['a\0b', 'a\rb', 'a\nb']) {
    ok(`psQuote throws on ${JSON.stringify(bad)}`, throwsOf(() => psQuote(bad), TypeError))
  }
  for (const bad of [42, null, undefined]) {
    ok(`psQuote throws on non-string ${String(bad)}`, throwsOf(() => psQuote(bad), TypeError))
  }

  // Curly quotes cannot end the literal
  for (const ch of PS_QUOTE_CHARS.slice(1)) {
    eq(`psQuote doubles U+${ch.charCodeAt(0).toString(16).toUpperCase()}`,
      psQuote('a' + ch + 'b'), "'a" + ch + ch + "b'")
  }
  eq('psQuote doubles all five in one string',
    psQuote('a' + PS_QUOTE_CHARS.join('') + 'b'),
    "'a" + PS_QUOTE_CHARS.map(c => c + c).join('') + "b'")
  const hostileQuotes = [
    'C:\\x\u2019; Start-Process calc; \u2018.exe',
    "'; Remove-Item C:\\ -Recurse; '",
    PS_QUOTE_CHARS.join(''),
    '',
    "C:\\Users\\$env:TEMP\\a`b\u201A\u201B'.exe",
  ]
  for (const s of hostileQuotes) {
    eq(`unquote(psQuote(${JSON.stringify(s)})) round-trips`, unquote(psQuote(s)), s)
  }
  eq('unquote detects a broken literal', unquote("'a\u2019b'"), null)
  eq('unquote detects a lone trailing quote', unquote("'a\u2019'"), null)

  // Scripts embed the doubled form for a curly-quote path
  const curly = 'C:\\Apps\\guiHTOP\\O\u2019Brien.exe'
  const checkCurly = buildCheckScript(curly)
  ok('check script embeds psQuote of a U+2019 path', checkCurly.includes(psQuote(curly)))
  ok('check script never has the raw U+2019 path in ASCII quotes', !checkCurly.includes("'" + curly + "'"))
  const allowCurly = buildAllowScript(curly, PORT)
  ok('allow script embeds psQuote of a U+2019 path', allowCurly.includes(psQuote(curly)))
  ok('allow script never has the raw U+2019 path in ASCII quotes', !allowCurly.includes("'" + curly + "'"))

  // powershellPath
  const savedSystemRoot = process.env.SystemRoot
  const savedWindir = process.env.windir
  try {
    process.env.SystemRoot = 'D:\\WinRoot'
    eq('powershellPath uses SystemRoot',
      powershellPath(), 'D:\\WinRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    delete process.env.SystemRoot
    process.env.windir = 'E:\\WinDir'
    eq('powershellPath falls back to windir',
      powershellPath(), 'E:\\WinDir\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    delete process.env.windir
    eq('powershellPath falls back to C:\\Windows',
      powershellPath(), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  } finally {
    if (savedSystemRoot === undefined) delete process.env.SystemRoot
    else process.env.SystemRoot = savedSystemRoot
    if (savedWindir === undefined) delete process.env.windir
    else process.env.windir = savedWindir
  }

  // encode round-trips as UTF-16LE base64
  const sample = 'Get-NetFirewallRule -Name \'guiHTOP-web-view\' # ü'
  eq('encode round-trips', Buffer.from(encode(sample), 'base64').toString('utf16le'), sample)

  // buildCheckScript: reads only
  const check1 = buildCheckScript(EXE)
  ok('check script contains quoted path', check1.includes(psQuote(EXE)))
  ok('check script queries application filter', check1.includes('Get-NetFirewallApplicationFilter -Program $p'))
  for (const word of ['Disable-', 'Remove-', 'New-', 'Set-', 'RunAs']) {
    ok(`check script does not contain ${word}`, !check1.includes(word))
  }

  // buildAllowScript
  const allow1 = buildAllowScript(EXE, PORT)
  ok('allow script contains quoted path', allow1.includes(psQuote(EXE)))
  ok('allow script disables block rules', allow1.includes('Disable-NetFirewallRule'))
  ok('allow script uses Private,Domain profiles', allow1.includes('-Profile Private,Domain'))
  ok('allow script never mentions Public', !allow1.includes('Public'))
  ok('allow script opens 17592', allow1.includes('-LocalPort 17592'))
  ok('allow script uses the rule name constant', allow1.includes(`'${RULE_NAME}'`) && RULE_NAME === 'guiHTOP-web-view')
  const hostile = "x'; Remove-Item C:\\ -Recurse; '"
  ok('hostile path stays in one quoted literal', buildAllowScript(hostile, PORT).includes(psQuote(hostile)))
  ok('allow script accepts port 1', buildAllowScript(EXE, 1).includes('-LocalPort 1 '))
  ok('allow script accepts port 65535', buildAllowScript(EXE, 65535).includes('-LocalPort 65535 '))
  for (const bad of [0, 65536, '17592', 17592.5, NaN, null]) {
    ok(`allow script rejects port ${String(bad)}`, throwsOf(() => buildAllowScript(EXE, bad), RangeError))
  }

  // The allow script only touches the rules Windows itself wrote.
  const allowLines = allow1.split('\n')
  const disableLine = allowLines.find(l => l.includes('Disable-NetFirewallRule')) || ''
  ok('disable line limits to Query User rules',
    disableLine.includes("-like '* Query User{*'"))
  ok('disable line still requires Inbound', disableLine.includes("$_.Direction -eq 'Inbound'"))
  ok('disable line still requires Block', disableLine.includes("$_.Action -eq 'Block'"))
  ok('disable line still requires Enabled', disableLine.includes("$_.Enabled -eq 'True'"))
  const removeCount = allow1.split('Remove-NetFirewallRule').length - 1
  eq('one Remove-NetFirewallRule in the allow script', removeCount, 1)
  ok('the only removal is guiHTOP-web-view',
    allowLines.some(l => l.includes('Remove-NetFirewallRule') && l.includes(`'${RULE_NAME}'`)))

  // buildElevateScript
  const inner = buildAllowScript(EXE, PORT)
  const elevate = buildElevateScript(inner)
  ok('elevate script uses RunAs', elevate.includes('-Verb RunAs'))
  const embedded = elevate.match(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/)
  ok('elevate script embeds an encoded command', embedded !== null)
  ok('embedded command decodes to the inner script',
    embedded && Buffer.from(embedded[1], 'base64').toString('utf16le') === inner)
  ok("elevate script starts the running PowerShell's own folder",
    elevate.includes("Start-Process (Join-Path $PSHOME 'powershell.exe')"))
  ok('elevate script does not look up powershell.exe on PATH',
    !/Start-Process\s+['"]?powershell/i.test(elevate))
  const tiny = buildElevateScript('exit 0').match(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/)
  ok('elevate script round-trips a short inner script',
    tiny && Buffer.from(tiny[1], 'base64').toString('utf16le') === 'exit 0')

  // parseCheck
  eq("parseCheck 'BLOCK\\r\\n'", parseCheck('BLOCK\r\n'), 'blocked')
  eq("parseCheck 'ALLOW\\n'", parseCheck('ALLOW\n'), 'allowed')
  eq("parseCheck 'NONE'", parseCheck('NONE'), 'none')
  eq("parseCheck noise then BLOCK", parseCheck('warning text\r\nBLOCK\r\n'), 'blocked')
  eq("parseCheck empty", parseCheck(''), 'unknown')
  eq("parseCheck garbage", parseCheck('garbage'), 'unknown')

  // check() with a fake execFile
  const checkCases = [
    ['BLOCK\r\n', 'blocked'],
    ['ALLOW\r\n', 'allowed'],
    ['NONE\r\n', 'none'],
    ['warning one\r\nwarning two\r\nBLOCK\r\n', 'blocked'],
    ['garbage\r\n', 'unknown'],
  ]
  for (const [stdout, want] of checkCases) {
    await withFakeExec([{ stdout }], async (calls) => {
      const r = await check(FIXTURE_EXE)
      eq(`check ${JSON.stringify(stdout)}`, r.state, want)
      eq(`check ${JSON.stringify(stdout)} made one call`, calls.length, 1)
      if (calls.length === 1) {
        eq('check call file is powershellPath()', calls[0].file, powershellPath())
        ok('check call args start with -NoProfile -NonInteractive -EncodedCommand', argsOk(calls[0]))
        eq('check call script is buildCheckScript(exe)', calls[0].script, buildCheckScript(FIXTURE_EXE))
      }
    })
  }
  await withFakeExec([{ err: new Error('exit 1'), stdout: 'BLOCK\r\n' }], async (calls) => {
    eq('check with execFile error is unknown', (await check(FIXTURE_EXE)).state, 'unknown')
    eq('check with execFile error made one call', calls.length, 1)
  })
  await withFakeExec([{ throws: new Error('spawn failed') }], async (calls) => {
    eq('check with synchronous throw is unknown', (await check(FIXTURE_EXE)).state, 'unknown')
    eq('check with synchronous throw made one call', calls.length, 1)
  })

  // allow() with a fake execFile
  const declined = {
    ok: false,
    state: 'blocked',
    error: 'Permission was not given, or Windows could not show the prompt. Nothing was changed.',
  }
  const failedChange = { ok: false, state: 'blocked', error: 'Windows Firewall could not be changed.' }

  await withFakeExec([{ stdout: 'DECLINED\r\n' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow DECLINED ok', r.ok, declined.ok)
    eq('allow DECLINED state', r.state, declined.state)
    eq('allow DECLINED error', r.error, declined.error)
    eq('allow DECLINED made exactly one call', calls.length, 1)
  })
  await withFakeExec([{ stdout: 'FAIL\r\n' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow FAIL ok', r.ok, false)
    eq('allow FAIL state', r.state, 'blocked')
    eq('allow FAIL error', r.error, failedChange.error)
    eq('allow FAIL made exactly one call', calls.length, 1)
  })
  await withFakeExec([{ err: new Error('timed out'), stdout: '' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow timeout ok', r.ok, false)
    eq('allow timeout state', r.state, 'blocked')
    eq('allow timeout error', r.error, failedChange.error)
    eq('allow timeout made exactly one call', calls.length, 1)
  })
  await withFakeExec([{ stdout: '' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow empty stdout ok', r.ok, false)
    eq('allow empty stdout state', r.state, 'blocked')
    eq('allow empty stdout error', r.error, failedChange.error)
    eq('allow empty stdout made exactly one call', calls.length, 1)
  })

  await withFakeExec([{ stdout: 'OK\r\n' }, { stdout: 'ALLOW\r\n' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow OK then ALLOW ok', r.ok, true)
    eq('allow OK then ALLOW state', r.state, 'allowed')
    eq('allow OK then ALLOW error', r.error, null)
    eq('allow OK then ALLOW made two calls', calls.length, 2)
    if (calls.length === 2) {
      eq('elevate call file is powershellPath()', calls[0].file, powershellPath())
      eq('check call file is powershellPath()', calls[1].file, powershellPath())
      ok('elevate call args start with -NoProfile -NonInteractive -EncodedCommand', argsOk(calls[0]))
      ok('check call args start with -NoProfile -NonInteractive -EncodedCommand', argsOk(calls[1]))
      eq('first script is the elevate wrapper of the allow script',
        calls[0].script, buildElevateScript(buildAllowScript(FIXTURE_EXE, PORT)))
      eq('second script is buildCheckScript(exe)', calls[1].script, buildCheckScript(FIXTURE_EXE))
    }
  })
  const blockedAfter = 'The rule was added, but another firewall rule still blocks guiHTOP. It was not made by the Windows prompt, so it was left alone.'
  await withFakeExec([{ stdout: 'OK\r\n' }, { stdout: 'BLOCK\r\n' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow OK then BLOCK ok', r.ok, false)
    eq('allow OK then BLOCK state', r.state, 'blocked')
    eq('allow OK then BLOCK error', r.error, blockedAfter)
    eq('allow OK then BLOCK made two calls', calls.length, 2)
  })
  await withFakeExec([{ stdout: 'OK\r\n' }, { stdout: 'NONE\r\n' }], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    eq('allow OK then NONE ok', r.ok, false)
    eq('allow OK then NONE state', r.state, 'none')
    eq('allow OK then NONE error', r.error, blockedAfter)
    eq('allow OK then NONE made two calls', calls.length, 2)
  })

  // Invalid ports and paths never reach execFile.
  for (const bad of [0, 70000, '80', 1.5]) {
    await withFakeExec([], async (calls) => {
      const r = await allow(FIXTURE_EXE, bad)
      eq(`allow with port ${JSON.stringify(bad)} ok`, r.ok, false)
      eq(`allow with port ${JSON.stringify(bad)} error`, r.error, 'Invalid port.')
      eq(`allow with port ${JSON.stringify(bad)} made no calls`, calls.length, 0)
    })
  }
  await withFakeExec([], async (calls) => {
    const r = await allow('C:\\Apps\\guiHTOP\\gui\nTOP.exe', PORT)
    eq('allow with newline in path error', r.error, 'Invalid program path.')
    eq('allow with newline in path made no calls', calls.length, 0)
  })

  // Off Windows nothing is spawned.
  await withFakeExec([], async (calls) => {
    const r = await check(FIXTURE_EXE)
    eq('check off Windows is unknown', r.state, 'unknown')
    eq('check off Windows made no calls', calls.length, 0)
  }, 'linux')
  await withFakeExec([], async (calls) => {
    const r = await allow(FIXTURE_EXE, PORT)
    ok('allow off Windows is not ok', r.ok === false)
    eq('allow off Windows error', r.error, 'Only available on Windows.')
    eq('allow off Windows made no calls', calls.length, 0)
  }, 'linux')

  // Invalid port is refused before any process could start.
  await withFakeExec([], async (calls) => {
    const badPort = await allow('C:\\x.exe', 0)
    ok('allow with port 0 is not ok', badPort.ok === false)
    eq('allow with port 0 error', badPort.error, 'Invalid port.')
    eq('allow with port 0 state', badPort.state, 'unknown')
    eq('allow with port 0 made no calls', calls.length, 0)
  })
  await withFakeExec([], async (calls) => {
    const stringPort = await allow('C:\\x.exe', '17592')
    eq('allow with string port error', stringPort.error, 'Invalid port.')
    eq('allow with string port made no calls', calls.length, 0)
  })

  console.log(`${pass} passed, ${fail} failed`)
  finished = true
  process.exit(fail ? 1 : 0)
}

let finished = false

// A test awaiting a promise nothing will settle drains the loop and exits 0, which run.js would count as a pass.
process.on('beforeExit', () => {
  if (!finished) { console.log('  FAIL harness hung: event loop drained before the test finished'); process.exit(1) }
})
main().catch((err) => { console.log('  FAIL harness crashed:', err && err.stack || err); process.exit(1) })
