# guiHTOP — Framework Plan

> **Goal:** Build guiHTOP — an Electron desktop app that monitors Linux system resources (CPU, memory, disk, network, processes) locally and over SSH, reusing guiTOP's architecture, SSH transport, host manager, IPC layer, and visual theming.

**Architecture:** Clone guiTOP's core shell (Electron + ssh2 + host manager + IPC + renderer structure). Swap the data layer from `nvidia-smi` GPU polling to `/proc` filesystem polling for CPU/memory/disk/network/processes. Replace GPU card widgets with system-metric cards. The SSH transport, host config, password encryption, fingerprint verification, tab system, process table, skin system, and theming are inherited with zero or minimal changes.

**Tech Stack:** Electron 31.x + ssh2 + plain HTML/CSS/JS (same as guiTOP). No new dependencies.

---

## Reuse / Modify / New / Remove Map

### REUSED AS-IS (copy verbatim from guiTOP)
| File | Why |
|------|-----|
| `src/collectors/ssh.js` | SSH transport: execRemote, testConnect, fingerprint — identical needs |
| `src/config/hosts.js` | Host validation, persistence, known_hosts management — identical |
| `styles/main.css` | Obsidian Glass theme, fonts, tokens, modal styles — adapt card styles later |
| `assets/fonts/**` | DSEG7, Orbitron, Rajdhani, Share Tech Mono — all reused |

### MODIFIED (copy then adjust)
| File | Changes |
|------|---------|
| `package.json` | Rename to `guihtop`, update description, appId, productName |
| `preload.js` | Rename `window.guiTOP` → `window.guiHTOP`, channel `gpu-data` → `sys-data`. Keep `onClaudeUsage`, `onClaudeSwap` if you want Claude strips; otherwise drop. |
| `main.js` | Swap GPU collector → Linux sys collector. Rename IPC channels. Drop Claude/Swap collectors (or keep if desired). Dev endpoints: update skin names. |
| `renderer/index.html` | Swap GPU widget scripts → sys widget scripts. Tabs: Single/Multi stay. |
| `renderer/renderer.js` | `renderGpuCards` → `renderSysCards`. Data shape changes. Process table stays (enhanced). Skin names update. |
| `src/collectors/service.js` | Swap `pollLocal`/`pollRemote` to use Linux sys commands instead of nvidia-smi. New data contract. |

