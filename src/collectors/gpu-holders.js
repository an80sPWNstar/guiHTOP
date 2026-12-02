// VRAM holder attribution: the single process holding the most memory on each GPU, and what it
// is running. Linux is one fixed shell string; Windows joins nvidia-smi's compute-apps with the
// per-process dedicated-memory counters the PowerShell sampler already exposes.
// Every entry point swallows its own errors — a poll tick must never fail because of this.

function isPort(n) {
  return Number.isInteger(n) && n >= 1 && n <= 65535
}

// One fixed string: `; `-joined sections, each guarded so the pipeline always exits 0. The `$p`
// is expanded by the remote shell from nvidia-smi's own output, never by JS.
const HOLDER_CMD = [
  `echo "===APPS==="; nvidia-smi --query-compute-apps=pid,process_name,used_memory,gpu_uuid --format=csv,noheader,nounits 2>/dev/null || true`,
  `echo "===GPUS==="; nvidia-smi --query-gpu=index,uuid --format=csv,noheader 2>/dev/null || true`,
  `echo "===CMDLINES==="; for p in $(nvidia-smi --query-compute-apps=pid --format=csv,noheader 2>/dev/null); do echo "===PID $p"; tr '\\0' ' ' < /proc/$p/cmdline 2>/dev/null; echo; done`,
  `echo "===OLLAMA==="; curl -s -m 1 http://127.0.0.1:11434/api/ps 2>/dev/null || true`,
  `echo "===LMSTUDIO==="; curl -s -m 1 http://127.0.0.1:1234/api/v1/models 2>/dev/null || true`,
].join('; ')

// The port is the ONLY interpolation here; isPort() rejects everything that is not an integer
// 1..65535, so nothing from process output can ever reach the command.
function probeCommand(kind, port) {
  if (!isPort(port)) throw new Error(`invalid port: ${port}`)
  if (kind === 'llamacpp') return `curl -s -m 1 http://127.0.0.1:${port}/props 2>/dev/null || true`
  if (kind === 'comfy') return `curl -s -m 1 "http://127.0.0.1:${port}/history?max_items=1" 2>/dev/null || true`
  if (kind === 'sdwebui') return `curl -s -m 1 http://127.0.0.1:${port}/sdapi/v1/options 2>/dev/null || true`
  throw new Error(`unknown probe kind: ${kind}`)
}

function parseAppsCsv(text) {
  const apps = []
  for (const line of String(text || '').split('\n')) {
    const parts = line.split(',').map(s => s.trim())
    if (parts.length < 4) continue
    const pid = Number(parts[0])
    if (!Number.isInteger(pid) || pid <= 0) continue
    const used = Number(parts[2])
    apps.push({
      pid,
      processName: parts[1],
      usedBytes: Number.isFinite(used) ? used * 1024 * 1024 : null,
      gpuUuid: parts[3],
    })
  }
  return apps
}

function parseGpusCsv(text) {
  const map = new Map()
  for (const line of String(text || '').split('\n')) {
    const parts = line.split(',').map(s => s.trim())
    if (parts.length < 2) continue
    const index = Number(parts[0])
    if (Number.isInteger(index)) map.set(parts[1], index)
  }
  return map
}

// Section markers sit at the start of a line; splitting on indexOf avoids a lookahead that
// silently merges an empty section into the next one.
function splitSections(text) {
  const names = ['APPS', 'GPUS', 'CMDLINES', 'OLLAMA', 'LMSTUDIO']
  const out = {}
  const marks = []
  for (const name of names) {
    const marker = `===${name}===`
    const at = text.indexOf(marker)
    if (at !== -1) marks.push({ name, at, start: at + marker.length })
  }
  marks.sort((a, b) => a.at - b.at)
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].at : text.length
    out[marks[i].name] = text.slice(marks[i].start, end).replace(/^\r?\n/, '')
  }
  return out
}

function parseHolderOutput(text) {
  const sec = splitSections(String(text || ''))

  const apps = parseAppsCsv(sec.APPS)
  const gpuIndexByUuid = parseGpusCsv(sec.GPUS)

  const cmdlines = new Map()
  let curPid = null
  let buf = []
  const flush = () => {
    if (curPid != null) cmdlines.set(curPid, buf.join('\n').trim())
    curPid = null
    buf = []
  }
  for (const line of (sec.CMDLINES || '').split('\n')) {
    const m = line.match(/^===PID\s+(\d+)\s*$/)
    if (m) { flush(); curPid = Number(m[1]); continue }
    // nvidia-smi prints [N/A] for a pid it cannot see; that marker still ends the previous entry.
    if (line.startsWith('===PID')) { flush(); continue }
    if (curPid != null) buf.push(line)
  }
  flush()

  const parseJson = (s) => {
    try { return s ? JSON.parse(s) : null } catch (_) { return null }
  }

  return {
    apps,
    gpuIndexByUuid,
    cmdlines,
    ollamaPs: parseJson(sec.OLLAMA),
    lmstudio: parseJson(sec.LMSTUDIO),
  }
}

