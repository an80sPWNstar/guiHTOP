# guiHTOP — htop+btop dashboard implementation spec

Visual spec: `mockups/htop-btop-mockup.html` (open it / read it — it is the approved design).
This document is the **contract**. Multiple agents build against it in parallel. Do not change
another file than the ones your task assigns you, and do not change any API defined here.

---

## 1. File ownership

| Owner | Files |
|---|---|
| A | `src/collectors/linux-parse.js` |
| B | `src/collectors/service.js`, `src/collectors/mock.js` |
| C | `styles/dash.css` (new) |
| D | `main.js`, `preload.js` |
| E | `renderer/widgets/dash-graph.js`, `renderer/widgets/dash-history.js` (new) |
| F | `renderer/widgets/dash-single.js` (new) |
| G | `renderer/widgets/dash-procs.js` (new) |
| H | `renderer/widgets/dash-multi.js` (new) |
| lead | `renderer/index.html`, `renderer/renderer.js`, `src/collectors/linux-cmds.js`, this spec |

`src/collectors/linux-cmds.js` is **already updated** (read it — it defines the commands, the
section markers, and the kill/renice command builders). Nobody but the lead edits it.

---

## 2. Data contract (per host, per tick)

`main` pushes this over IPC channel `sys-data`. Fields marked **NEW** are added this round;
everything else already exists and must keep its current shape.

```js
{
  host: "llm-server",
  ok: true, error: null, ts: 1750000000000,

  hostinfo: { os, kernel, arch, ip } | null,        // NEW — static, fetched once per host
                                                    //       null until the first fetch lands
  system: { hostname, uptime, loadAvg: [1, 5, 15] },
  cpu: { model, physicalCores, logicalCores, usage, perCore: [], freq, temp },
  memory: { total, used, free, buffers, cached, available, percent },   // bytes*: see note
  swap:   { total, used, free, percent },

  disks: [{
    name, readOps, readSectors, writeOps, writeSectors, ioTicks,
    readBps, writeBps,                              // NEW — bytes/sec, 0 on the first tick
    capTotal, capUsed, capPercent, mount,           // NEW — bytes; null when df had no row
  }],

  network: [{
    name, rxBytes, rxPkts, txBytes, txPkts,
    rxBps, txBps,                                   // NEW — bytes/sec, 0 on the first tick
  }],

  gpus: [{ index, name, util, memUsed, memTotal, temp }],  // NEW — [] when nvidia-smi absent.
                                                            // util/temp: percent / °C, may be null
                                                            // memUsed/memTotal: BYTES
  procStats: { total, running },                     // NEW — whole-system counts, not list length

  processes: [{
    pid, ppid,                                       // ppid NEW — 0 when unknown
    user, cpuPercent, memPercent, memBytes, state, priority, nice, vsz, rss,
    elapsedSecs, threads,
    name,                                            // NEW — basename of argv[0], or "[kworker/…]"
    args,                                            // NEW — everything after argv[0] ("" if none)
    command,                                         // full argv line (name + " " + args)
  }],
}
```

\* `memory.*` and `swap.*` stay in **kB** (that is what `/proc/meminfo` gives and what the
existing skins already render). Everything NEW is in **bytes**. Do not "fix" the memory units.

Error case is unchanged: `{ host, ok: false, error: "…", ts }` plus the zeroed defaults that
`service.js` already builds.

---

## 3. Main-process work

### A — `src/collectors/linux-parse.js`

`linux-cmds.js` `SYS_CMD` now emits these sections in this order:
`===STAT===`, `===MEMINFO===`, `===LOADAVG===`, `===UPTIME===`, `===DISKSTATS===`,
`===NETDEV===`, `===DF===`, `===GPU===`, `===PROCCOUNT===`.
`HOST_INFO_CMD` emits `===OSRELEASE===`, `===KERNEL===`, `===ARCH===`, `===IP===`.

