// Contract tests for the VRAM holder attribution collector (node:test — no test deps).
// Run with `npm test`. Locks down src/collectors/gpu-holders.js through injected
// transports: no network, no child processes.

const test = require('node:test')
const assert = require('node:assert/strict')

const gh = require('../src/collectors/gpu-holders')

// ── Fixtures ──────────────────────────────────────────────────

const HOLDER_TEXT = [
  '===APPS===',
  '1234, /usr/bin/llama-server, 20480, GPU-aaa',
  '999, python3, 512, GPU-aaa',
  '777, /opt/ollama/ollama, [N/A], GPU-bbb',
  '===GPUS===',
  '0, GPU-aaa',
  '1, GPU-bbb',
  '===CMDLINES===',
  '===PID 1234',
  'llama-server -m /models/Qwen3-Coder.gguf -c 4096 --port 8080 ',
  '===PID 999',
  'python3 foo.py ',
  '===PID 777',
  'ollama runner --model /var/lib/ollama/blobs/sha256-abc --ctx-size 32768 ',
  '===OLLAMA===',
  '{"models":[{"name":"qwen3:32b","size_vram":21000000000,"context_length":32768}]}',
  '===LMSTUDIO===',
  'not json',
].join('\n')

// The `\\\\` in source becomes `\\` in the string, so JSON.parse yields one backslash.
const COMFY_HISTORY = '{"abc":{"prompt":[1,"abc",{"1":{"class_type":"UNETLoader","inputs":{"unet_name":"flux3\\\\p-h3-image_w4a8.safetensors"}},"3":{"class_type":"VAELoader","inputs":{"vae_name":"ae.safetensors"}}},{},["9"]],"outputs":{},"status":{}}}'

// ── isPort ────────────────────────────────────────────────────

test('isPort accepts only integers in 1..65535', () => {
  assert.equal(gh.isPort(1), true)
  assert.equal(gh.isPort(65535), true)
  for (const bad of [0, 65536, 1.5, '80', null]) {
    assert.equal(gh.isPort(bad), false, String(bad))
  }
})

// ── probeCommand ──────────────────────────────────────────────

test('probeCommand builds the right probe for each runtime', () => {
  assert.match(gh.probeCommand('llamacpp', 8080), /127\.0\.0\.1:8080\/props/)
  assert.match(gh.probeCommand('comfy', 8191), /\/history\?max_items=1/)
  assert.match(gh.probeCommand('sdwebui', 7860), /\/sdapi\/v1\/options/)
  assert.throws(() => gh.probeCommand('llamacpp', 70000), /invalid port/)
  assert.throws(() => gh.probeCommand('nope', 80), /unknown probe kind/)
})

// ── HOLDER_CMD ────────────────────────────────────────────────

test('HOLDER_CMD guards every nvidia-smi and curl call', () => {
  for (const marker of ['===APPS===', '===GPUS===', '===CMDLINES===', '===OLLAMA===', '===LMSTUDIO===']) {
    assert.ok(gh.HOLDER_CMD.includes(marker), marker)
  }
  const guarded = /(?:nvidia-smi|curl)[\s\S]*?2>\/dev\/null/
  const segments = gh.HOLDER_CMD.split('; ').filter(s => /nvidia-smi|curl/.test(s))
  assert.ok(segments.length > 0)
  for (const seg of segments) assert.match(seg, guarded)
})

// ── parseHolderOutput ─────────────────────────────────────────

test('parseHolderOutput splits sections and parses every part', () => {
  const p = gh.parseHolderOutput(HOLDER_TEXT)
  assert.equal(p.apps.length, 3)
  assert.equal(p.apps[0].usedBytes, 20480 * 1024 * 1024)
  assert.equal(p.apps[2].usedBytes, null)
  assert.equal(p.gpuIndexByUuid.get('GPU-aaa'), 0)
  assert.equal(p.gpuIndexByUuid.get('GPU-bbb'), 1)
  assert.ok(p.cmdlines.get(1234).startsWith('llama-server'))
  assert.ok(p.cmdlines.get(777).includes('--ctx-size 32768'))
  assert.equal(p.ollamaPs.models[0].name, 'qwen3:32b')
  assert.equal(p.lmstudio, null)
})

// ── classify ──────────────────────────────────────────────────

