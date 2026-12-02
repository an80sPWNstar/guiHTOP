// Per-host ring buffers feeding DashGraph — one push per tick, tolerant of a
// payload missing whole sections (a host still connecting, an errored tick).

const DashHistory = (() => {
  const HIST = 120
  const store = new Map()

  function series() {
    return new Array(HIST).fill(0)
  }

  function push(arr, v) {
    arr.push(v)
    arr.shift()
  }

  function makeEntry() {
    return { cpu: series(), mem: series(), rx: series(), tx: series(), gpu: series(), drives: {} }
  }

  function get(hostLabel) {
    let entry = store.get(hostLabel)
    if (!entry) {
      entry = makeEntry()
      store.set(hostLabel, entry)
    }
    return entry
  }

  function meanUtil(gpus) {
    if (!gpus || gpus.length === 0) return 0
    let sum = 0
    let n = 0
    for (const g of gpus) {
      if (g && g.util != null) {
        sum += g.util
        n++
      }
    }
    return n ? sum / n : 0
  }

  function sumNet(network, key) {
    if (!network) return 0
    let sum = 0
    for (const iface of network) {
      if (iface && iface[key] != null) sum += iface[key]
    }
    return sum
  }

  function pushHost(hostLabel, payload) {
    const entry = get(hostLabel)
    const cpu = payload && payload.cpu
    const mem = payload && payload.memory
    const network = payload && payload.network
    const disks = (payload && payload.disks) || []

    push(entry.cpu, (cpu && cpu.usage) || 0)
    push(entry.mem, (mem && mem.percent) || 0)
    push(entry.rx, sumNet(network, 'rxBps'))
    push(entry.tx, sumNet(network, 'txBps'))
    push(entry.gpu, meanUtil(payload && payload.gpus))

    for (const d of disks) {
      if (!d || !d.name) continue
      if (!entry.drives[d.name]) entry.drives[d.name] = { r: series(), w: series() }
      push(entry.drives[d.name].r, d.readBps || 0)
      push(entry.drives[d.name].w, d.writeBps || 0)
    }
  }

  function forget(hostLabel) {
    store.delete(hostLabel)
  }

  return { push: pushHost, get, forget }
})()