Add and export:

- `parseDf(text)` → `{ [deviceName]: { capTotal, capUsed, capPercent, mount } }`
  Input rows are `df -B1 -P` lines filtered to `^/dev/`:
  `/dev/nvme0n1p2 982820396032 442127187968 490694148096 48% /`
  (filesystem, 1-blocks=bytes, used, available, capacity%, mount).
  Map the filesystem to its **base device**: strip `/dev/`, then
  `nvme0n1p2 → nvme0n1`, `mmcblk0p1 → mmcblk0`, `sda1 → sda` (also vd/xvd/hd),
  `md0 → md0`, `mapper/vg-root → mapper/vg-root` (leave anything unrecognised as-is).
  Multiple partitions of one device: sum `capTotal` and `capUsed`, recompute `capPercent`
  from the sums, keep the mount of the largest partition. Rows with a non-numeric size are skipped.

- `parseGpu(text)` → `[{ index, name, util, memUsed, memTotal, temp }]`
  Input is `nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu
  --format=csv,noheader,nounits`, one GPU per line, comma-space separated:
  `NVIDIA GeForce RTX 2080 SUPER, 12, 5640, 8192, 47`
  `memory.*` arrives in **MiB → convert to bytes** (`× 1024 × 1024`). `[N/A]` / `[Not Supported]`
  → `null` (the existing `num()` helper already handles `[n/a]`; extend it if needed).
  Empty or whitespace-only input → `[]`. Strip a leading `NVIDIA ` from the name.

- `parseHostInfo(text)` → `{ os, kernel, arch, ip }`
  `os` from os-release `PRETTY_NAME` (strip surrounding quotes), else `NAME` + `VERSION`,
  else `'Unknown'`. `ip` = first token of the `===IP===` section (`hostname -I` returns a
  space-separated list), `''` when empty. Never throw on a missing section.

- `parseProcCount(text)` → `{ total, running }` from the two-line `===PROCCOUNT===` section
  (line 1 = total, line 2 = running). Non-numeric → 0. `total` counts the `ps` process itself;
  subtract 1 when total > 0.

Also:
- `parsePsOutput` must handle the **new** `ps` column order:
  `pid ppid user pcpu pmem rss stat pri ni vsz etime nlwp args…`
  (`vsz` and `rss` are no longer duplicated; `comm` is replaced by `args`, which is last and
  contains spaces). Emit `ppid`, `name`, `args`, `command` per §2. `name` = basename of argv[0],
  except a bracketed kernel thread (`[kworker/0:1]`) which is kept verbatim.
- `DISK_NAME_RE` must also accept `md\d+`, `mmcblk\d+`, `hd[a-z]+` so RAID/SD-card devices appear.
- `parseSysOutput` returns the existing fields **plus** `dfMap` (from `parseDf`),
  `gpus` (from `parseGpu`) and `procStats` (from `parseProcCount`).

Keep the file's existing style: small pure functions, no dependencies, no throwing on malformed
input — return zeros/nulls/empty arrays instead. Every section is optional: a host without
`nvidia-smi`, without `df`, or with a truncated payload must still produce a valid object.

### B — `src/collectors/service.js` + `src/collectors/mock.js`

`service.js`:
- Fetch `HOST_INFO_CMD` **once per host** (first successful tick), cache it on `hostState`, and
  attach it as `payload.hostinfo` on every subsequent tick. Never let a host-info failure fail a
  tick — on error leave `hostinfo` null and retry on a later tick (at most once every ~60s).
- Compute rates from the previous tick's counters and the real elapsed time
  (`(curr - prev) / dtSeconds`), not from an assumed 1s interval:
  - disks: `readBps = (readSectors delta) * 512 / dt`, same for writes.
  - network: `rxBps`, `txBps` from byte deltas.
  - First tick, a counter reset (delta < 0), or a vanished device → `0`.
  - Match devices by `name` between ticks; a device that appears mid-run starts at 0.
