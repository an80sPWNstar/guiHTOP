# guiHTOP

guiHTOP is a desktop app for Windows and Linux that shows live system metrics: CPU, memory, disks, network, GPUs and processes. It reads `/proc` on Linux machines over SSH, so the monitored machines need nothing installed except an SSH server. It also monitors the computer it runs on.

## Rust / Qt preview

This fork is porting the Electron desktop to Qt/QML and building a standalone headless service. The Electron app is the reference for the native views, interactions and monitoring behavior. The Tokio sampler shares telemetry between the desktop and the optional read-only browser dashboard. The native sampler uses an embedded Rust SSH client on the desktop and in headless mode. See [native build and service instructions](native/README.md).

Track the port in the [desktop parity checklist](native/README.md#desktop-parity-checklist).

## Electron reference

The downloads and npm commands below apply to guiHTOP's original Electron implementation.

## Download

From the [latest release](https://github.com/an80sPWNstar/guiHTOP/releases/latest):

- **Windows:** `guiHTOP-Setup-<version>.exe`. It is not code-signed, so SmartScreen may warn; click **More info**, then **Run anyway**.
- **Linux, any distribution:** `guiHTOP-<version>.AppImage`. Make it executable (`chmod +x`) and run it.
- **Debian or Ubuntu:** `guihtop_<version>_amd64.deb`, installed with `sudo apt install ./guihtop_<version>_amd64.deb`.

## Features

- Two main views: **Single** (one host) and **Multi** (a grid of hosts).
- Several skins, including a **phone** skin for narrow screens and a **vram** skin that names the process using the most VRAM on each GPU.
- A per-host process table (hidden by default) that can kill or renice processes on Linux hosts.
- An optional view-only web view for other devices on your network, turned on with `--web` (port 17592).

## Requirements

- Windows 10/11 or a 64-bit Linux desktop.
- An SSH server on each Linux host you want to watch.
- Signing in: a password, or your SSH agent if the app was started where `SSH_AUTH_SOCK` is set (leave the password blank). Passwords are saved encrypted with the system keyring or Windows' own protection. On a Linux desktop with no keyring (GNOME Keyring or KWallet), passwords are not saved and you enter them again after a restart.
- To run from source: Node.js and npm.

## Run it

```bash
npm install         # install dependencies
npm start           # run the app
npm run dev:mock    # run with synthetic data, no hosts needed
npm test            # run the test suite
npm run build       # build the Windows installer (run on Windows)
npm run build:linux # build the AppImage and .deb (run on Linux, needs gcc, make and python3)
```

## Adding hosts

The PC the app runs on is listed automatically. To add a Linux machine, open **Manage Hosts** and enter a label, the host name or IP address, a username, the SSH port and the password. On the first connection the server's SSH fingerprint is shown for you to confirm.

## Web view

The web view is off by default. Start the app with `npm start -- --web` to turn it on, then open `http://<this-pc>:17592/` from a phone or another computer on the same network.

- It is view-only: there is no way to add hosts, kill processes or change anything from a browser.
- There is no password, so anyone on your network can open it. It is meant for a home or office LAN, not the internet.
- Requests that use an unknown host name are refused.
- SSH usernames, passwords and keys are never sent to the browser, and the process list shows program names only, without command-line arguments.
- Windows may block it at first. The toolbar shows the web view's status and has a button to allow it through the firewall (private and domain networks only). On Linux, open TCP port 17592 in your firewall yourself if you run one.

## License

MIT. See the `LICENSE` file.