test('classify recognizes each runtime and its flags', () => {
  const ollama = gh.classify('ollama runner --model /var/lib/ollama/blobs/sha256-abc --ctx-size 32768', 'ollama')
  assert.equal(ollama.program, 'Ollama')
  assert.equal(ollama.kind, 'llm')
  assert.ok(ollama.modelArg.endsWith('sha256-abc'))
  assert.equal(ollama.ctxArg, '32768')

  const llama = gh.classify('./llama-server -m "/models/My Models/Qwen3-Coder.gguf" -c 131072 --port 8081', 'llama-server')
  assert.equal(llama.program, 'llama.cpp')
  assert.equal(llama.port, 8081)
  assert.equal(llama.modelArg, '/models/My Models/Qwen3-Coder.gguf')
  assert.equal(llama.ctxArg, '131072')

  const eq = gh.classify('llama-server --model=/m/x.gguf --ctx-size=8192', 'llama-server')
  assert.equal(eq.modelArg, '/m/x.gguf')
  assert.equal(eq.ctxArg, '8192')
  assert.equal(eq.port, 8080)

  const win = '"D:\\ComfyUI_Installs\\New Main\\ComfyUI\\.venv\\Scripts\\python.exe" -s ComfyUI\\main.py --listen 0.0.0.0 --port 8191 --fast fp16_accumulation'
  const comfy = gh.classify(win, 'python.exe')
  assert.equal(comfy.program, 'ComfyUI')
  assert.equal(comfy.kind, 'sd')
  assert.equal(comfy.port, 8191)

  const sd = gh.classify('python3 launch.py --api --port 7861', 'python3')
  assert.equal(sd.program, 'SD WebUI')
  assert.equal(sd.port, 7861)

  const lm = gh.classify('/home/x/.lmstudio/extensions/backends/llama.cpp-linux/llm-engine --port 1234', 'llm-engine')
  assert.equal(lm.program, 'LM Studio', 'lmstudio rule must win over llama.cpp')

  const other = gh.classify('', 'C:\\Users\\user\\AppData\\Local\\Programs\\ExampleApp\\ExampleApp.exe')
  assert.equal(other.program, 'ExampleApp.exe')
  assert.equal(other.kind, 'other')

  const mmproj = gh.classify('llama-server --mmproj /p/proj.gguf -m /p/model.gguf', 'llama-server')
  assert.equal(mmproj.modelArg, '/p/model.gguf', '-m must not match inside --mmproj')
})

// ── fmtNodeModelName ──────────────────────────────────────────

test('fmtNodeModelName strips directories and extensions', () => {
  assert.equal(gh.fmtNodeModelName('flux3\\flux3_image_klein_sd_bf16.safetensors'), 'flux3_image_klein_sd_bf16')
  assert.equal(gh.fmtNodeModelName('sub/dir/model.gguf'), 'model')
  assert.equal(gh.fmtNodeModelName('plain.ckpt'), 'plain')
  assert.equal(gh.fmtNodeModelName(null), null)
})

// ── pickTop ───────────────────────────────────────────────────

test('pickTop picks the largest holder per GPU and breaks ties by pid', () => {
  const p = gh.parseHolderOutput(HOLDER_TEXT)
  const top = gh.pickTop(p.apps, p.gpuIndexByUuid)
  assert.equal(top.get(0).pid, 1234)
  assert.equal(top.get(1).pid, 777, 'a null-byte app still wins when it is alone')

  const tied = [
    { pid: 900, usedBytes: 1024, gpuUuid: 'GPU-aaa' },
    { pid: 800, usedBytes: 1024, gpuUuid: 'GPU-aaa' },
  ]
  assert.equal(gh.pickTop(tied, p.gpuIndexByUuid).get(0).pid, 800)
})

// ── collectLinux ──────────────────────────────────────────────

test('collectLinux builds one holder per GPU from injected exec', async () => {
  const props = '{"model_path":"/models/Qwen3-Coder.gguf","default_generation_settings":{"n_ctx":4096}}'
  const exec = async cmd => {
    if (cmd === gh.HOLDER_CMD) return HOLDER_TEXT
    if (cmd.includes('8080/props')) return props
    return ''
  }
  const out = await gh.collectLinux(exec)
  assert.equal(out.length, 2)
  assert.deepEqual(out[0], {
    program: 'llama.cpp', kind: 'llm', pid: 1234,
    name: 'Qwen3-Coder.gguf', ctx: 4096, vram: 20480 * 1024 * 1024,
  })
  assert.deepEqual(out[1], {
    program: 'Ollama', kind: 'llm', pid: 777,
    name: 'qwen3:32b', ctx: 32768, vram: null,
  })
})