- Merge `dfMap` into the matching `disks[]` entry by device name → `capTotal`, `capUsed`,
  `capPercent`, `mount`; `null` for all four when there is no df row.
- Pass through `gpus` (default `[]`) and `procStats` (default `{ total: 0, running: 0 }`).
- Local polling must also fetch host info — `fetchLocal()` in `linux-cmds.js` covers SYS/CPU/PROC
  only, so use `execLocal(HOST_INFO_CMD)` directly for the local case.
- Keep the existing error isolation, `stop()` handle, and the "defer first tick with
  `setImmediate`" behaviour exactly as they are.

`mock.js` — the dev path (`--mock`) is how the dashboard gets reviewed, so make it look like the
mockup, not like noise:
- Accept a host label: `fetch(hostLabel)` (keep `fetch()` working with a default). Derive a
  stable per-label profile so each host looks like a different machine across ticks: cpu model,
  core count (4/24/32), mem total, drive set, GPU set (**one profile must have zero GPUs** so the
  auto-hide path gets exercised), os/kernel/arch/ip.
- Keep per-label state between calls so values **walk** (small random step, clamped) instead of
  jumping: cpu usage, per-core, mem percent, net rates, disk rates, gpu util/temp. This is what
  makes the history graphs look real.
- Emit the full §2 contract including `hostinfo`, `procStats`, rates, capacities, and a process
  list with a **real ppid hierarchy** (an sshd → bash → llama-server chain, a couple of standalone
  daemons, one `Z` zombie, one `D` state) so the process tree and state badges are visible.
- `memory`/`swap` stay in kB; new fields in bytes.

### D — `main.js` + `preload.js`

Add process actions. `linux-cmds.js` already exports `killCommand(pid, signal)` and
`reniceCommand(pid, niceValue)`; each returns `{ cmd, argv: [file, args[]] }` and **throws** on
invalid input. Use `cmd` for SSH (`execRemote`) and `argv` with `execLocalArgv` for local hosts —
never build these strings yourself, never pass user input through a shell.

- `ipcMain.handle('kill-process', (e, label, pid, signal) => …)` →
  `{ ok: true }` | `{ ok: false, error }`.
- `ipcMain.handle('renice-process', (e, label, pid, niceValue) => …)` → same shape.
- Both: look the host up in `activeHosts` by label (unknown label → `{ ok:false, error }`),
  re-validate `pid`/`signal`/`niceValue` in main (never trust the renderer), and route
  local vs SSH the same way `startCollector` does — including the in-memory password and the
  known-host key, which `startCollector` already assembles; factor that credential assembly into
  one small helper rather than duplicating it.
- Errors from `kill`/`renice` (`Operation not permitted`, `No such process`) must come back as
  `{ ok: false, error }`, not crash the handler.
- `preload.js`: expose `killProcess(label, pid, signal)` and `reniceProcess(label, pid, niceValue)`
  on `window.guiHTOP`, in the same style as the existing methods. Keep the API narrow.
- Dev HTTP server (port 17590 since 0.3.0, was 17581): add `GET /skin/htop` support. The skin `<select>` handler already
  keys off `#skin-select`, so extend the existing skin branch's allow-list to include `htop`.
  Leave every other endpoint alone.

---

## 4. Renderer

Renderer files are plain browser scripts loaded with `<script src>` — **no** `require`, no ESM,
no imports. Each attaches exactly one global (`DashGraph`, `DashHistory`, `DashSingle`,
`DashProcs`, `DashMulti`) via `const X = (() => { … return {…} })()`. CSP is
`default-src 'self'` — no inline event handler attributes in generated HTML strings (attach
listeners with `addEventListener`), no external anything.

**Every value interpolated into HTML must be escaped.** Process command lines and host labels are
untrusted. Each widget file defines its own tiny local `esc()` (`String(s).replace` of
`& < > " '`) — do not rely on another file's helper.