function baseName(p) {
  if (!p || typeof p !== 'string') return null
  const parts = p.split(/[\\/]/)
  const last = parts[parts.length - 1]
  return last || null
}

function toInt(v) {
  if (v == null) return null
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? n : null
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Handles `--flag value`, `--flag=value` and a quoted value (paths with spaces).
function flagValue(cmdline, flags) {
  for (const flag of flags) {
    const re = new RegExp(`(?:^|\\s)${escapeRe(flag)}(?:=|\\s+)("([^"]*)"|'([^']*)'|(\\S+))`)
    const m = re.exec(cmdline)
    if (m) {
      if (m[2] != null) return m[2]
      if (m[3] != null) return m[3]
      if (m[4] != null) return m[4]
    }
  }
  return null
}

function classify(cmdline, processName) {
  const cmd = String(cmdline || '')
  // The program is named from the command, not from where its model file lives: a llama-server
  // loading a file out of ~/.ollama or ~/.lmstudio is still llama.cpp.
  const modelPath = flagValue(cmd, ['-m', '--model'])
  const lower = (modelPath ? cmd.replace(modelPath, '') : cmd).toLowerCase()

  if (/\bollama\b/.test(lower)) {
    return {
      program: 'Ollama',
      kind: 'llm',
      port: 11434,
      modelArg: flagValue(cmd, ['--model']),
      ctxArg: flagValue(cmd, ['--ctx-size']),
    }
  }
  if (/lmstudio|lm-studio|lm studio/.test(lower)) {
    return { program: 'LM Studio', kind: 'llm', port: 1234, modelArg: null, ctxArg: null }
  }
  if (/llama-server|llama_cpp|llama\.cpp|llamacpp|llama-cli/.test(lower)) {
    return {
      program: 'llama.cpp',
      kind: 'llm',
      port: Number(flagValue(cmd, ['--port'])) || 8080,
      modelArg: flagValue(cmd, ['-m', '--model']),
      ctxArg: flagValue(cmd, ['-c', '--ctx-size']),
    }
  }
  if (/comfy/.test(lower) && /main\.py/.test(lower)) {
    return {
      program: 'ComfyUI',
      kind: 'sd',
      port: Number(flagValue(cmd, ['--port'])) || 8188,
      modelArg: null,
      ctxArg: null,
    }
  }
  if (/launch\.py|webui\.py|webui-user/.test(lower)) {
    return {
      program: 'SD WebUI',
      kind: 'sd',
      port: Number(flagValue(cmd, ['--port'])) || 7860,
      modelArg: null,
      ctxArg: null,
    }
  }
  return {
    program: baseName(processName) || 'unknown',
    kind: 'other',
    port: null,
    modelArg: null,
    ctxArg: null,
  }
}

function fmtNodeModelName(value) {
  if (!value || typeof value !== 'string') return null
  const name = (baseName(value) || '').replace(/\.(safetensors|gguf|ckpt|pt|sft)$/i, '')
  return name || null
}

function sdModelName(value) {
  if (!value || typeof value !== 'string') return null
  const name = (baseName(value) || '')
    .replace(/\s*\[[^\]]*\]\s*$/, '')
    .replace(/\.(safetensors|gguf|ckpt|pt|sft)$/i, '')
  return name || null
}

function comfyModelName(history) {
  if (!history || typeof history !== 'object') return null
  const ids = Object.keys(history)
  if (!ids.length) return null
  const entry = history[ids[0]]
  const nodes = entry && entry.prompt && entry.prompt[2]
  if (!nodes || typeof nodes !== 'object') return null
  const list = Object.values(nodes)
  const unet = list.find(n => n && n.inputs && typeof n.inputs.unet_name === 'string')
  if (unet) return fmtNodeModelName(unet.inputs.unet_name)
  const ckpt = list.find(n => n && n.inputs && typeof n.inputs.ckpt_name === 'string')
  if (ckpt) return fmtNodeModelName(ckpt.inputs.ckpt_name)
  return null
}

// Highest usedBytes per GPU index; a tie goes to the lower pid so the choice is stable.
function pickTop(apps, gpuIndexByUuid) {
  const top = new Map()
  for (const app of apps) {
    const idx = gpuIndexByUuid.get(app.gpuUuid)
    if (idx == null) continue
    const cur = top.get(idx)
    if (!cur) { top.set(idx, app); continue }
    const a = app.usedBytes == null ? -1 : app.usedBytes
    const b = cur.usedBytes == null ? -1 : cur.usedBytes
    if (a > b || (a === b && app.pid < cur.pid)) top.set(idx, app)
  }
  return top
}

