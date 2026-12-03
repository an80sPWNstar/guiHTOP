# guiHTOP Rust / Qt preview

Run these commands from the repository root. Build with a current stable Rust toolchain.

| Mode | Command |
| --- | --- |
| Desktop | `cargo run --locked -p guihtop-desktop` |
| Desktop and browser | `cargo run --locked -p guihtop-desktop -- --web` |
| Headless browser service | `cargo run --locked -p guihtop` |

The desktop requires Qt 6.8 or newer with Qt Quick, Qt Quick Controls, Qt Quick Layouts, and the Qt development tools. Install a matching C++ toolchain and put the Qt kit's `qmake` on your path or point `QMAKE` at it. Set `QT_VERSION_MAJOR=6` if you also have Qt 5. On Debian-family distributions with Qt 6.8, install the following packages.

```sh
sudo apt install build-essential qt6-base-dev qt6-declarative-dev \
  qml6-module-qtqml-workerscript qml6-module-qtquick qml6-module-qtquick-controls \
  qml6-module-qtquick-layouts qml6-module-qtquick-templates qml6-module-qtquick-window
```

The headless binary embeds the browser assets. Build it with `cargo build --locked --release -p guihtop`. It has no Qt, Node.js or Electron dependencies. The Qt window can enable or disable the web server while collection and its per-host 120-sample history continue.

## Desktop parity checklist

The reference is upstream guiHTOP v0.7.1 (`868eb56`). This is a direct port of the Electron app's visual semantics and monitoring behavior. Preserve its views, information hierarchy, density, interactions, defaults, calculations, and behavior when data is missing or a host fails. The public upstream history contains two release snapshots. Review the implementation, [maintenance notes](../CLAUDE.md), [dashboard spec](../docs/dash-spec.md), and [original tests](../test/) for fixes those snapshots already incorporate.

For each slice, name the original code and tests that define its behavior. Share portable logic where both interfaces can use it. For collectors rewritten in Rust, run the same representative inputs through the original and port and compare the resulting values and failure behavior. For screens, compare both apps at the same viewport with equivalent data, including a missing-data or error state, and exercise the controls and refresh behavior. Record any intentional differences in the relevant checklist item. Check off a slice once its comparison passes.

The Rust sampler, Qt preview and browser service are runnable. Current porting priorities are backend feature parity and platform support. The [port audit](PORT-AUDIT.md) records reproduced differences, dependency work and the evidence available for each platform. The remaining skin work stays on the checklist.

### Platform libraries

Use maintained Rust libraries for OS access, protocols and standard formats. Keep guiHTOP-specific behavior in the shared sampler and adapters. Before adding or retaining a client-side executable or a custom platform implementation, record the library evaluated and any behavior or platform coverage that blocks adoption. Compare counter math, missing data and recovery against the Electron implementation, and distinguish cross-build checks from live platform tests.