**No `id` attributes inside dash widgets.** Two instances can exist at once (single + multi).
Query by class within the passed-in root element.

### E — `dash-graph.js` → global `DashGraph`

```js
DashGraph.HIST                          // 120
DashGraph.series(len = 120, fill = 0)   // → number[] prefilled
DashGraph.push(arr, v)                  // append + shift to keep length; returns v
DashGraph.draw(canvas, layers, opts)    // layers: [{ data, color }]
                                        // opts: { max } — value mapped to full height.
                                        //   max omitted/0 → auto from the data (nice-rounded,
                                        //   never 0). Percent graphs pass { max: 100 }.
DashGraph.autoMax(arrays)               // nice upper bound over several series
DashGraph.fmtBytes(bytes)               // 1536 → "1.5K", 3.2e9 → "3.0G", also T tier
DashGraph.fmtRate(bytesPerSec)          // → "42.1 MB/s" (B/s, KB/s, MB/s, GB/s)
DashGraph.fmtUptime(secs)               // → "14d 6h 22m"
DashGraph.fmtClock(secs)                // → "6:12:44" / "12:04"
DashGraph.pctColor(v)                   // >85 critical, >65 warning, else null (caller default)
```

`draw` must reproduce the mockup's look exactly (read `drawGraph` in the mockup): DPR-aware
backing store sized from `clientWidth/clientHeight`, bail out when either is 0, three horizontal
grid lines at 25/50/75%, per-layer vertical gradient fill (`color + '55'` → `color + '08'`) plus a
1.5px stroke on top. Layers draw in array order. A canvas whose element is hidden
(`clientWidth === 0`) must be skipped, not throw.

### `dash-history.js` → global `DashHistory`

Per-host ring buffers, 120 samples, filled with 0 at first sight of a host:

```js
DashHistory.push(hostLabel, payload)  // one sample per tick; tolerant of missing sections
DDashHistory.get(hostLabel)           // → see shape below (creates on demand)
DashHistory.forget(hostLabel)         // drop a removed host
```

Shape: `{ cpu: [], mem: [], rx: [], tx: [], gpu: [], drives: { [name]: { r: [], w: [] } } }`
— `cpu`/`mem`/`gpu` are percents (`gpu` = mean util across GPUs, empty array when no GPUs),
`rx`/`tx`/`drives.*` are **bytes/sec** (raw, not scaled — the graph auto-scales). Network
aggregates every interface. Drive buffers are created lazily per device name.

### F — `dash-single.js` → global `DashSingle`

```js
DashSingle.mount(root, handlers)   // build the static skeleton once, wire listeners
                                   // handlers: { onDrive(name) }
DashSingle.update(root, payload, hist, ui)   // ui: { activeDrive }
```

Renders, per the mockup: host strip (`os · kernel · arch · up · ip · sshd connected`), CPU card
(title `CPU · <model>`, `load a b c`, big percent, history graph, per-core meter grid), memory
card (history graph + mem/swap bars), GPU card (aggregate history + one row per GPU with util
bar, VRAM bar, temp — the whole card **hidden** when `payload.gpus` is empty), network card
(rx/tx history + legend + `▼ x ▲ y`), disk card (per-drive chips, R/W history for the active
drive, capacity bar), and it leaves the process panel to `DashProcs` (F does not render processes).

Rules:
- `mount` builds DOM once; `update` mutates text/width/height only. Rebuild the core grid only
  when the core count changes, and the GPU rows only when the GPU count or names change.
  A per-tick `innerHTML = …` of the whole card is not acceptable — it kills the graphs and
  the selection state.
- Core grid columns: `repeat(min(12, cores), 1fr)`.
- `ui.activeDrive` may be missing or name a vanished drive → fall back to the first drive; a host
  with no drives must not throw.
