# guiHTOP port audit

The Rust / Qt preview runs as a desktop app, a desktop app with Web View, or a headless service. Backend parity, full visual parity and cross-platform release testing remain open. See the [parity checklist](README.md#desktop-parity-checklist) for the remaining viewport and interaction comparisons.

This audit compares the port with upstream Electron guiHTOP v0.7.1 (`868eb5675e18`). It records collector behavior, recovery, dependencies and platform evidence. The Linux headless binary's dynamic dependencies contain only system libraries. In desktop-plus-web mode, Qt Quick and the Axum server read from the same Rust monitor. Axum serves the existing HTML, CSS and JavaScript. [Qt/Rust proposal](https://github.com/an80sPWNstar/guiHTOP/issues/1), [desktop entry point](desktop/src/main.rs), [headless entry point](src/main.rs), [browser server](src/web.rs)

[Corrections](#backend-corrections) · [Remaining gaps](#remaining-backend-gaps) · [Platform dependencies](#platform-dependency-audit) · [Verification](#verification-and-release-status)

## Backend corrections

### SSH VRAM holder queries

The port follows Electron's refresh cadence of every five samples with GPU data. It runs one query per session at a time, reuses the authenticated session and matches results by GPU UUID. Timeouts and command failures retain the cached result. An empty success clears it.

The remote probe has its own time limit. When `flock` is available, it also has a separate lock, so a stalled probe can hold the guard across reconnects. A loopback test delivered five samples and completed a process action during a timed-out query. It verified that the cached holder survived the timeout and cleared after an empty success. Shutting down during a query closed the SSH connection, and the remote probe exited within its deadline. [Electron sampling](../src/collectors/service.js), [Rust holder probe](src/remote_holders.rs)

### Saved-host recovery

If the saved roster is unreadable or malformed, Qt starts the default local host unless the user passed `--no-local`. Manage Hosts shows the file path and recovery instructions. Roster edits resume after the user restores or moves the file and restarts.

A Qt run with a temporary malformed profile served live local samples through Web View and left the file intact. A unit test covers fallback, `--no-local` and writing after recovery. [Electron config loader](../src/config/hosts.js), [Rust host loader](src/hosts.rs)

### SSH sampler lock and retries

The monitor recognizes the current sampler's `BUSY` marker, retries twice at three-second intervals, then reports a stuck sampler and backs off. Retries open channels on the authenticated connection. New connections remain subject to the six-attempt rolling ten-minute login cap.

A loopback test held the lock through both quick retries and the stuck status. When the lock was released, two host labels resumed on the same login. [Electron stream state machine](../src/collectors/ssh-stream.js), [Rust monitor](src/lib.rs), [upstream failure notes](../CLAUDE.md#remote-transport)

### Linux payload fields

The Rust collector restored `cpu.physicalCores`, `network[].rxPkts`, `network[].txPkts`, `disks[].readOps`, `disks[].readSectors`, `disks[].writeOps` and `disks[].writeSectors`. Parser fixtures assert the values, and a live Linux comparison found the fields in Electron and Qt Web View. [Electron parser](../src/collectors/linux-parse.js), [Rust parser](src/metrics.rs), [Phone detail](../renderer/widgets/phone-detail.js)

## Remaining backend gaps

- **Linux counters.** Use paired inputs to compare counter resets, hotplug, missing readings and elapsed-time rates.
- **GPU attribution.** Upstream joins Windows WDDM process-memory counters and identifies workloads such as Ollama, LM Studio and ComfyUI. The port still needs the join and the original probe verdicts, caching, ambiguity handling and timeouts. [GPU collector](../src/collectors/gpu-holders.js), [GPU fixtures](../test/gpu-holders.test.js)
- **Windows and optional integrations.** Port `--wsl-local`, the optional Private/Domain firewall action and the optional Claude usage panel. [Electron Windows options](../main.js), [firewall cases](../test/win-firewall.test.js)

## Platform dependency audit

### SSH

`russh` owns the client protocol, key and agent authentication, and channels. `ssh2-config` parses client configuration and `ssh-key` parses `known_hosts` records. guiHTOP makes trust decisions for aliases, hashed and negated names, revocations, SSH host CAs and migrated Electron pins. The product runs without an OpenSSH client executable.

Record the coverage of any library verifier before reducing the trust adapter. [Platform dependencies](Cargo.toml), [SSH trust adapter](src/ssh_trust.rs)

### Local Linux

`rustix` handles process signals and priority. `nvml-wrapper` reads the local NVIDIA driver. The sampler invokes `sh`, `awk`, `cat`, `df` and `ps`.

The earlier `procfs-core` evaluation found that its typed parsers reject partial records the port accepts. Evaluate individual metrics with shared fixtures before replacing the local shell path. Preserve the agentless POSIX shell collector on remote Linux hosts. [Process actions](src/process_actions.rs), [NVML library](https://docs.rs/nvml-wrapper/0.13.0/nvml_wrapper/struct.Nvml.html)

### Local Windows

`windows-sys` handles forced termination. Graceful close uses `taskkill.exe`. Windows collection uses PowerShell and CIM, with `nvidia-smi` for GPU totals.

Three comparisons still need live Windows evidence.

1. Compare the cross-built `wmi` probe with the PowerShell worker on live counters and restart cases.
2. Compare `nvml-wrapper` with the NVIDIA totals and the WDDM counter join.
3. Check graceful close and access-denied behavior against Electron before changing the implementation.

The Windows firewall policy API is a candidate for the firewall action. Preserve the original Private/Domain rules and elevation behavior. [Windows collector](src/windows.rs), [Windows firewall policy API](https://learn.microsoft.com/en-us/windows/win32/api/netfw/nn-netfw-inetfwpolicy2)

### macOS and shared OS access

macOS uses `sysinfo`. The port uses `keyring` for credential stores, `dirs` for user directories, `tempfile` for atomic writes and `if-addrs` for interface enumeration.

Verify credential stores, SSH agent access and app behavior on Windows and macOS. Re-enter a migrated Electron password once so Qt can verify it and store it in the native credential store. [Platform dependencies](Cargo.toml)

## Verification and release status

The first GitHub Actions run tested and built headless packages on Linux x86-64, Linux ARM64 and Windows x86-64. The Qt build jobs passed on Linux, Windows and macOS. The macOS ARM64 headless job was cancelled with no steps recorded, so the overall run ended in failure. The tag-only release job was skipped. [GitHub Actions run](https://github.com/h4rm0n1c/guiHTOP/actions/runs/47113794734)

### Local and browser evidence

- **Linux x86-64.** The local run passed 22 Rust tests, Clippy with warnings denied and Rust formatting. The upstream archive passed 142 JavaScript tests, and the port's working tree passed 145. The Qt build passed. The Web View smoke test compared copyable LAN addresses with Node's interface list and checked HTTP responses on those addresses. A malformed-profile run included the seven restored Linux fields in its live browser samples.
- **Browser behavior.** Rust tests cover read-only routes, message redaction, host validation, connection limits, shutdown, large roster replay and slow-client handling. Rust defaults to `127.0.0.1:17592` and uses `--listen`. Electron defaults to `0.0.0.0` when web mode is enabled and takes `--web-port`. The native instructions show the explicit LAN bind. Windows firewall integration still needs verification. [Browser access](README.md#browser-access)

### Platform and release checks

- **Windows x86-64.** The Rust core cross-check passed. An earlier build passed 19 tests under Wine with the live CIM test filtered out. The first GitHub Actions run passed the headless test and build job. Live CIM, WDDM, NVIDIA, credentials, process actions and the Qt window still need feature-level verification.
- **macOS ARM64.** An earlier Linux cross-check stopped at missing Apple SDK headers. The Qt build passed in GitHub Actions. A completed headless CI run, hardware-dependent readings and a live Qt run remain open.
- **Linux ARM64.** The headless CI build and tests passed. Installing and running the service on the target remains open.
- **Packaging and services.** The workflow was untracked at the time of the original audit. It defines four headless build targets and three Qt targets. The first run uploaded headless CI archives for Linux x86-64, Linux ARM64 and Windows x86-64. Published release archives and service installation, startup and restart remain unverified. The SysVinit script passed a shell syntax check and the launchd plist parsed. [CI artifacts](https://github.com/h4rm0n1c/guiHTOP/actions/runs/47113794734#artifacts)

Compare platform adapters against the original payload and failure behavior on Windows and macOS. Use paired Linux inputs for the remaining sampler checks and the [desktop parity checklist](README.md#desktop-parity-checklist) for the remaining UI work.