test('collectLinux probes a process once even when it tops several GPUs', async () => {
  const text = [
    '===APPS===', '1234, /usr/bin/llama-server, 7000, GPU-aaa', '1234, /usr/bin/llama-server, 9000, GPU-bbb',
    '===GPUS===', '0, GPU-aaa', '1, GPU-bbb',
    '===CMDLINES===', '===PID 1234', 'llama-server -m /models/Qwen3-Coder.gguf -c 4096 --port 8080 ',
    '===OLLAMA===', '', '===LMSTUDIO===', '',
  ].join('\n')
  const calls = []
  const exec = async cmd => {
    calls.push(cmd)
    if (cmd === gh.HOLDER_CMD) return text
    return '{"model_path":"/models/Qwen3-Coder.gguf","default_generation_settings":{"n_ctx":4096}}'
  }
  const out = await gh.collectLinux(exec)
  assert.equal(calls.length, 2) // the holder command and ONE /props probe
  assert.deepEqual(out.map(h => h && h.name), ['Qwen3-Coder.gguf', 'Qwen3-Coder.gguf'])
  assert.deepEqual(out.map(h => h && h.vram), [7000 * 1024 * 1024, 9000 * 1024 * 1024])
})

test('collectLinux returns [] when exec rejects', async () => {
  const out = await gh.collectLinux(() => Promise.reject(new Error('ssh down')))
  assert.deepEqual(out, [])
})

test('collectLinux resolves the ComfyUI checkpoint from /history', async () => {
  const text = [
    '===APPS===',
    '500, python, 9000, GPU-aaa',
    '===GPUS===',
    '0, GPU-aaa',
    '===CMDLINES===',
    '===PID 500',
    '/opt/ComfyUI/python main.py --port 8191 ',
    '===OLLAMA===',
    '===LMSTUDIO===',
  ].join('\n')
  const exec = async cmd => {
    if (cmd === gh.HOLDER_CMD) return text
    if (cmd.includes('8191/history')) return COMFY_HISTORY
    return ''
  }
  const out = await gh.collectLinux(exec)
  assert.equal(out.length, 1)
  assert.equal(out[0].program, 'ComfyUI')
  assert.equal(out[0].kind, 'sd')
  assert.equal(out[0].name, 'p-h3-image_w4a8')
  assert.equal(out[0].vram, 9000 * 1024 * 1024)
})

// ── collectWindows ────────────────────────────────────────────

function winExecFile(file, args, opts, cb) {
  if (args[0].includes('compute-apps')) cb(null, '36480, D:\\x\\python.exe, [N/A], GPU-cc\n')
  else cb(null, '0, GPU-cc\n')
}

test('collectWindows joins compute apps with the GPUMEM counter', async () => {
  const shell = {
    request: async () => ({
      mem: [{ pid: 36480, bytes: 19716767744 }],
      cmd: { '36480': '"D:\\ComfyUI_Installs\\New Main\\ComfyUI\\.venv\\Scripts\\python.exe" -s ComfyUI\\main.py --listen 0.0.0.0 --port 8191' },
    }),
  }
  const httpGet = async (port, path) => {
    if (port === 8191 && path.startsWith('/history')) return COMFY_HISTORY
    throw new Error('no')
  }
  const out = await gh.collectWindows({ shell, execFile: winExecFile, httpGet })
  assert.equal(out.length, 1)
  assert.equal(out[0].program, 'ComfyUI')
  assert.equal(out[0].pid, 36480)
  assert.equal(out[0].name, 'p-h3-image_w4a8')
  assert.equal(out[0].vram, 19716767744)
})

test('collectWindows survives a failed GPUMEM request', async () => {
  const shell = { request: () => Promise.reject(new Error('busy')) }
  const httpGet = () => Promise.reject(new Error('no'))
  const out = await gh.collectWindows({ shell, execFile: winExecFile, httpGet })
  assert.equal(out.length, 1)
  assert.equal(out[0].vram, null, 'no counter means no bytes')
  assert.equal(out[0].program, 'python.exe', 'no cmdline falls back to the process name')
  assert.equal(out[0].kind, 'other')
})

// ── classify: program named from the command, not the model path ──

test('classify names the program from the command, not the model path', () => {
  const a = gh.classify('llama-server -m /home/u/.ollama/models/blobs/sha256-abc --port 8081 -c 8192', 'llama-server')
  assert.equal(a.program, 'llama.cpp')
  assert.equal(a.port, 8081)
  assert.equal(a.modelArg, '/home/u/.ollama/models/blobs/sha256-abc')
  assert.equal(a.ctxArg, '8192')

  const b = gh.classify('llama-server --model /home/u/.lmstudio/models/x.gguf', 'llama-server')
  assert.equal(b.program, 'llama.cpp')

  const c = gh.classify('/usr/local/bin/ollama runner --model /usr/share/ollama/.ollama/models/blobs/sha256-abc --ctx-size 4096', 'ollama')
  assert.equal(c.program, 'Ollama')
  assert.equal(c.ctxArg, '4096')
  assert.equal(c.modelArg, '/usr/share/ollama/.ollama/models/blobs/sha256-abc')
})

