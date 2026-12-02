// Web redaction: browsers get program names only, never command-line arguments.

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { forWeb } = require('../src/web/web-redact')

test('sys-data: args are removed and the program name kept', () => {
  const input = {
    host: 'h',
    processes: [{ pid: 7, name: 'cloudflared', args: 'tunnel run --token=SECRET123', command: 'cloudflared tunnel run --token=SECRET123', cpuPercent: 1.5 }],
  }
  const out = forWeb('sys-data', input)
  const p = out.processes[0]
  assert.equal(p.name, 'cloudflared')
  assert.equal(p.args, '')
  assert.equal(p.command, 'cloudflared')
  assert.equal(p.pid, 7)
  assert.equal(p.cpuPercent, 1.5)
  assert.ok(!JSON.stringify(out).includes('SECRET123'))
})

test('input is not mutated', () => {
  const proc = { pid: 7, name: 'cloudflared', args: 'tunnel run --token=SECRET123', command: 'cloudflared tunnel run --token=SECRET123' }
  const input = { host: 'h', processes: [proc] }
  const out = forWeb('sys-data', input)
  assert.equal(input.processes[0].args, 'tunnel run --token=SECRET123')
  assert.equal(input.processes[0].command, 'cloudflared tunnel run --token=SECRET123')
  assert.notEqual(out, input)
  assert.notEqual(out.processes, input.processes)
})

test('other payload fields survive untouched', () => {
  const cpu = { usage: 12 }
  const input = { host: 'h', ok: true, cpu, ts: 1750000000000, processes: [{ name: 'a', args: 'b', command: 'a b' }] }
  const out = forWeb('sys-data', input)
  assert.equal(out.host, 'h')
  assert.equal(out.ok, true)
  assert.equal(out.cpu, cpu)
  assert.equal(out.ts, 1750000000000)
})

test('name falls back to the first token of command', () => {
  const out = forWeb('sys-data', {
    processes: [
      { command: 'python3 /srv/app.py --key=K' },
      {},
    ],
  })
  assert.deepEqual(out.processes[0], { name: 'python3', args: '', command: 'python3' })
  assert.deepEqual(out.processes[1], { name: '', args: '', command: '' })
})

test('kernel-thread style and odd names pass through unchanged', () => {
  const out = forWeb('sys-data', {
    processes: [{ name: '[kworker/0:1]', args: '', command: '[kworker/0:1]' }],
  })
  assert.deepEqual(out.processes[0], { name: '[kworker/0:1]', args: '', command: '[kworker/0:1]' })
})

test('pass-through by reference for other channels and non-process payloads', () => {
  const list = ['a']
  assert.equal(forWeb('host-list', list), list)

  const down = { host: 'x', ok: false, error: null }
  assert.equal(forWeb('sys-data', down), down)

  assert.equal(forWeb('sys-data', null), null)

  const claude = { processes: [{ name: 'a', args: 'b' }] }
  const claudeOut = forWeb('claude-usage', claude)
  assert.equal(claudeOut, claude)
  assert.equal(claudeOut.processes[0].args, 'b')
})

test('a null entry in processes does not throw and comes back as null', () => {
  const out = forWeb('sys-data', { processes: [null] })
  assert.deepEqual(out.processes, [null])
})

const HOST_SENTENCE = 'This host is not reporting. Details are shown in the guiHTOP app.'
const AUTH_SENTENCE = 'Sign-in to this host was refused. Details are shown in the guiHTOP app.'

test('a host error is replaced and the input keeps its raw text', () => {
  const input = { host: 'x', ok: false, error: 'connect ECONNREFUSED 192.168.1.70:22' }
  const output = forWeb('sys-data', input)
  assert.equal(output.error, HOST_SENTENCE)
  assert.equal(output.host, 'x')
  assert.equal(output.ok, false)
  assert.ok(!JSON.stringify(output).includes('192.168.1.70'))
  assert.equal(input.error, 'connect ECONNREFUSED 192.168.1.70:22')
  assert.notEqual(output, input)
})

test('each auth phrase, in mixed case, gives the auth sentence', () => {
  const samples = [
    'No SSH agent or password available for admin',
    'Authentication Failed for root',
    'Auth Fail: bad key',
    'All Configured Authentication Methods failed',
  ]
  for (const error of samples) {
    assert.equal(forWeb('sys-data', { host: 'x', ok: false, error }).error, AUTH_SENTENCE, error)
  }
})

test('neither fixed sentence contains an auth-fail marker the page matches on', () => {
  const authOut = forWeb('sys-data', { ok: false, error: 'authentication failed' }).error
  const hostOut = forWeb('sys-data', { ok: false, error: 'connect timed out' }).error
  for (const sentence of [authOut, hostOut]) {
    const lower = sentence.toLowerCase()
    assert.ok(!lower.includes('authentication fail'))
    assert.ok(!lower.includes('auth fail'))
  }
})

test('a non-string truthy error gives the host sentence and leaks no detail', () => {
  const input = { host: 'x', ok: false, error: { code: 'X', path: 'C:\\Users\\someone\\.ssh\\id' } }
  const output = forWeb('sys-data', input)
  assert.equal(output.error, HOST_SENTENCE)
  assert.ok(!JSON.stringify(output).includes('someone'))
})

test('an ok payload with error null keeps error null and strips arguments', () => {
  const input = { host: 'h', ok: true, error: null, processes: [{ name: 'a', args: '-x secret', command: 'a -x secret' }] }
  const output = forWeb('sys-data', input)
  assert.equal(output.error, null)
  assert.equal(output.processes[0].args, '')
  assert.equal(output.processes[0].command, 'a')
})

test('a payload with both an error and processes gets both changes', () => {
  const input = { host: 'x', ok: false, error: 'connect refused', processes: [{ name: 'p', args: '--token=T', command: 'p --token=T' }] }
  const output = forWeb('sys-data', input)
  assert.equal(output.error, HOST_SENTENCE)
  assert.equal(output.processes[0].args, '')
  assert.equal(input.error, 'connect refused')
  assert.equal(input.processes[0].args, '--token=T')
})

test('other channels come back by reference with the error untouched', () => {
  const list = ['a']
  assert.equal(forWeb('host-list', list), list)

  const claude = { error: 'boom' }
  const out = forWeb('claude-usage', claude)
  assert.equal(out, claude)
  assert.equal(out.error, 'boom')
})