### NEW
| File | Purpose |
|------|---------|
| `src/collectors/linux-cmds.js` | Fixed-string commands for /proc polling — replaces `nvidia-smi.js` |
| `src/collectors/linux-parse.js` | Parse /proc output → structured metrics — replaces GPU parse |
| `src/collectors/mock.js` | Synthetic CPU/mem/disk/net data — replaces GPU mock |
| `renderer/widgets/sys-card.js` | System metrics card (CPU gauge + memory bar + disk/network) — replaces `gpu-card.js` |
| `renderer/widgets/sys-card-bars.js` | Bar-based system metrics skin — replaces `gpu-card-bars.js` |
| `renderer/widgets/sys-card-corvette.js` | C4 Corvette system metrics skin — replaces `gpu-card-corvette.js` |
| `CLAUDE.md` | Project rules for guiHTOP (adapted from guiTOP's CLAUDE.md) |
| `status.md` | Session handoff tracking |
| `guiHTOP-framework-plan.md` | This file |

### REMOVED (guiTOP GPU-specific)
| File | Reason |
|------|--------|
| `src/collectors/nvidia-smi.js` | GPU-specific — replaced by linux-cmds.js |
| `src/collectors/parse.js` | GPU CSV parsing — replaced by linux-parse.js |
| `src/collectors/win-gpu-mem.js` | Windows WDDM VRAM workaround — N/A |
| `src/collectors/win-proc-stats.js` | Windows Get-Process sampler — N/A for Linux-only monitoring |
| `src/collectors/claude-usage.js` | Claude Code token usage — scans transcript JSONL files |
| `src/collectors/claude-swap.js` | Claude swap account usage — polls cswap CLI |
| `renderer/widgets/gpu-card.js` | GPU gauge widgets — replaced by sys-card.js |
| `renderer/widgets/gpu-card-bars.js` | GPU bar widgets — replaced by sys-card-bars.js |
| `renderer/widgets/gpu-card-corvette.js` | GPU Corvette skin — replaced by sys-card-corvette.js |
| `renderer/widgets/claude-usage-strip.js` | Claude usage strip widget |

---

## Data Contract

Per poll, per host — pushed from main → renderer via `sys-data` IPC channel:

```js
{
  host: "llm-server",
  ok: true,
  error: null,
  ts: 1750000000000,              // epoch ms

  system: {
    hostname: "llm-server",
    uptime: 123456,               // seconds
    loadAvg: [0.45, 0.32, 0.28], // 1min, 5min, 15min
  },

  cpu: {
    model: "Intel(R) Xeon(R) CPU E5-2690 v4 @ 2.60GHz",
    physicalCores: 14,
    logicalCores: 28,
    usage: 45.2,                  // overall % (0-100)
    perCore: [30.1, 45.0, 60.2, ...], // per-logical-core usage %
    freq: 2600,                   // current MHz (from /proc/cpuinfo or sysfs, null if unavailable)
    temp: 52,                     // package temp °C (null if no thermal zone)
  },

  memory: {
    total: 65872724,              // KB
    used: 42134528,
    free: 8234560,
    buffers: 1234567,
    cached: 14276543,
    available: 21567890,
    percent: 64.0,
  },

  swap: {
    total: 8388608,               // KB
    used: 1048576,
    free: 7340032,
    percent: 12.5,
  },

  disks: [
    {
      name: "sda",
      readBytes: 12345678,        // cumulative (delta computed in renderer or service)
      writeBytes: 8765432,
      readOps: 500,
      writeOps: 300,
      util: 15.2,                 // utilization % from /proc/diskstats field 13
    },
  ],

  network: [
    {
      name: "eth0",
      rxBytes: 1234567890,        // cumulative (delta for rate)
      txBytes: 987654321,
      rxPkts: 500000,
      txPkts: 300000,
    },
  ],

  processes: [                    // top N by CPU or mem (configurable, default 50)
    {
      pid: 1234,
      user: "dev",
      cpuPercent: 12.5,
      memPercent: 3.2,
      memBytes: 2113929216,       // RSS in bytes
      state: "S",                 // R/S/D/Z/T/etc.
      priority: 20,
      nice: 0,
      vsz: 8589934592,            // virtual memory bytes
      rss: 2113929216,            // resident set bytes
      elapsedSecs: 86400,         // process uptime
      command: "python3 /app/server.py",
      threads: 4,
    },
  ],
}
```

### How `/proc` data is collected remotely

Three fixed-string commands, identical to guiTOP's approach (no shell injection):

```
# 1. System metrics in one shot:
cat /proc/stat /proc/meminfo /proc/loadavg /proc/uptime /proc/diskstats /proc/net/dev 2>/dev/null

# 2. CPU info (model + core count — run once, cache on service start):
grep -E '^(model name|cpu cores|siblings|processor)' /proc/cpuinfo 2>/dev/null; \
cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo 0; \
cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo 0

# 3. Process list (top 50 by CPU):
ps -eo pid=,user:32=,pcpu=,pmem=,rss=,stat=,pri=,ni=,vsz=,rss=,etime=,nlwp=,comm= \
  --sort=-pcpu --no-headers | head -50
```

---

## Implementation Tasks

### Phase 1: Scaffold (copy + strip)

#### Task 1: Create guiHTOP directory, copy reusable files
**Files:**
- Create: `<path-to-guiHTOP>\` directory
- Copy: `guiTOP/package.json` → `guiHTOP/package.json` (edit name/description/appId)
- Copy: `guiTOP/preload.js` → `guiHTOP/preload.js` (rename guiTOP→guiHTOP, gpu-data→sys-data)
- Copy: `guiTOP/main.js` → `guiHTOP/main.js` (will be edited later)
- Copy: `guiTOP/src/config/hosts.js` → `guiHTOP/src/config/hosts.js` (verbatim)
- Copy: `guiTOP/src/collectors/ssh.js` → `guiHTOP/src/collectors/ssh.js` (verbatim)
- Copy: `guiTOP/styles/main.css` → `guiHTOP/styles/main.css` (verbatim)
- Copy: `guiTOP/assets/` → `guiHTOP/assets/` (verbatim)
- Copy: `guiTOP/renderer/index.html` → `guiHTOP/renderer/index.html`
- Copy: `guiTOP/renderer/renderer.js` → `guiHTOP/renderer/renderer.js`

#### Task 2: Strip GPU-specific modules from copies
- Delete `guiHTOP/src/collectors/nvidia-smi.js`, `parse.js`, `win-gpu-mem.js`, `win-proc-stats.js`
- Delete `guiHTOP/renderer/widgets/gpu-card*.js`
- Delete `guiHTOP/src/collectors/claude-usage.js`, `claude-swap.js` (or keep if you want Claude strips)

#### Task 3: Edit package.json for guiHTOP
```json
{
  "name": "guihtop",
  "version": "0.1.0",
  "description": "guiHTOP — a desktop GUI for Linux system monitoring (local + multi-host over SSH)",
  "main": "main.js",
  "scripts": {
    "start": "electron .",
    "dev": "electron . --dev",
    "build": "electron-builder --win",
    "build:dir": "electron-builder --win --dir"
  },
  "devDependencies": {
    "electron": "^31.7.7",
    "electron-builder": "^25.1.8"
  },
  "dependencies": {
    "ssh2": "^1.16.0"
  },
  "build": {
    "appId": "com.guihtop.app",
    "productName": "guiHTOP",
    "files": [
      "main.js", "preload.js", "src/**/*", "renderer/**/*", "styles/**/*", "assets/**/*"
    ],
    "win": { "target": "nsis" },
    "nsis": {
      "oneClick": true, "perMachine": false,
      "allowElevation": false, "allowToChangeInstallationDirectory": false
    }
  }
}
```

### Phase 2: Data Layer

#### Task 4: Create linux-cmds.js — fixed command strings
Replace `src/collectors/nvidia-smi.js`.

```js
// Linux system monitoring command definitions.
// SECURITY: all strings are fixed and hard-coded. No dynamic input interpolation.

// One-shot: all core metrics in a single SSH exec (reduces round-trips)
const SYS_CMD = [
  'cat /proc/stat',
  '/proc/meminfo',
  '/proc/loadavg',
  '/proc/uptime',
  '/proc/diskstats',
  '/proc/net/dev',
  '2>/dev/null'
].join(' ')

// CPU info + freq + thermal (run once, cached)
const CPU_INFO_CMD = [
  "grep -E '^(model name|cpu cores|siblings|processor)' /proc/cpuinfo 2>/dev/null",
  "cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null || echo 0",
  "cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo 0"
].join('; ')

// Processes: top 50 by CPU, with full ps columns
const PROC_CMD = 'ps -eo pid=,user:32=,pcpu=,pmem=,rss=,stat=,pri=,ni=,vsz=,rss=,etime=,nlwp=,comm= --sort=-pcpu --no-headers | head -50'

module.exports = { SYS_CMD, CPU_INFO_CMD, PROC_CMD }
```

#### Task 5: Create linux-parse.js — parse /proc output
Replace `src/collectors/parse.js`. Functions:

```js
function num(s) { /* same as guiTOP: trim, [N/A] → null, parseFloat */ }

function parseSysOutput(stdout) {
  // Parse concatenated /proc/stat, /proc/meminfo, /proc/loadavg, /proc/uptime,
  // /proc/diskstats, /proc/net/dev and return structured { cpu, memory, swap, loadAvg, uptime, disks, network }
}

function parseCpuInfo(stdout) {
  // Parse CPU model, core counts, freq, temp → { model, physicalCores, logicalCores, freq, temp }
}

function parseProcesses(stdout) {
  // Parse `ps -eo` output → array of process objects matching data contract
}

function parsePs(text) {
  // Same as guiTOP's parsePs — kept for backward compat if needed
}

module.exports = { parseSysOutput, parseCpuInfo, parseProcesses, parsePs }
```

**Parse details:**
- `/proc/stat`: first line `cpu` = aggregate. Lines `cpu0`..`cpuN` are per-core. Fields: user, nice, system, idle, iowait, irq, softirq, steal. Compute usage as `100 - (idle / total * 100)`.
- `/proc/meminfo`: key-value `MemTotal`, `MemFree`, `Buffers`, `Cached`, `MemAvailable`, `SwapTotal`, `SwapFree`, `SwapCached`. Values in KB.
- `/proc/loadavg`: space-separated `1min 5min 15min running/total lastPID`.
- `/proc/uptime`: space-separated `uptime_seconds idle_seconds`.
- `/proc/diskstats`: fields 3=device, 6=sectorsRead, 10=sectorsWritten, 4=readsCompleted, 8=writesCompleted, 13=ioTicks. Filter devices: sd*, nvme*, vd*, xvd*. Skip partitions (no digit suffix on sd*).
- `/proc/net/dev`: skip header lines. Fields: name, rxBytes, rxPkts, rxErrs, rxDrop, ..., txBytes, txPkts, .... Filter lo.
- `ps` output: fixed column width parsing with regex `\s+` split. `etime` format: `[[DD-]HH:]MM:SS` or `MM:SS` for <1hr. `comm`: truncated to 15 chars by ps — acceptable.

#### Task 6: Create mock.js — synthetic system data
Replace `src/collectors/mock.js`.

```js
// Synthetic Linux system data — same shape, for dev without SSH targets.
function fetch() {
  return {
    system: { hostname: 'mock-host', uptime: 123456, loadAvg: [0.5, 0.3, 0.2] },
    cpu: { model: 'Mock CPU @ 3.00GHz', physicalCores: 4, logicalCores: 8,
           usage: randomBetween(5, 90), perCore: Array(8).fill(0).map(() => randomBetween(0,100)),
           freq: 3000, temp: randomBetween(35, 75) },
    memory: { total: 16384000, used: randomBetween(2000, 12000)*1000,
              free: randomBetween(2000, 8000)*1000, buffers: 500000, cached: 3000000,
              available: randomBetween(4000, 10000)*1000,
              percent: randomBetween(15, 80) },
    swap: { total: 8388608, used: randomBetween(0, 4000)*1000,
            free: randomBetween(4000, 8388)*1000, percent: randomBetween(0, 50) },
    disks: [makeMockDisk('sda'), makeMockDisk('nvme0n1')],
    network: [makeMockNet('eth0'), makeMockNet('wlan0')],
    processes: Array(randomBetween(10, 30)).fill(0).map(makeMockProcess),
  }
}
```

#### Task 7: Rewrite service.js — per-host Linux polling
Modify `src/collectors/service.js`.

Key changes:
- Imports `{ SYS_CMD, CPU_INFO_CMD, PROC_CMD }` from `./linux-cmds`
- Imports `{ parseSysOutput, parseCpuInfo, parseProcesses }` from `./linux-parse`
- `pollLocal()`: uses `execFile` to run the commands locally (like nvidia-smi fetchLocal but with Linux commands)
- `pollRemote(hostConfig)`: execRemote all 3 commands (SYS_CMD, CPU_INFO_CMD cached after first poll, PROC_CMD)
- CPU info is fetched once per host connection and cached (doesn't change)
- Data shape matches the contract above
- Error isolation per host: same pattern as guiTOP — one host erroring never breaks others

### Phase 3: Renderer Widgets

#### Task 8: Create sys-card.js — system metrics card
Replace `renderer/widgets/gpu-card.js`.

Each card shows one host's system. Layout options:
- **Top row:** CPU utilization ring gauge (large, center), with load avg number display
- **Middle row:** Memory bar (used/total with %), Swap bar
- **Bottom row:** Disk I/O (top 2-3 devices with read/write rates), Network I/O (top interface with rx/tx rates)
- **Accent color:** Based on CPU utilization (green < 50, blue 50-85, amber > 85)
- **Compact mode** (Multi tab): smaller, fewer detail bars

Functions: `render(sysData, compact)`, `update(cardEl, sysData)`, `renderError(hostLabel, errorMsg)`

#### Task 9: Create sys-card-bars.js — bar skin
Replace `renderer/widgets/gpu-card-bars.js`.

Same bar-card layout as GPU bars but for system data:
- CPU bar (with per-core mini bars in compact? or just aggregate)
- Memory bar (used/total)
- Swap bar (if swap > 0)
- Load average triple-number display
- Uptime
- Compact mode: single bar per system, less detail

#### Task 10: Create sys-card-corvette.js — Corvette skin
Replace `renderer/widgets/gpu-card-corvette.js`.

Adapt the C4 Corvette dashboard metaphor:
- CPU = tachometer (wedge gauge showing utilization)
- Memory = fuel gauge (stacked segments)
- Temp = temperature gauge (stacked segments)
- Disk/Network = secondary gauges or compact readouts

#### Task 11: Enhance process-table.js
Modify `renderer/widgets/process-table.js`.

New columns matching the richer process data:
`PID | USER | CPU% | MEM% | RSS | STATE | TIME | COMMAND`

- Keep sortable headers (same pattern)
- Keep time formatting
- Keep escaping
- RSS formatted: MB for <1GB, GB for ≥1GB
- STATE color-coded: R (green=running), S (white=sleeping), D (amber=disk), Z (red=zombie)

### Phase 4: Wire Everything Together

#### Task 12: Update preload.js
```js
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('guiHTOP', {
  onData: (cb) => ipcRenderer.on('sys-data', (_e, data) => cb(data)),
  onHostList: (cb) => ipcRenderer.on('host-list', (_e, hosts) => cb(hosts)),
  getHosts: () => ipcRenderer.invoke('get-hosts'),
  addHost: (config) => ipcRenderer.invoke('add-host', config),
  removeHost: (label) => ipcRenderer.invoke('remove-host', label),
  editHost: (label, config) => ipcRenderer.invoke('edit-host', label, config),
})
```

#### Task 13: Update main.js
- Rename all `guiTOP` → `guiHTOP`
- Swap `require('./src/collectors/service')` → uses new service.js (same export shape: `startHost`, `startAll`)
- IPC channel: `gpu-data` → `sys-data`
- Remove Claude usage/swap collectors (optional)
- Dev endpoints: update skin paths (`/skin/gauges|bars|corvette` → same names)
- Screenshot, tab, host, resize endpoints: stay the same

#### Task 14: Update renderer/index.html
- Replace GPU widget scripts: `gpu-card.js`, `gpu-card-bars.js`, `gpu-card-corvette.js` → `sys-card.js`, `sys-card-bars.js`, `sys-card-corvette.js`
- Keep `process-table.js`
- Remove Claude strip references (or keep if desired)
- Skin select options: "Bars", "Gauges", "Corvette" (same)
- Tab bar: "Single", "Multi" (same)

#### Task 15: Update renderer/renderer.js
- Rename `guiTOP` → `guiHTOP` in all API calls
- `renderGpuCards` → `renderSysCards`
- GPU-specific data references → system data references
- Skin module map: `GpuCard` → `SysCard`, `GpuCardBars` → `SysCardBars`, `GpuCardCorvette` → `SysCardCorvette`
- Process table: pass new columns, update `PROC_SORT_FIELDS`
- Remove Claude strip rendering (or keep)

### Phase 5: First Launch & Smoke Test

#### Task 16: Install dependencies & verify launch
```bash
cd <path-to-guiHTOP>
npm install
npx electron . --mock --dev
```
Expected: Window opens with mock system data, Single tab shows one mock host, Multi tab renders grid. Gauges update every 1s.

#### Task 17: Test local monitoring (on llm-server via WSL)
```bash
# From WSL or direct on Linux:
cd <path-to-guiHTOP>
npx electron . --dev
```
Expected: Local host auto-detected (Linux hostname), real /proc data flowing.

#### Task 18: Test SSH remote monitoring
Add a remote Linux host via Manage Hosts → Add Host.
Expected: Fingerprint verification flow works, data flows for remote host, error isolation works if host unreachable.

### Phase 6: Polish

#### Task 19: Visual review & color tuning
- CPU gauges: green/blue/amber gradient by load
- Memory bars: amber gradient by usage %
- Swap: red tint when used
- Disk/Network: neutral blue
- Temperature: green → amber → red gradient (same as GPU temp)
- Verify all three skins (Gauges, Bars, Corvette) render correctly in both Single and Multi tabs

#### Task 20: Process table polish
- Scrollable with sticky header
- Command column truncation with title tooltip
- State column with colored badges
- Verify column sort works for all columns

### Phase 7: Build & Package

#### Task 21: Configure electron-builder & build Windows exe
```bash
npm run build
```
Verify: `dist\guiHTOP Setup X.X.X.exe` created.

---

## Files Changed Summary

```
guiHTOP/
├── package.json              [MODIFIED: name/appId/description]
├── main.js                   [MODIFIED: sys collector, renamed channels]
├── preload.js                [MODIFIED: guiHTOP API, sys-data channel]
├── CLAUDE.md                 [NEW: project rules]
├── status.md                 [NEW: session handoff]
├── guiHTOP-framework-plan.md [NEW: this file]
├── src/
│   ├── collectors/
│   │   ├── ssh.js            [REUSED VERBATIM]
│   │   ├── linux-cmds.js     [NEW: replaces nvidia-smi.js]
│   │   ├── linux-parse.js    [NEW: replaces parse.js]
│   │   ├── service.js        [MODIFIED: Linux polling]
│   │   └── mock.js           [NEW: system mock data]
│   └── config/
│       └── hosts.js          [REUSED VERBATIM]
├── renderer/
│   ├── index.html            [MODIFIED: sys widgets]
│   ├── renderer.js           [MODIFIED: sys data routing]
│   └── widgets/
│       ├── sys-card.js       [NEW: replaces gpu-card.js]
│       ├── sys-card-bars.js  [NEW: replaces gpu-card-bars.js]
│       ├── sys-card-corvette.js [NEW: replaces gpu-card-corvette.js]
│       └── process-table.js  [MODIFIED: enhanced columns]
├── styles/
│   └── main.css              [REUSED VERBATIM initially, tweak later]
└── assets/
    └── fonts/                [REUSED VERBATIM]
```

## Design Decisions

1. **No new dependencies.** ssh2 is already the SSH transport. Everything else is vanilla Node.js (child_process for local exec, fs for /proc on local Linux). No Python, no C extensions.

2. **Same host manager.** guiTOP's host add/remove/reconnect with encrypted password storage and SSH fingerprint verification transfers directly. Zero changes needed to `hosts.js` and `ssh.js`.

3. **Same IPC pattern.** `contextBridge` with narrow API surface. Main pushes data; renderer subscribes. Channels renamed but pattern identical.

4. **Same skin system.** Gauges/Bars/Corvette skin switcher transfers directly. Only the card widgets change — the skin selection mechanism, localStorage persistence, and CSS class toggling stay.

5. **Local monitoring on Linux uses /proc reads directly.** On the local host (when guiHTOP runs on a Linux machine), it reads /proc files directly via fs.readFileSync rather than shelling out. On remote hosts, it executes the fixed-string commands over SSH. Both paths produce the same data shape.

6. **CPU info cached per host.** Model name, core count, and max frequency don't change — fetched once per connection, not every poll.

7. **Disk/Network show rates, not cumulative counters.** The service computes deltas between polls (bytes/sec, ops/sec) rather than passing raw cumulative counters to the renderer. This keeps the renderer stateless.

8. **Process list limited to top 50.** Full process list over SSH is expensive. Top 50 by CPU covers what htop users care about.

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| `/proc` format varies by kernel version | Parse defensively. Accept missing fields as null. Test on target kernels (llm-server runs Ubuntu, workstation's WSL is different kernel). |
| ssh2 connection pool exhaustion if many hosts | guiTOP already handles this: each host gets one connection per poll, connections close after each command. No persistent SSH sessions. |
| Process list too slow over high-latency SSH | `ps --no-headers` with `head -50` limits output. The three commands are run in parallel via Promise.all. |
| Thermal zone paths differ by hardware | Try multiple paths: `thermal_zone0`, `thermal_zone1`, `hwmon*/temp1_input`. First non-zero wins. |
| CPU frequency not available in VMs/containers | Graceful fallback to null. Card shows "N/A" for freq. |
