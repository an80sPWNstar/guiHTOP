# guiHTOP

## What This Is
A Windows desktop app that provides a GUI for Linux system monitoring (a "GUI for htop"). Shows
live CPU, memory, disk, network, and process stats as a **native dashboard** of custom widgets
(gauges, bars, corvette cards). Two tabs:
1. **Single** — one chosen machine's metrics.
2. **Multi** — a grid of multiple machines at once.

The window is **resizable**. A per-host **process table is available but hidden by default**,
revealed via a toggle.

There is also a **`phone` skin**: one compact card per monitored host, stacked in one column, with no tabs. It is the default in a browser window 640 px wide or less (see Web view). Tapping a card opens a detail page for that host.

This project is a sibling of **guiTOP**, sharing its Electron + ssh2
architecture, host manager, IPC layer, theming, and visual widgets.

## Tech Stack
- **Runtime:** Electron v43 (Chromium + Node.js)
- **Language:** JavaScript. Renderer is plain HTML/CSS/JS.
- **Main process:** `main.js` — creates the resizable BrowserWindow, owns the collector service, pushes data over IPC.
- **IPC bridge:** `preload.js` — `contextBridge` exposes a narrow `window.guiHTOP` API. `contextIsolation: true`, `nodeIntegration: false`.
- **Renderer:** `renderer/` — tabbed UI, system cards, process table.
- **Data source:** **`/proc` filesystem over SSH** (and locally for the host we run on). No agent software required on monitored Linux hosts — just an SSH server. SSH transport via `ssh2`.
- **Build target:** Windows `.exe` via electron-builder.

## Project Structure
```
guiHTOP/
├── package.json            # electron + ssh2 + electron-builder
├── main.js                 # Electron main — resizable BrowserWindow, owns collectors, IPC push
├── preload.js              # contextBridge: window.guiHTOP.{onData, listHosts, ...}
├── src/
|   ├── collectors/
│   │   ├── linux-cmds.js   # Fixed-string /proc commands (no shell injection)
│   │   ├── linux-parse.js  # Parse /proc output → structured metrics
│   │   ├── ssh.js          # ssh2 transport: one pooled connection per host, backoff, login budget
│   │   ├── ssh-stream.js   # One long-lived channel per host: shell loop printing framed samples
│   │   ├── remote-commands.js # Fixed remote command table: which stream, which are one-shot
│   │   ├── remote.js       # Dispatcher: stream entries to ssh-stream, the rest to pooled ssh
│   │   ├── service.js      # PER-HOST poll loop (default 1s, ticks never overlap), emits {host, cpu, mem, ...}
│   │   ├── mock.js         # Synthetic system data for dev without Linux hosts
│   │   ├── claude-usage.js # Polls cswap → session/week % (ported from guiTOP)
│   │   ├── claude-swap.js  # Polls cswap → per-account chips (ported from guiTOP)
│   │   └── gpu-holders.js  # Top VRAM holder per GPU: program badge, model file, ctx (skin "vram")
│   ├── config/
│   │   └── hosts.js        # Load + validate host list (hostname/ip/user/port)
│   └── web/
│       ├── web-server.js   # View-only LAN web server: static files, /events stream, /api lookups
│       ├── web-redact.js   # What a browser may see: no process arguments, no raw error text
│       └── win-firewall.js  # Windows firewall check + elevated "allow" rule for the web view
├── renderer/
│   ├── index.html          # Tabbed shell (Single | Multi), CSP-locked, Claude toggle
│   ├── renderer.js         # Subscribes to sys-data, routes to active tab, Claude strip
│   ├── web-bridge.js       # Defines window.guiHTOP in a browser (EventSource), refuses writes
│   └── widgets/
│       ├── sys-card.js     # System metrics: CPU gauge + load avg + memory/disk bars
│       ├── sys-card-bars.js# Bar-based skin: compact CPU/mem/swap rows
│       ├── sys-card-corvette.js # C4 Corvette dashboard
│       ├── process-table.js# Process table: PID|USER|CPU%|MEM%|RSS|STATE|TIME|COMMAND
│       ├── phone-cards.js  # Phone skin: one compact card per host (pure model() + DOM update())
│       ├── phone-detail.js # Phone skin: detail page for one host (pure model() + DOM update())
│       └── claude-usage-strip.js # Claude usage UI strip (ported from guiTOP)
├── styles/
│   ├── main.css            # Obsidian Glass theme + sys-card + Claude strip CSS
│   └── phone.css           # Phone skin styles
├── assets/
|   ├── icon.svg            # App mark (source of truth): ramp H over a per-core heat grid
|   ├── icon.ico            # 16/24/32/48/64/128/256, packed by design/rasterize-icon.js
|   ├── icon.png            # 256px, for non-Windows targets
|   ├── icons/              # icon-16..512.png, generated
│   └── fonts/              # DSEG, Orbitron, Rajdhani, Share Tech Mono
└── design/
    ├── gen-icon-svg.js     # Emits assets/icon.svg
    ├── rasterize-icon.js   # Electron renders the SVG; Node packs the .ico
    └── icon-mockups*.html  # Icon candidate sheets (design history)
```