function buildHolder(app, cls, probe, ollamaPs, lmstudio) {
  const holder = {
    program: cls.program,
    kind: cls.kind,
    pid: app.pid,
    name: null,
    ctx: null,
    vram: app.usedBytes == null ? null : app.usedBytes,
  }

  if (cls.kind === 'llm') {
    if (cls.program === 'Ollama') {
      const models = ollamaPs && Array.isArray(ollamaPs.models) ? ollamaPs.models : []
      // /api/ps lists every loaded model but not which process holds which. With exactly one
      // loaded the answer is certain; with several, naming one would be a guess.
      const best = models.length === 1 && models[0] && typeof models[0] === 'object' ? models[0] : null
      if (best) {
        holder.name = best.name || baseName(cls.modelArg)
        holder.ctx = best.context_length != null ? Number(best.context_length) : toInt(cls.ctxArg)
      } else {
        holder.name = baseName(cls.modelArg)
        holder.ctx = toInt(cls.ctxArg)
      }
    } else if (cls.program === 'LM Studio') {
      const models = lmstudio && Array.isArray(lmstudio.models) ? lmstudio.models : []
      const loadedAll = models.filter(m => m && Array.isArray(m.loaded_instances) && m.loaded_instances.length > 0)
      // Same rule as Ollama: one loaded model is certain, several cannot be told apart per process.
      const loaded = loadedAll.length === 1 ? loadedAll[0] : null
      if (loaded) {
        holder.name = loaded.display_name || loaded.key || null
        const inst = loaded.loaded_instances[0]
        const cfg = inst && inst.config
        holder.ctx = cfg && cfg.context_length != null ? Number(cfg.context_length) : null
      }
    } else {
      const props = probe.props || null
      holder.name = cls.modelArg ? baseName(cls.modelArg) : baseName(props && props.model_path)
      holder.ctx = toInt(cls.ctxArg)
      if (holder.ctx == null) {
        const dgs = props && props.default_generation_settings
        holder.ctx = dgs && dgs.n_ctx != null ? Number(dgs.n_ctx) : null
      }
    }
  } else if (cls.kind === 'sd') {
    if (cls.program === 'ComfyUI') {
      holder.name = comfyModelName(probe.comfy)
    } else if (cls.program === 'SD WebUI') {
      holder.name = sdModelName(probe.sdwebui && probe.sdwebui.sd_model_checkpoint)
    }
  }

  return holder
}

function buildHolders(top, gpuCount, ctxInfo) {
  const out = new Array(Math.max(0, gpuCount || 0)).fill(null)
  const classifyByPid = (ctxInfo && ctxInfo.classifyByPid) || new Map()
  const probesByPid = (ctxInfo && ctxInfo.probesByPid) || new Map()
  for (let i = 0; i < out.length; i++) {
    const app = top.get(i)
    if (!app) continue
    const cls = classifyByPid.get(app.pid) || classify('', app.processName)
    const probe = probesByPid.get(app.pid) || {}
    out[i] = buildHolder(app, cls, probe, ctxInfo && ctxInfo.ollamaPs, ctxInfo && ctxInfo.lmstudio)
  }
  return out
}

function safeJson(text) {
  try { return JSON.parse(text) } catch (_) { return null }
}

function runProbe(run, store, pid, key, cmd) {
  return run(cmd)
    .then(text => {
      const v = safeJson(text)
      if (v != null) store.get(pid)[key] = v
    })
    .catch(() => {})
}

function httpProbe(httpGet, store, pid, key, port, path) {
  return httpGet(port, path)
    .then(text => {
      const v = safeJson(text)
      if (v != null) store.get(pid)[key] = v
    })
    .catch(() => {})
}

function execFileText(execFileFn, file, args) {
  return new Promise((resolve, reject) => {
    execFileFn(file, args, { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err)
      resolve(stdout)
    })
  })
}

async function collectLinux(exec) {
  let parsed
  try {
    parsed = parseHolderOutput(await exec(HOLDER_CMD))
  } catch (_) {
    return []
  }

  const gpuCount = parsed.gpuIndexByUuid.size
  const top = pickTop(parsed.apps, parsed.gpuIndexByUuid)
  if (!top.size) return new Array(gpuCount).fill(null)

  const classifyByPid = new Map()
  const probesByPid = new Map()
  const jobs = []

  for (const app of top.values()) probesByPid.set(app.pid, {})

  for (const app of top.values()) {
    // One process often tops several GPUs (a llama-server split across five cards). Its answer is
    // stored per pid, so asking once is enough; asking per GPU was five identical round trips.
    if (classifyByPid.has(app.pid)) continue
    const cls = classify(parsed.cmdlines.get(app.pid) || '', app.processName)
    classifyByPid.set(app.pid, cls)
    if (cls.kind === 'llm' && cls.program === 'llama.cpp' && isPort(cls.port)) {
      jobs.push(runProbe(exec, probesByPid, app.pid, 'props', probeCommand('llamacpp', cls.port)))
    } else if (cls.kind === 'sd' && cls.program === 'ComfyUI' && isPort(cls.port)) {
      jobs.push(runProbe(exec, probesByPid, app.pid, 'comfy', probeCommand('comfy', cls.port)))
    } else if (cls.kind === 'sd' && cls.program === 'SD WebUI' && isPort(cls.port)) {
      jobs.push(runProbe(exec, probesByPid, app.pid, 'sdwebui', probeCommand('sdwebui', cls.port)))
    }
  }

  await Promise.all(jobs)

  return buildHolders(top, gpuCount, {
    classifyByPid,
    probesByPid,
    ollamaPs: parsed.ollamaPs,
    lmstudio: parsed.lmstudio,
  })
}