// ── parseHolderOutput: non-numeric PID marker ends a cmdline ──

test('parseHolderOutput ends a cmdline at a non-numeric PID marker', () => {
  const text = '===APPS===\n===GPUS===\n===CMDLINES===\n===PID 1\nllama-server -m /m/a.gguf --port 8080\n===PID [N/A]\n\n===OLLAMA===\n===LMSTUDIO===\n'
  const p = gh.parseHolderOutput(text)
  assert.equal(p.cmdlines.get(1), 'llama-server -m /m/a.gguf --port 8080')
  assert.equal(p.cmdlines.size, 1)
})

// ── buildHolders: Ollama and LM Studio naming ─────────────────

// One app on GPU 0, with its classify() result keyed by pid, as collectLinux builds them.
function gpuTop(pid, cmdline, processName, extra) {
  const top = new Map([[0, { pid, processName, usedBytes: 5000000000, gpuUuid: 'GPU-x' }]])
  const classifyByPid = new Map([[pid, gh.classify(cmdline, processName)]])
  const probesByPid = new Map([[pid, {}]])
  return { top, ctxInfo: Object.assign({ classifyByPid, probesByPid }, extra) }
}

const OLLAMA_CMD = 'ollama runner --model /o/blobs/sha256-small --ctx-size 8192'

test('Ollama holder is named only when exactly one model is loaded', () => {
  const two = gpuTop(2, OLLAMA_CMD, 'ollama', {
    ollamaPs: {
      models: [
        { name: 'big:32b', size_vram: 21000000000, context_length: 32768 },
        { name: 'small:8b', size_vram: 5000000000, context_length: 8192 },
      ],
    },
  })
  const h2 = gh.buildHolders(two.top, 1, two.ctxInfo)[0]
  assert.equal(h2.name, 'sha256-small')
  assert.equal(h2.ctx, 8192)
  assert.notEqual(h2.name, 'big:32b')

  const one = gpuTop(2, OLLAMA_CMD, 'ollama', {
    ollamaPs: { models: [{ name: 'only:7b', size_vram: 1, context_length: 4096 }] },
  })
  const h1 = gh.buildHolders(one.top, 1, one.ctxInfo)[0]
  assert.equal(h1.name, 'only:7b')
  assert.equal(h1.ctx, 4096)
})

test('a malformed Ollama or LM Studio reply does not throw', () => {
  const ollama = gpuTop(2, OLLAMA_CMD, 'ollama', { ollamaPs: { models: [null] } })
  let oHolders
  assert.doesNotThrow(() => { oHolders = gh.buildHolders(ollama.top, 1, ollama.ctxInfo) })
  assert.equal(oHolders[0].program, 'Ollama')
  assert.equal(oHolders[0].name, 'sha256-small')

  const lmCmd = 'C:\\Program Files\\LM Studio\\LM Studio.exe'
  assert.equal(gh.classify(lmCmd, 'LM Studio.exe').program, 'LM Studio')
  const lm = gpuTop(3, lmCmd, 'LM Studio.exe', {
    lmstudio: {
      models: [
        null,
        { key: 'k1', display_name: 'Model One', loaded_instances: [{ config: { context_length: 2048 } }] },
      ],
    },
  })
  let lHolders
  assert.doesNotThrow(() => { lHolders = gh.buildHolders(lm.top, 1, lm.ctxInfo) })
  assert.equal(lHolders[0].name, 'Model One')
  assert.equal(lHolders[0].ctx, 2048)
})

test('LM Studio with two loaded models names neither', () => {
  const lmCmd = 'C:\\Program Files\\LM Studio\\LM Studio.exe'
  const lm = gpuTop(3, lmCmd, 'LM Studio.exe', {
    lmstudio: {
      models: [
        { key: 'k1', display_name: 'Model One', loaded_instances: [{ config: { context_length: 2048 } }] },
        { key: 'k2', display_name: 'Model Two', loaded_instances: [{ config: { context_length: 4096 } }] },
      ],
    },
  })
  const h = gh.buildHolders(lm.top, 1, lm.ctxInfo)[0]
  assert.equal(h.name, null)
  assert.equal(h.ctx, null)
})