- Bar/temp colour thresholds exactly as the mockup: capacity >85 critical / >70 warning;
  core >85 critical / >65 warning; GPU temp >80 critical / >70 warning.
- Uptime comes from `payload.system.uptime` (seconds) via `DashGraph.fmtUptime`. `hostinfo` may
  be `null` — show `—` for those fields rather than blanking the strip.

### G — `dash-procs.js` → global `DashProcs`

```js
DashProcs.mount(root, handlers)   // handlers: { onKill(pid), onRenice(pid) }
DashProcs.update(root, payload, ui)
// ui: { filterText, selPid, tree, sort: { col, asc } } — DashProcs owns the toolbar state and
// writes it back into the same ui object, then calls handlers.onChange() if provided.
```

htop layer, per the mockup: title `Processes · N total · M running` (from `payload.procStats`),
filter input, `Tree` and `Threads` toggle buttons, selected-PID label, `renice` / `kill…` buttons
(disabled until a row is selected), and the table
`PID | USER | CPU% | MEM% | RSS | STATE | TIME | COMMAND` with sortable headers.

- **Tree mode**: build a forest from `ppid` and render depth prefixes (`└─ `, `├─ `, indent) like
  the mockup. Processes whose parent is not in the list are roots. Guard against cycles and
  self-parenting (`ppid === pid`) — no infinite recursion. Sorting inside tree mode orders
  siblings, it does not flatten the tree.
- **Flat mode** (Tree off) sorts the whole list. Default sort: CPU% descending. Clicking a header
  toggles direction, clicking a new header selects it descending first. Mark the active header
  with class `sorted` and a `▼`/`▲`.
- **Threads toggle**: off by default; when on, keep rows whose `threads > 1` visible as today —
  we do not fetch per-thread rows yet, so the button reflects state and is a no-op filter for now.
  Do not pretend to show threads that were never fetched.
- Filter: case-insensitive substring over `name + ' ' + args + ' ' + user`, applied before the
  tree build (a matching child keeps its ancestors as context rows, dimmed via class `ctx`).
- Row click selects (`ui.selPid`, row class `sel`) and enables the action buttons. Selection
  survives an update as long as the PID is still present.
- `kill…` must **confirm before firing**: replace the button pair with an inline
  `SIGTERM / SIGKILL / cancel` choice inside the toolbar (no `window.confirm`, no `alert` — modal
  dialogs freeze the Electron renderer). Renice offers `-5 / +5` the same way. Then call the
  handler. Show the result text in the selected-PID label slot (`sent SIGTERM to 1234` /
  the error string).
- CPU% colouring: `>100` class `hi-cpu`, `>50` class `md-cpu` (a threaded process legitimately
  exceeds 100%). RSS via `DashGraph.fmtBytes`, TIME via `DashGraph.fmtClock(elapsedSecs)`.
- Rebuild only `<tbody>` per tick; never re-create the toolbar (it holds focus + caret position of
  the filter input).

### H — `dash-multi.js` → global `DashMulti`

```js
DashMulti.update(container, hosts, dataByHost, histByHost, handlers)
// hosts: string[]; dataByHost/histByHost keyed by label; handlers: { onPick(label) }
```

One mini card per host in a `.multi-grid`, per the mockup: status dot (green ok / red error /
amber waiting), host name, `os · ip`, CPU%, CPU history graph, mem bar, footer with
`▼ rx ▲ tx`, `load`, core count, and `N× GPU x%` only when that host has GPUs. Clicking a card
calls `onPick(label)`. Rebuild cards only when the host list or a host's ok/error state changes;
otherwise mutate in place. A host with no data yet shows `--` placeholders, never `undefined`
or `NaN`.

### C — `styles/dash.css`

Port the mockup's `<style>` block into a project stylesheet.

- Every rule scoped under `.dash-root` (the dash wrapper the lead adds to `index.html`), so the
  existing bars/gauges/corvette skins are untouched. The multi grid is also inside a `.dash-root`.