async function collectWindows({ shell, execFile, httpGet }) {
  let appsOut
  let gpusOut
  try {
    const results = await Promise.all([
      execFileText(execFile, 'nvidia-smi', [
        '--query-compute-apps=pid,process_name,used_memory,gpu_uuid',
        '--format=csv,noheader,nounits',
      ]),
      execFileText(execFile, 'nvidia-smi', [
        '--query-gpu=index,uuid',
        '--format=csv,noheader',
      ]),
    ])
    appsOut = results[0]
    gpusOut = results[1]
  } catch (_) {
    return []
  }

  // Only after nvidia-smi succeeds: the caller's own sample is done, so the shell has no request
  // in flight and this cannot collide with the next tick's sample.
  let memRes = null
  try {
    memRes = await shell.request('GPUMEM')
  } catch (_) {
    memRes = null
  }

  const apps = parseAppsCsv(appsOut)
  const gpuIndexByUuid = parseGpusCsv(gpusOut)
  const gpuCount = gpuIndexByUuid.size

  const memByPid = new Map()
  const memList = memRes && Array.isArray(memRes.mem) ? memRes.mem : []
  for (const m of memList) {
    const pid = Number(m && m.pid)
    if (Number.isInteger(pid)) memByPid.set(pid, Number(m.bytes) || 0)
  }

  const cmdObj = (memRes && memRes.cmd) || {}
  const cmdlines = new Map()
  for (const key of Object.keys(cmdObj)) {
    const pid = Number(key)
    if (Number.isInteger(pid)) cmdlines.set(pid, String(cmdObj[key] || ''))
  }

  for (const app of apps) {
    // WDDM reports [N/A] here, so take the bytes the per-process counters measured instead.
    app.usedBytes = memByPid.has(app.pid) ? memByPid.get(app.pid) : null
  }

  const top = pickTop(apps, gpuIndexByUuid)
  if (!top.size) return new Array(gpuCount).fill(null)

  const classifyByPid = new Map()
  const probesByPid = new Map()
  const jobs = []
  let wantOllama = false
  let wantLmStudio = false

  for (const app of top.values()) probesByPid.set(app.pid, {})

  for (const app of top.values()) {
    const cls = classify(cmdlines.get(app.pid) || '', app.processName)
    classifyByPid.set(app.pid, cls)
    if (cls.program === 'Ollama') wantOllama = true
    if (cls.program === 'LM Studio') wantLmStudio = true
    if (cls.kind === 'llm' && cls.program === 'llama.cpp' && isPort(cls.port)) {
      jobs.push(httpProbe(httpGet, probesByPid, app.pid, 'props', cls.port, '/props'))
    } else if (cls.kind === 'sd' && cls.program === 'ComfyUI' && isPort(cls.port)) {
      jobs.push(httpProbe(httpGet, probesByPid, app.pid, 'comfy', cls.port, '/history?max_items=1'))
    } else if (cls.kind === 'sd' && cls.program === 'SD WebUI' && isPort(cls.port)) {
      jobs.push(httpProbe(httpGet, probesByPid, app.pid, 'sdwebui', cls.port, '/sdapi/v1/options'))
    }
  }

  let ollamaPs = null
  let lmstudio = null
  if (wantOllama) {
    jobs.push(httpGet(11434, '/api/ps').then(text => { ollamaPs = safeJson(text) }).catch(() => {}))
  }
  if (wantLmStudio) {
    jobs.push(httpGet(1234, '/api/v1/models').then(text => { lmstudio = safeJson(text) }).catch(() => {}))
  }

  await Promise.all(jobs)

  return buildHolders(top, gpuCount, { classifyByPid, probesByPid, ollamaPs, lmstudio })
}

module.exports = {
  HOLDER_CMD, probeCommand, isPort, parseHolderOutput, classify, pickTop, buildHolders,
  collectLinux, collectWindows, fmtNodeModelName,
}