## Architecture

### Local host on Windows
Windows has no `/proc`, so the `local: true` host is polled through **performance counters**:
`src/collectors/windows.js` keeps one long-lived `powershell.exe` (startup is ~700ms and a cold
CIM query takes seconds, so per-tick spawning cannot hold a 1s cadence) which answers one line of
JSON per request. It returns **raw** counters only — `Win32_PerfRawData_*`, ~10x cheaper than the
`PerfFormattedData` classes — and `src/collectors/windows-parse.js` does all the delta math,
producing the same per-host contract as the Linux collector. Warm cost ~370ms/sample on 48 threads.

Counter quirks that are easy to get wrong:
- `PercentProcessorTime` on `Win32_PerfRawData_PerfOS_Processor` is an **inverted** timer: the raw
  value accrues *idle* ticks, so busy% is `100 - delta/dt`. On the *process* class the same field is
  cumulative CPU used, so a threaded process legitimately exceeds 100%.
- `CreatingProcessID` on the process class is the ppid — that is what makes the tree work.
- PhysicalDisk instances are named `"<index> <letters>"` (`3 C:`, `0 C: E:`); capacity comes from
  `Win32_LogicalDisk` per letter and is summed per physical disk.

**Not available on Windows, and reported as such rather than faked:** load average (`loadAvg: null`
→ the dash prints `load —`), per-process owner and command line (a `GetOwner` call per process is
far too slow; `user` shows `—`), CPU temperature, and `renice` (Windows priority classes are not
nice values). Process state is `R`/`S` derived from whether the process used CPU this interval.
`kill` uses `taskkill` — SIGTERM omits `/F` and **fails for console processes**, which is surfaced
as "Windows cannot close this process gracefully — use SIGKILL".

`--wsl-local` switches back to reading WSL's `/proc` through `wsl.exe` (`VIA_WSL` in
`linux-cmds.js`), which labels the host ` (WSL)`. That reports the **WSL VM**, not Windows: its own
CPU accounting, memory slice, the ext4 VHD instead of C:, and the NAT adapter. Only `nvidia-smi`
reports true host GPUs either way.

### Remote transport
Before this change, each remote command opened a new SSH login, three per second per host. That
pattern hung a monitored host on 2026-10-02 when guiTOP did it (logind and dbus ran out). The rule:
one login per remote host per app run in steady state, never more than 6 login attempts per host
in any 10 minutes, and at most one stuck sampler process per host. The 10-minute count is cleared
when a host is edited or removed (`closeHost` resets it), so that is the one way to exceed 6.