- Do **not** restyle `body`, `.tab-bar`, `.tab-panel`, `.status-bar` or anything outside the dash.
- `styles/main.css` already defines `--bg-app`, `--bg-surface`, `--bg-card`, `--color-mem`,
  `--color-temp`, `--color-normal`, `--color-warning`, `--color-critical`, `--text-*`,
  `--border-*`, `--radius`, `--radius-sm`, `--gap`, `--shadow-card`. Reuse them.
  Add only what is missing, in a `.dash-root { … }` block: `--color-cpu: #4C9AFF`,
  `--color-net-rx: #00D4AA`, `--color-net-tx: #7EC8E3`, `--color-disk-r: #FFD60A`,
  `--color-disk-w: #FF9500`, `--mono`.
- Keep the mockup's class names and grid areas exactly (see the class list below) — the widget
  agents emit that markup. Drop `.badge-mock` and `.footnote`.
- The dash must survive a **narrow window** (min 320px): the mockup's fixed 2-column grid has to
  collapse to one column under ~760px, the process table needs `overflow-x: auto`, and the
  toolbar must wrap. Graph canvases keep a fixed height (`.graph { height: 52px }` as in the
  mockup, `.card-cpu .graph` taller) and stretch horizontally.
- Fonts: the app already loads Rajdhani/Share Tech Mono; numeric cells use the mono stack.

Shared class list (CSS and widgets must agree): `.dash-root`, `.host-strip`, `.os-logo`, `.dot`,
`.dash`, `.card`, `.card-cpu`, `.card-mem`, `.card-gpu`, `.card-net`, `.card-disk`, `.card-procs`,
`.card-head`, `.card-title`, `.card-val`, `.sub`, `.legend`, `.graph`, `.core-grid`, `.core`,
`.core .lbl`, `.core .fill`, `.bar-row`, `.lbl`, `.bar-track`, `.bar-fill`, `.num`, `.gpu-body`,
`.gpu-rows`, `.gpu-row`, `.gname`, `.gnum`, `.gpu-temp`, `.drive-chips`, `.chip`, `.chip.active`,
`.proc-toolbar`, `.proc-filter`, `.toggle-btn`, `.toggle-btn.on`, `.proc-actions`, `.act-btn`,
`.act-btn.kill`, `.act-btn.nice`, `table.procs`, `.procs th`, `.procs th.sorted`, `.procs tr.sel`,
`.procs tr.ctx`, `td.num`, `td.cmd`, `.tree`, `.args`, `.state`, `.state.R`, `.state.S`,
`.state.D`, `.state.Z`, `.state.T`, `.hi-cpu`, `.md-cpu`, `.multi-grid`, `.mini-card`,
`.mini-head`, `.status-dot`, `.status-dot.err`, `.status-dot.wait`, `.mini-name`, `.mini-os`,
`.mini-cpu`, `.mini-foot`, `.hidden`.

---

## 5. House rules (all agents)

- Plain JavaScript, no TypeScript, no new dependencies, no build step.
- Match the surrounding file's style: 2-space indent, no semicolons in `src/` and `renderer/`
  (the existing files omit them), `const`/`let`, arrow functions, `// ──` section banners.
- Comments explain **why**, not what. Keep files short and focused.
- Security: no shell interpolation, escape everything rendered, validate anything crossing IPC.
- Never `alert`/`confirm`/`prompt` in the renderer — it hard-freezes Electron.
- Do not touch files you do not own. Do not "fix" unrelated code you notice — report it instead.
- Verify before reporting done: `node --check <file>` on every file you wrote, plus
  `node -e "require('./<path>')"` for `src/` and `main.js`. Do not launch the app — the lead does
  that.
- Report back: files changed, exported API, anything in this spec you had to deviate from and why,
  and anything you noticed that another owner needs to fix.