- [x] Match Electron's hostname and OS account lookups for the SSH sampler lock. Use [`hostname`](https://docs.rs/hostname/latest/hostname/) on Unix, the same [Winsock hostname API](https://learn.microsoft.com/en-us/windows/win32/api/winsock2/nf-winsock2-gethostnamew) as Node on Windows, and [`whoami`](https://docs.rs/whoami/2.1.3/whoami/fn.username.html) for the effective account. The lock ID is independent of the shell's `USER` setting. The Rust sampler sent the same lock ID as Node over loopback SSH on Linux and with both Windows builds running under Wine.
- [x] Use [`rustix`](https://docs.rs/rustix/latest/rustix/process/index.html) for local Unix TERM and KILL and Linux nice values. The action reports OS errors directly. Remote Linux actions run through the shared SSH session.
- [x] Use [`dirs`](https://docs.rs/dirs/latest/dirs/fn.config_dir.html) for platform configuration paths and [`tempfile`](https://docs.rs/tempfile/latest/tempfile/struct.NamedTempFile.html#method.persist) for atomic replacement of Electron-compatible host lists.
- [x] Use embedded [`russh`](https://docs.rs/russh/0.65.4/russh/) for host-key verification, key and agent authentication, and SSH channels in Qt and headless mode. Use [`ssh2-config`](https://docs.rs/ssh2-config/0.9.0/ssh2_config/) for client config parsing. Preserve Electron’s SHA-256 fingerprints and verify them before authentication. The native apps require no local SSH executable.
- [x] Use [`keyring`](https://docs.rs/keyring/4.2.0/keyring/v1/index.html) for Manage Hosts passwords. It selects Secret Service on Linux, Keychain on macOS and Credential Manager on Windows. Keep passwords in memory for the desktop session when the OS store is unavailable.
- [x] Evaluate [`procfs-core`](https://docs.rs/procfs-core/latest/procfs_core/trait.FromRead.html). It reads live Linux data, but rejects partial memory, uptime, load, and disk records that the shared local and SSH parser accepts. Keep the current parser to preserve partial readings without maintaining a second parser as a fallback.
- [x] Use [`nvml-wrapper`](https://docs.rs/nvml-wrapper/latest/nvml_wrapper/) for local Linux NVIDIA collection. Match the original MiB rounding and lower-PID tie-break. Headless samples matched `nvidia-smi` VRAM totals, used memory and CUDA holder data on two live devices. Driver fixtures covered the older memory and process calls, an unavailable driver and a stalled driver. SSH retains the original remote probe.
- [ ] Compare NVML with the Windows NVIDIA path and the WDDM process-memory counters on a live Windows system. Model attribution needs the original correlation logic.
- [ ] Evaluate [`wmi`](https://docs.rs/wmi/latest/wmi/) on Windows. A probe for raw CPU, process, and GPU process-memory queries cross-built for Windows x86-64. Run it against the shared PowerShell worker on Windows to compare live counters, result types, and recovery. Apply the same comparison to any broader use of [`sysinfo`](https://docs.rs/sysinfo/latest/sysinfo/) on Linux or Windows.
- [x] Use [`windows-sys`](https://docs.rs/windows-sys/0.61/windows_sys/Win32/System/Threading/fn.TerminateProcess.html) for forced termination. The Windows x86-64 build and a Wine test verified termination and a repeat request for an exited PID. Test the protected-process and missing-PID cases on Windows.
- [ ] Compare window-close behavior with the original `taskkill /PID` on Windows before replacing it. Cover applications with windows, background processes, access denied and PIDs that have already exited.
- [ ] Complete live SSH verification on Windows and macOS, including agent access, host trust, cancellation and reconnects. The Windows x86-64 core cross-check passes. Linux loopback tests cover SSH agent and key authentication, jump hosts, host certificates, migration of Electron pins, key-change rejection, one login across two labels and remote lock release.

### 1. Single-host monitoring

- [ ] Match the Single toolbar and host selection, host information strip and the original CPU/Memory, GPU, Network/Disk, Processes card layout at wide and narrow widths.
- [ ] Match per-core meters, swap and capacity bars, GPU rows, axis scaling and history traces, and drive selector behavior.
- [ ] Verify the matching metric placements in each skin. Rust collects CPU frequency, Linux CPU package temperature, memory breakdown and Linux disk busy time where available.

### 2. Process table

- [ ] Verify the shared filter, sortable columns and process forest end to end. The original Threads toggle changes its visual state and has no separate per-thread sample.
- [x] Port the inline process confirmation controls and result messages. Linux offers TERM, KILL and renice for local and SSH processes. macOS offers TERM and KILL. Windows offers graceful close and forced termination.
- [ ] Verify Windows and macOS process actions on their target systems. Verify selection and confirmation during host changes and collection failures.

### 3. Dashboard layouts and preferences

- [x] Port the default skin's multi-host grid, live status per host and navigation from the grid to a host.
- [x] Port Bars, Gauges and C4 Corvette in Single and Multi. Restore the selected skin on launch.
- [x] Port the htop + VRAM layout and holder display in Single and Multi.
- [ ] Port the Phone skin.
- [x] Match the original window dimensions and use the original app icon. Provide Qt menus for desktop window commands and browser access.
- [x] Add Manage Hosts to the dashboard toolbar.
- [ ] Align the remaining typography and card styling.

### 4. Host management and SSH

- [x] Collect Linux telemetry over a persistent SSH session using CLI targets, OpenSSH config and known hosts.
- [x] Retry a busy remote lock twice at three-second intervals, then report a stuck sampler and back off. Loopback testing confirmed recovery on the same SSH login.
- [x] Run the SSH GPU holder probe separately from telemetry and process actions. Loopback testing covered a timed-out query, cached results, an empty success and shutdown during a probe.
- [ ] Complete the remaining SSH regression cases in the worklist below on all target systems.
- [x] Load Electron-compatible saved hosts and port the list, add, remove, reconnect, connection testing and hostname discovery. Broadcast roster changes to the open Qt dashboard and browser clients.
- [x] Recover with the default local host when `hosts.json` is unreadable or malformed, respecting `--no-local`. Manage Hosts displays repair instructions and preserves the original file.
- [x] Port first-contact fingerprint confirmation and verification of previously approved Electron fingerprints. Verified on Linux with an unknown host, a saved Electron fingerprint, and a replacement key.
- [x] Add interactive password login and reconnect in Manage Hosts. Save verified passwords in the OS credential store when available, with one credential per SSH destination. A Linux Qt smoke test verified fingerprint approval before authentication, hostname discovery, round-trip persistence through Secret Service, password replacement and deletion, and session-only use and re-entry without Secret Service.
- [ ] Verify password storage, re-entry and deletion on Windows and macOS. Electron rosters and fingerprints carry over. An Electron password requires one re-entry in Manage Hosts to populate the native credential store.

### 5. GPU and platform integration

- [ ] Verify GPU layouts and readings across hardware and platforms. Linux NVIDIA totals and largest CUDA process are available from Rust.
- [x] Port Windows-local CPU, memory, swap, disk, network and process sampling through the original PowerShell worker. Read NVIDIA utilization, temperature and VRAM when `nvidia-smi` is available.
- [ ] Port the original Windows `--wsl-local` option for monitoring the WSL instance.
- [ ] Port model-level VRAM attribution and the Windows WDDM process-memory join.
- [ ] Port the Windows private/domain firewall action and the optional Claude usage panel.
- [ ] Verify native samples on Windows and macOS runners. Exercise Qt and hardware-dependent readings on each platform, produce desktop packages, and verify archives and service startup on their target systems.

### 6. Browser and headless integration

- [x] Serve the existing browser renderer from Rust, run it headless or toggle it from Qt, and support an optional password and listener address.
- [x] Match the Host allowlist, fixed redacted connection messages, SSE retry and heartbeat settings, and the 16-stream and 128-socket caps. Use [`axum-server`](https://docs.rs/axum-server/0.9.2/axum_server/) to close connections when the web server stops.
- [x] Replay the initial sample for each host in roster order. A loopback regression reads an initial snapshot larger than 1 MiB.
- [x] Preserve live event order for each browser and close a stalled stream when its pending live writes exceed 1 MiB. Tokio tracks the queued frame bytes and [`socket2`](https://docs.rs/socket2/0.6/socket2/) closes the stalled socket. Loopback replay and reconnect tests cover the stalled and active clients on the same server. Initial snapshots stream separately in roster order.
- [x] List locally reachable IPv4 addresses for an IPv4 wildcard listener in the Qt Web View. Use [`if-addrs`](https://github.com/messense/if-addrs) for interface enumeration. A concrete bind displays its own address. An IPv4 wildcard bind without LAN addresses displays IPv4 loopback. An IPv6 wildcard bind displays IPv6 loopback.
- [ ] Recheck Single, Multi, skins, reconnects, read-only access and the web settings display with the native backend as features are ported.

### Original behavior and regression worklist

| Area | Original source and evidence | Port status |
| --- | --- | --- |
| Desktop window and browser controls | `main.js`, `renderer/renderer.js`, `renderer/index.html`, `styles/{main,app}.css` | The Qt window uses the original icon and opens at 960 × 680 with a 320 × 200 minimum. Menu layout and standard window commands follow Qt conventions. Web status appears in the toolbar when running or when startup fails. Available addresses and start/stop controls are accessible from the indicator and the View menu. The Windows firewall action remains open. |
| Single dashboard | `renderer/renderer.js`, `renderer/widgets/dash-{single,history,graph}.js`, `styles/dash.css` | Single has the original card order, 120 samples per series, zero padding, independent drive history, mean GPU utilization, summed network rates, original graph scaling, and system-drive/large-drive/manual selection. The core grid uses up to 12 columns according to the core count, and memory and swap labels display the reported percentages. The disk graph retains the gridlines and clears the traces when there is no active drive. Missing and failed samples use the original inline status. Compare the remaining controls, varied hardware, and persistence across host and view changes. |
| Multi dashboard | `renderer/renderer.js`, `renderer/widgets/dash-{multi,history,graph}.js`, `styles/dash.css`, `docs/dash-spec.md` | Qt and Electron were compared with the same healthy, waiting and failed host data at 1,200, 960 and 750 pixels. The default skin uses the original grid spacing, independent CPU histories with a fixed 0–100 scale, memory, summed network rates, load and optional GPU mean. Card instances stay in place during sample refresh. Picking a card opens that host in Single. Typography and card shadows remain open. |
| htop + VRAM | `renderer/widgets/dash-{single,multi}.js`, `styles/dash.css`, `src/collectors/gpu-holders.js` | Compared Electron 0.7.1 and Qt with the same Linux fixture in Single and Multi at 1,200 × 900 and 520 × 840. Single places attribution and usage below each GPU. Multi wraps GPU attribution below each host and keeps the strip in place when only bytes or PID change. Fixtures covered the lower-PID tie-break, idle GPU, CPU-only host, skin restoration, full model-name tooltip, and zero versus missing VRAM usage. The Rust collector supplies program names and VRAM usage for Linux NVIDIA GPUs. Model enrichment remains open. |
| Bars and skin preference | `renderer/renderer.js`, `renderer/widgets/{sys-card-bars,process-table}.js`, `styles/main.css` | Compared Single and Multi in Qt and Electron with the same fixtures at 960 × 680 and 520 × 600. Both use the same CPU, temperature, uptime, load, memory and swap formatting, and the same legacy process formatting and sort rules. Qt preserves the per-host process toggle while switching hosts and restores the selected skin on launch using QSettings. An Electron refresh check verified that the swap row appears and disappears as swap capacity changes and that ordinary samples keep the same card instance. Qt uses native menus and scrollbars. Qt and Electron store their skin choices independently. |
| Gauges | `renderer/widgets/sys-card.js`, `renderer/renderer.js`, `styles/main.css`, `src/collectors/linux-parse.js` | Compared Single and Multi against Electron 0.7.1 on Linux with matching fixtures at 960 × 850 and 520 × 600. Electron and Qt share the dial geometry, tick marks, color thresholds and reading formats. Each missing load reading gets its own dash. The disk bar uses the first drive's cumulative busy-time counter, divided by 100 and capped at 100%. The Rust Linux collector also publishes the sampled utilization rate for the default dashboard. The gauge clears the disk label and bar when the drive disappears and updates the swap row when capacity changes. Verified Qt process sorting, per-host process visibility and skin restoration after restart. Font weight and shadow rendering still differ slightly between Qt and Chromium. |
| C4 Corvette | `renderer/widgets/sys-card-corvette.js`, `renderer/renderer.js`, `styles/main.css` | Compared Single and Multi against Electron 0.7.1 on Linux with matching fixtures at 960 × 1050 and 520 × 600. Qt follows the shipped layout with a full-width tachometer, a 0–6 scale and stacked temperature and memory strips. Electron and Qt share the rounded segment positions, color thresholds and readout formatting. Missing readings dim the corresponding segments and use dashes. A measured zero lights the first tachometer segment. Missing load and unknown CPU models follow the original footer rules. Verified Qt process sorting, per-host process visibility, long-table scrolling, and skin restoration after restart. Qt uses its own font rasterization and lets users scroll to the lower gauges and process toggle in short windows. |
| Process presentation | `renderer/widgets/dash-procs.js`, `src/collectors/linux-cmds.js`, `test/collectors.test.js` | Electron and Qt share sorting and tree construction, including missing parents, cycles and stable sibling ordering. A Qt smoke test verified that filtering keeps ancestors visible in tree mode and hides them in flat mode. Linux collects the top 300 rows and counts the full process list. Verify all sort controls and selection during live refresh. |
| Process actions | `renderer/widgets/dash-procs.js`, `main.js`, `src/collectors/{linux-cmds,windows}.js`, `test/collectors.test.js` | Qt offers the original SIGTERM and SIGKILL choices, relative −5 and +5 renice controls with clamping, and cancel. Rust validates PIDs and nice values, requires the PID to appear in the current host sample, and runs actions through local OS APIs or the current SSH sampler session. Qt verified cancel, renice and SIGTERM on a disposable process over one loopback SSH login shared by two host labels. Worker tests cover missing processes and continued sampling. Windows uses Win32 forced termination and `taskkill /PID` for graceful close. Windows and macOS report an unsupported renice action. Browser views stay read-only. |
| Linux metrics | `src/collectors/linux-parse.js`, `src/collectors/service.js`, `test/collectors.test.js`, `test/service-remote.test.js` | The original disk fixture checks partition rollup and selection of the largest partition's mount in both collectors. Parser fixtures and a live Electron and Qt Web View comparison cover the physical core count, receive/transmit packet totals and disk operation and sector totals. Compare counter and unit behavior on identical samples, including resets, hotplug, host and CPU statics, missing fields and failed-tick recovery. |
| Manage Hosts | `src/config/hosts.js`, `main.js`, `renderer/{index.html,renderer.js}`, `src/collectors/ssh.js` | Qt reads the original host list, refreshes the local label, tests SSH before saving, and discovers a blank label from the server hostname. The first-contact prompt saves approved fingerprints in Electron’s format. Qt verifies fingerprints before using passwords and tests a replacement password before storing it. A managed host that fails authentication waits for Reconnect so it keeps login attempts available for password re-entry. Electron credential fields stay in the file for Electron; Qt uses the native credential store. Qt starts with the default roster if the saved file is unreadable or malformed and displays how to restore it in Manage Hosts. Verify trust and credential storage on Windows and macOS. |
| SSH resource limits | `CLAUDE.md` Remote transport, `src/collectors/{ssh,ssh-stream,remote}.js`, `test/{ssh-pool,ssh-stream,remote,service-remote}.test.js` | The original records a host hang from repeated logins. The sampler uses a six-attempt rolling ten-minute limit, reconnect backoff and a 15-second frame timeout. A live Linux test with the embedded client confirmed that two labels at the same destination use one login that a second sampler is refused while the remote lock is held, and that two quick retries lead to stuck status and recovery on the same login. Electron pools saved targets by configured username, host text and port. Rust pools those same saved destinations and keeps distinct CLI aliases independent, since aliases can change the user, keys or jump route. Session markers reject stale or incomplete frames, and repeated uptime is skipped to avoid false zero rates. Verify replay handling through reconnects, authentication and cancellation with a stalled server. |
| NVIDIA and model attribution | `src/collectors/gpu-holders.js`, `test/gpu-holders.test.js` | The Linux fixture verifies the largest holder and lower-PID tie-break. The SSH holder refresh runs separately on the same connection with a five-sample cadence, a deadline and a cache. Port and verify one probe per PID per refresh, the WDDM counter join, probe timeouts, incomplete replies, ambiguous model names and recent ComfyUI workflows. |
| Windows collection | `src/collectors/{windows,windows-parse}.js`, `test/windows-parse.test.js`, `test/fixtures/windows-samples.json` | Rust and Electron use the same PowerShell worker. A shared fixture compares the entire payload, including per-core order, lifetime network counters, hotplug and resets, volume-to-physical-disk mapping, elapsed process time, CPU above 100%, and absent load average. The Rust test also checks first-sample rates. Rust restarts the worker after an invalid or timed-out reply. Verify live CIM collection, NVIDIA fallback, and recovery on Windows. |
| macOS collection | `native/src/local.rs`, `native/src/lib.rs` | The local collector reports hostname, physical cores, lifetime network counters, and rates based on elapsed time. The workflow is configured to run the live sampler test on macOS. Verify that run, hardware-dependent readings and Qt integration on macOS. |
| Phone | `renderer/widgets/phone-{cards,detail}.js`, `test/phone-{cards,detail}.test.js` | Browser reuses the original models. Verify the Rust payload preserves their behavior for idle and virtual interfaces, lifetime traffic order, very short-lived processes, missing fields, holder grouping and narrow-screen navigation. |
| Read-only browser | `src/web/{web-server,web-redact,win-firewall}.js`, `renderer/web-bridge.js`, `test/{web-server,web-redact,web-bridge,win-firewall}.test.js` | Rust removes process arguments and uses the original distinct sign-in and offline messages. Loopback tests cover LAN Host headers, read-only routes, stream limits, shutdown and restart, and large initial snapshots in roster order. The live stream preserves published samples in order and releases stalled clients at the 1 MiB pending-write limit. Verify the Windows private/domain firewall action. |

## Monitor a Linux host over SSH

```sh
cargo run --locked -p guihtop -- --ssh 'Lab=lab-monitor' --ssh 'Server=alice@server'
```

Labels with the same SSH destination share one session for samples and process actions. The Linux host needs an SSH server, a POSIX shell, GNU coreutils and procps. Add `--no-local` for remote-only monitoring. The headless collector accepts an SSH agent or key and requires the server key in the configured `known_hosts` file. It reads the user’s SSH config by default. Pass `--ssh-config /path/to/config` to use a dedicated config. Aliases support `HostName`, `User`, `Port`, `IdentityFile`, `IdentityAgent`, `IdentitiesOnly`, `HostKeyAlias`, known-hosts paths and `ProxyJump`. Arbitrary `ProxyCommand` scripts and full OpenSSH configuration compatibility are outside the current adapter.

**Manage Hosts** in the Qt toolbar adds a Linux host using a password, configured SSH key or SSH agent. For an unknown server key, compare the displayed fingerprint against the server’s fingerprint from a trusted source before choosing **Accept & Add**. The dialog accepts the SSH port and discovers the hostname when the label is blank. Saved changes appear immediately on the desktop and in its browser view. Qt reads and writes Electron’s `hosts.json` and `known_hosts.json` under the platform configuration directory. It uses a saved Electron fingerprint to verify the server key before authenticating. For existing entries without an app pin, reconnect checks the configured OpenSSH-format known-hosts files.

Enter a password under **Reconnect** to update it, or leave the field blank to retry the current login. Qt saves a verified password in the OS credential store when available. Otherwise it keeps the password for the current desktop session. The host list stores only an opaque native credential reference. If you previously saved a password in Electron, re-enter it once in Qt. The original encrypted field is preserved for Electron.

Linux collection includes NVIDIA utilization, temperature, VRAM and the largest CUDA compute process per GPU. Local Linux reads those values through the installed NVIDIA driver library. SSH Linux uses `nvidia-smi` on the monitored host. Windows local collection uses Windows PowerShell and CIM performance counters, with `nvidia-smi` for NVIDIA GPU totals. macOS local collection uses sysinfo. The Qt desktop offers htop + btop, htop + VRAM, Bars, Gauges and C4 Corvette and remembers the selected skin. Model-specific VRAM attribution is pending.

Linux CPU frequency uses cpufreq or the available `/proc/cpuinfo` reading. CPU temperature uses reported Linux package sensors and CPU thermal zones. Windows displays the processor's nominal clock. macOS displays CPU frequency when sysinfo supplies it. CPU frequency and temperature are available to skins that display them.

## Browser access

Open `http://127.0.0.1:17592/`. Set `--listen 192.168.1.10:17592` to bind a specific LAN interface. Access by IP, the computer's hostname and its supported LAN suffixes works without `--web-host`. Set `--web-host monitor.example.net` to accept that exact additional DNS name. The browser dashboard is read-only and uses the original renderer. Linux command-line arguments are available in the local Qt process table. The browser stream exposes program names and strips arguments before sending data.

Set the `GUIHTOP_WEB_AUTH` environment variable to `USER:PASSWORD` to require HTTP Basic authentication. Use an HTTPS reverse proxy when sending credentials across a network. Forward the configured hostname and allow streaming on `/events`.

## Service files

Build the release binary, install it at `/usr/local/bin/guihtop`, and adjust the listener and SSH arguments in the service file before installing it.

- **systemd** Create a dedicated `guihtop` user and group. Copy `service/guihtop.service` to `/etc/systemd/system/`, then run `sudo systemctl daemon-reload` and `sudo systemctl enable --now guihtop`.
- **SysVinit on Debian or Devuan** Create the same user and group. Install `service/guihtop.init` as `/etc/init.d/guihtop` with mode `0755`. Run `sudo update-rc.d guihtop defaults` and `sudo service guihtop start`.
- **launchd** Copy `service/com.guihtop.headless.plist` into `~/Library/LaunchAgents/`. Run `launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.guihtop.headless.plist"` as the monitoring user.

On Linux, set optional web credentials in a root-owned `/etc/guihtop/web.env` with mode `0600`. Use an assignment such as `GUIHTOP_WEB_AUTH='user:password'`. Set up SSH for the service account before adding remote hosts.

## CI and releases

The GitHub Actions workflow is configured to run the live local sampler test and build the headless service on Linux x86-64, Linux ARM64, Windows x86-64 and macOS ARM64. It also defines Qt desktop builds on Linux, Windows and macOS, and a headless release job for tags matching `native-v*`. Workflow runs and published native archives need verification. The desktop currently builds from source.