- `ssh.js` (guiTOP's pooled transport, Windows-remote code removed): one connection per host,
  keyed `username@host:port`. Connect failures back off 2 s doubling to 60 s. Every command has a
  5 s timeout. `closeHost` runs only when a host is edited or removed.
- `ssh-stream.js` (guiTOP's, Windows script removed): one long-lived channel per host runs a shell
  loop that prints each stream command's output every second. Output is framed by `@@<nonce>`
  markers; a poll tick reads the latest sample. A `flock` lock stops a second loop starting while
  a command sits in D-state (hung GPU driver): the restarted loop prints `BUSY` and exits.
  Silence for 15 s restarts the sampler, backing off 2 s doubling to 300 s.
- `remote-commands.js`: the fixed command table. `sys` and `proc` stream; the rest are one-shots.
- `remote.js`: the dispatcher. Stream entries go to `ssh-stream.js`; everything else, including
  kill, renice and the VRAM-holder probe, goes to `ssh.js`.

The stream returns its latest sample, so a 1 s tick can read the same one twice. A repeated `sys`
text is dropped rather than published, since it would compute zero CPU and zero I/O.

Check it live: `curl http://127.0.0.1:17590/debug/remote`. On a remote host,
`journalctl -u ssh --since "10 min ago" | grep -c "Accepted"` should show one login per app start
and none after it (`Accepted password` or `Accepted publickey`, depending on how the host signs in).

guiHTOP has no Windows-remote transport and no agent transport, unlike guiTOP. It needs only an
SSH server on each monitored host.

### Web view
- **Off by default.** `--web` turns it on, and then `src/web/web-server.js` listens on `0.0.0.0:17592`. `--web-port=N` (1024-65535) picks another port. A port already in use is reported in the toolbar indicator, not thrown. The single switch is `WEB_ENABLED` in `main.js`.
- **View-only, LAN, no password.** It serves static files from `renderer/`, `styles/` and `assets/` only. It has an SSE stream at `/events`: a new client first gets a snapshot (host list plus the latest sample per host). It has a read-only `/api/hosts` (labels only). GET and HEAD only. **It must never gain a route that changes anything.**
- **Host header allow-list** (IP literal, `localhost`, the machine name, the machine name plus one of `local`, `lan`, `home`, `internal`, `localdomain`, `home.arpa`) is the DNS-rebinding defence. Anything else gets 403.
- **Only `sys-data` and `host-list` are published to browsers** (`WEB_CHANNELS` in `main.js`, sent through `pushAll`). Claude usage and account data are never published. SSH usernames, passwords and key paths from the host config never leave the main process. **What a browser does see:** host labels, every metric the window shows (including the IP addresses each machine reports for itself), and the process list with **program names only**: `src/web/web-redact.js` strips arguments before `publish` and in the snapshot, because a command line can carry a token and the page has no password. The same file replaces a host's raw error text (it can name an address, a user or a key path) with one of two fixed sentences (sign-in refused, or not reporting). Neither sentence may contain "auth fail": `isAuthError` in `renderer.js` matches on that text and would start the reconnect flow. `pushAll` skips the web copy while no browser is connected. The `vram` skin's holder line (program, model file name, context size) is still sent: it is what that skin exists to show.
- The same `renderer/index.html` runs in both places. In a browser, `renderer/web-bridge.js` defines `window.guiHTOP` over one `EventSource`, sets `isWeb: true`, and refuses every write (`addHost`, `removeHost`, `editHost`, `killProcess`, `reniceProcess`, `allowWebFirewall`). It adds `body.web-view` (hides Manage Hosts, kill/renice, the Claude toggle and the indicator) and `body.web-offline` (a banner while the stream is down). In Electron the script does nothing, because `preload.js` already defines the API. **`preload.js` and `web-bridge.js` must expose the same keys**; `test/web-bridge.test.js` fails when they drift.
- Toolbar indicator (Electron only, only with `--web`): `WEB · <address>`, `WEB · no network address`, `WEB · not running`, `WEB · blocked by firewall`. Clicking it lists every address and the firewall state. `src/web/win-firewall.js` checks the Windows firewall for this exe. "Allow through firewall" adds the inbound rule `guiHTOP-web-view` for the Private and Domain profiles (never Public) through a UAC prompt, so it needs a person at the screen. It switches off only the "Query User" block rules Windows itself wrote for this exe and leaves any other block rule alone. `web-server.js` and `win-firewall.js` follow guiTOP's (v0.3.27, `4105dd5`): port fixes there first, then copy. `start()` and `stop()` run one at a time in call order. The browser bridge retries a refused stream (503 when 16 are open) every 5 s, because a browser gives up on a refused EventSource. **Known limit, not fixed:** the 1 MiB "stopped reading" guard also runs on the first snapshot write, so once the snapshot itself passes 1 MiB (roughly 14 to 18 hosts with 300 processes each) every new browser is dropped on connect. Fix it in guiTOP's `web-server.js` first.
- **Two servers, two rules:** the debug server binds `127.0.0.1` only and can drive the UI; the web server is the only one that binds `0.0.0.0` and can drive nothing. Never move a route from one to the other.
- A browser whose window is 640 px wide or less when the page loads, and that has never saved a skin, opens on the `phone` skin (`defaultSkin()` in `renderer/renderer.js`; it checks the viewport, so a phone held sideways opens on `htop` and a narrow desktop browser window opens on `phone`). A saved choice always wins; the desktop window and wider browsers still open on `htop`. The phone skin adds no route and publishes nothing new. The phone detail page also adds no route and publishes nothing new; it reads only fields already in the stream.
- Check it live:
  - `curl -i http://127.0.0.1:17592/renderer/index.html` (200)
  - `curl -i http://127.0.0.1:17592/main.js` (404)
  - `curl -i -H "Host: evil.example.com" http://127.0.0.1:17592/` (403)
  - `curl -N http://127.0.0.1:17592/events` (snapshot, then one `sys-data` event per host per second)

  From another machine, a timeout with a local 200 means the firewall is blocking.

### Data Flow
1. **Main process** runs `src/collectors/service.js` once **per configured host**.
2. Each host service polls on an interval (default 1s), running fixed-string /proc commands over its transport (local or SSH; remote hosts share one pooled connection, see Remote transport), parsing via `linux-parse.js`.
3. Main pushes per-host payloads to the renderer: `win.webContents.send('sys-data', payload)`.
4. **Renderer** subscribes via `window.guiHTOP.onData(cb)`; Single tab shows selected host, Multi tab lays out all hosts in a grid.

### Data Contract
Per poll, per host:
```js
{
  host: "llm-server",
  ok: true, error: null, ts: 1750000000000,
  hostinfo: { os, kernel, arch, ip },
  system: { hostname, uptime, loadAvg: [1,5,15] },
  cpu: { model, physicalCores, logicalCores, usage, perCore: [], freq, temp },
  memory: { total, used, free, buffers, cached, available, percent },
  swap: { total, used, free, percent },
  disks: [{ name, mount, readOps, readSectors, writeOps, writeSectors, ioTicks, readBps, writeBps, capTotal, capUsed, capPercent }],
  network: [{ name, rxBytes, rxPkts, txBytes, txPkts, rxBps, txBps }],
  gpus: [{ index, name, util, memUsed, memTotal, temp, holder }],   // bytes; holder is null when unknown
  procStats: { total, running },
  processes: [{ pid, user, cpuPercent, memPercent, memBytes, state, priority, nice, vsz, rss, elapsedSecs, threads, command }]
}
```

## Reused from guiTOP (verbatim unless noted)
- `src/collectors/ssh.js` — guiTOP's pooled SSH transport, minus the Windows-remote code (not verbatim)
- `src/collectors/ssh-stream.js` — guiTOP's stream sampler, minus the Windows script (not verbatim)
- `src/config/hosts.js` — Host validation + persistence
- `styles/main.css` — Base theme (Obsidian Glass) + fonts
- `assets/fonts/` — All font files
- Dev HTTP server pattern (port 17590, only with `--dev` or `--debug-server`) with screenshot/skin/tab/host endpoints

## Commands
- Run with mock data: `npm run dev -- --mock` (from Windows) or launch via PowerShell
- Dev (with DevTools): same as run
- Package: `npm run build:win` (from WSL — delegates to Windows PowerShell) or `npm run build` (directly on Windows)
- Debug server (every `curl` below): exists only when launched with `--dev`, `--debug-server` or
  `GUIHTOP_DEBUG_SERVER=1`. It binds `127.0.0.1` only and is off in a normal run.
- Screenshot API: `curl http://127.0.0.1:17590/screenshot`
- Remote transport stats: `curl http://127.0.0.1:17590/debug/remote` (per-host connects, channels,
  timeouts, logins in the last 10 minutes, backoff, sampler restarts and stalls)
- Web view: **off by default.** Launch with `--web` (port 17592) or `--web --web-port=N`. Open `http://<this-pc>:17592/` from a phone or another PC on the same network. View only: no host management, no kill or renice.
- Tests: `npm test` (node --test over `test/**/*.test.js`).
- Claude usage strip: **off by default.** Launch with `--claude` to enable it, then
  `curl http://127.0.0.1:17590/claude/toggle` cycles the dock (top/bottom/off). Without the flag
  the collectors never start, the toggle button is hidden, and the endpoint reports it is disabled.
  The single switch is `CLAUDE_ENABLED` in `main.js`; it reaches the renderer as a preload arg.
- Skin switch: `curl http://127.0.0.1:17590/skin/htop|vram|win98|bars|gauges|corvette|phone`
- `win98` skin = the htop dash re-themed as a Windows 98 Task Manager window: same DOM and layout, group boxes with captions cut into the 2px etched frame, pixel MS Sans Serif, sunken black graph wells with the 12px `#008040` grid and 1px `#00ff00` line, LED-matrix core/bars (`#008000` dither, solid lit cells), and a raised-header list-view process table. Appearance only (`styles/win98.css`); graph colours and grid/fill/line geometry come from the `--color-*` and `--graph-*` custom properties.
- `vram` skin = the htop dash plus a line per GPU naming the process holding the most VRAM
  (`src/collectors/gpu-holders.js`, refreshed every 5 ticks, never awaited by the tick). Linux:
  `nvidia-smi --query-compute-apps` + `/proc/<pid>/cmdline` in ONE fixed shell string; the only
  interpolation is an `isPort()`-validated integer for the per-program probe (`llama.cpp /props`,
  ComfyUI `/history?max_items=1`, SD WebUI `/sdapi/v1/options`; Ollama `/api/ps` and LM Studio
  `/api/v1/models` on their default ports). Windows: WDDM reports `[N/A]` for per-process memory, so
  bytes come from the `GPU Process Memory` counter (`GPUMEM` request on a second PowerShell, ~300 ms;
  the sampler shell rejects overlapping requests, which is why it is a separate shell). ComfyUI's
  name is the `unet_name`/`ckpt_name` of the LAST run workflow, not what is resident. An unknown
  holder shows its exe name only; nothing is guessed.
- `phone` skin = one compact card per host, stacked in one column, for a phone screen. A card shows
  the status dot, host label and uptime; a CPU bar with percentage and temperature when known; a load
  line (hidden on a host with no load average, such as Windows); MEM and, when the host has swap, SWP
  bars; per GPU two lines (index, name without `GeForce `, utilisation, temperature) and a VRAM bar;
  then one line per distinct VRAM holder, with the GPU indexes it sits on (left out when it is on every
  GPU). A GPU with no known holder gets no line (the probe may not have answered, so nothing is guessed). A card is rebuilt only when its shape changes (state, GPU count, swap, holder
  count); otherwise it updates in place. While the skin is active the Single and Multi tabs and the
  process table are hidden, and it has no kill or renice. `model()` in `phone-cards.js` is pure, so
  the tests run it without a DOM. Tapping a card opens a detail page for that host (`phone-detail.js`,
  global `PhoneDetail`). The open host is kept in the URL hash as `#box/<encodeURIComponent(label)>`,
  so the phone's or browser's own back gesture returns to the list, and a detail page can be
  bookmarked. A hash naming a host that is not in the list shows the list. The detail page shows the
  status dot, label, uptime, OS, kernel and IP; the CPU model, core and thread counts and clock, the
  CPU bar with temperature, the load line, and one bar per logical core; memory with cached and
  available, and swap when present; the same GPU and holder lines as the card; each disk that reports a
  capacity, with a used-space bar and its read and write rates; up to three network links with download
  and upload rates; and the five programs using the most CPU (names only, no arguments) with the total
  process count. Three rules: disks with no reported capacity (unmounted raw devices on Linux) are left
  out; network links named `lo`, `veth…`, `docker…` or `br-…` are left out unless that would leave none,
  and links that have never carried traffic are left out first, so an idle real card does not hide a busy virtual one, the rest ordered by total bytes carried so rows
  do not jump every second; programs are sorted by CPU in the page because a Windows host does not send
  them sorted, and a program alive for under two seconds is left out, because Linux `ps` reports a
  lifetime average that reads as hundreds of percent for a program that has just started. `PhoneDetail.model()` is pure too (`test/phone-detail.test.js`).
- Tab switch: `curl http://127.0.0.1:17590/tab/single|multi`
- Regenerate the icon: `npm run icon` (SVG → PNG set → `.ico`). Must run on **Windows**, under
  `electron.exe`, not node: Chromium does the SVG rasterizing because this box has no
  ImageMagick, Pillow or cairosvg. Three constraints are baked into `rasterize-icon.js` and will
  bite anyone who rewrites it — a second `loadFile`/`loadURL` into a fresh window aborts with
  `ERR_FAILED`, so one window is loaded once and the `<img>` is resized instead; Windows clamps
  small windows (a 16px window captures 32px), so each size comes from a `capturePage` rect; and
  the display runs at 200% scale, so `force-device-scale-factor=1` is required or every PNG comes
  out double size.

## Windows Launch (from WSL)
```powershell
$env:ELECTRON_RUN_AS_NODE = $null
Start-Process -FilePath "<path-to-guiHTOP>\node_modules\electron\dist\electron.exe" `
  -ArgumentList "<path-to-guiHTOP>", "--mock", "--dev" `
  -WorkingDirectory "<path-to-guiHTOP>"
```

## Code Standards

### Security
- `contextIsolation: true`, `nodeIntegration: false`; narrow `contextBridge` API
- Strict CSP in renderer (`default-src 'self'`)
- **No shell injection:** all /proc commands are fixed strings; no dynamic interpolation
- **Validate all external input:** /proc output, host config, file paths. HTML-escape all data.
- **Credentials:** prefer SSH keys/agent. Passwords encrypted via Electron `safeStorage`, never written to disk in plaintext.
- **Host config validation:** validate hostname/IP, port (1-65535), username charset.
- Sanitize file paths: reject `..` segments and absolute paths; enforce expected extension.
- **Debug server:** binds `127.0.0.1` and is off in a normal run. It answers only a `127.0.0.1` or
  `localhost` Host header (403 otherwise), so a web page cannot reach it by DNS rebinding. It can drive the UI, so it must
  never bind another interface.
- **Web view:** off unless `--web`. View-only, no password, LAN. Serves three folders and nothing else; refuses unknown Host headers; never publishes SSH credentials, process arguments or Claude data. It must never gain a mutating route.

### Code Quality
- Clean, minimal, human-readable
- Straightforward implementations over clever patterns
- Clear naming; comments only when WHY is non-obvious
- Short, focused files; core logic decoupled from UI

## Build Notes
- `npm install` from WSL installs Linux native modules (ssh2's cpu-features breaks electron-builder --win)
- `npm install` from Windows PowerShell installs correct Windows native modules
- `npm run build:win` from WSL delegates to Windows PowerShell for the build
- `pip install setuptools` required on Windows (Python 3.13 dropped distutils)
- Windows electron binary must be extracted manually if npm install was done from WSL:
  ```bash
  rm -rf node_modules/electron/dist
  python3 -c "import zipfile; zipfile.ZipFile('/tmp/electron-win32.zip').extractall('node_modules/electron/dist')"
  echo "electron.exe" > node_modules/electron/dist/path.txt
  ```

## Troubleshooting
### Electron won't launch from Claude Code shell
Claude Code sets `ELECTRON_RUN_AS_NODE=1`. Clear it first: `$env:ELECTRON_RUN_AS_NODE = $null`

### Port conflict with guiTOP
guiHTOP's debug server listens on 17590, and only in dev runs (`--dev`, `--debug-server` or
`GUIHTOP_DEBUG_SERVER=1`), and its web view uses 17592, only with `--web`. guiTOP uses 17580 (debug), 17581 (remote agent on monitored hosts) and
17582 (web view). A port already in use is logged, not thrown. If `/debug/remote` does not answer,
check what holds 17590 and kill old processes if needed.

### Linux build (AppImage + deb)
Build in WSL (Ubuntu, Node 22 in `~/.local/bin`, gcc/make/python3 present) from this same checkout:
`wsl.exe -d Ubuntu -e bash -lc 'cd <path-to-guiHTOP, as a /mnt/ path> && umask 022 && rm -rf node_modules/cpu-features/build /tmp/guihtop-dist /tmp/guihtop-icons && cp -r build/icons /tmp/guihtop-icons && chmod 644 /tmp/guihtop-icons/* && npx electron-builder --linux -c.directories.output=/tmp/guihtop-dist -c.linux.icon=/tmp/guihtop-icons && cp /tmp/guihtop-dist/*.AppImage /tmp/guihtop-dist/*.deb dist/'`.
Output and icons go through `/tmp` (ext4) because every file on `/mnt/e` reads as mode 777, and the deb
would install world-writable program files. Check with `dpkg-deb -c` that only 644, 755 and symlinks remain.
`build.files` excludes the native build folders (`.vcxproj`, `config.gypi`, `.tlog`, `.pdb`, `.deps`),
which record the local user's paths; only `build/Release/cpufeatures.node` ships.
`cpu-features` (ssh2's optional native module) keeps whichever platform's build is in `node_modules`:
electron-builder sees it as already built and skips the rebuild, so a Linux package silently ships the
Windows DLL unless the build folder is removed first. Back up `node_modules/cpu-features/build` before
the Linux build and put it back afterwards, or the next Windows build ships the Linux `.so`. Check
with `file dist/*-unpacked/resources/app.asar.unpacked/node_modules/cpu-features/build/Release/cpufeatures.node`.
ssh2 loads it inside `try/catch`, so a wrong build only loses cipher ordering, not SSH.
Run the AppImage in WSLg with `--appimage-extract-and-run`. `desktopName` plus `linux.syncDesktopName`
keep the window's `WM_CLASS` matched to `guihtop.desktop`. On Linux with no keyring, `canStorePasswords()`
in `main.js` refuses the `basic_text` backend (a hardcoded key), so passwords stay in memory only.

### Cross-compile build failure
`npm run build` from WSL fails with "node-gyp does not support cross-compiling". Use `npm run build:win` instead.
