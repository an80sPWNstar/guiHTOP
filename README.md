# guiHTOP

guiHTOP is a Windows desktop app that shows live system metrics: CPU, memory, disks, network, GPUs and processes. It reads `/proc` on Linux machines over SSH, so the monitored machines need nothing installed except an SSH server. It also monitors the Windows PC it runs on.

## Features

- Two main views: **Single** (one host) and **Multi** (a grid of hosts).
- Several skins, including a **phone** skin for narrow screens and a **vram** skin that names the process using the most VRAM on each GPU.
- A per-host process table (hidden by default) that can kill or renice processes on Linux hosts.
- An optional view-only web view for other devices on your network, turned on with `--web` (port 17592).

## Requirements

- Windows.
- Node.js and npm.
- An SSH server on each Linux host, and an account on it that can sign in with a password. Passwords are stored encrypted with Electron's `safeStorage`, never in plain text.

## Run it

```bash
npm install         # install dependencies
npm start           # run the app
npm run dev:mock    # run with synthetic data, no hosts needed
npm test            # run the test suite
npm run build       # build the Windows installer (run on Windows)
```

## Adding hosts

The PC the app runs on is listed automatically. To add a Linux machine, open **Manage Hosts** and enter a label, the host name or IP address, a username, the SSH port and the password. On the first connection the server's SSH fingerprint is shown for you to confirm.

## Web view

The web view is off by default. Start the app with `npm start -- --web` to turn it on, then open `http://<this-pc>:17592/` from a phone or another computer on the same network.

- It is view-only: there is no way to add hosts, kill processes or change anything from a browser.
- There is no password, so anyone on your network can open it. It is meant for a home or office LAN, not the internet.
- Requests that use an unknown host name are refused.
- SSH usernames, passwords and keys are never sent to the browser, and the process list shows program names only, without command-line arguments.
- Windows may block it at first. The toolbar shows the web view's status and has a button to allow it through the firewall (private and domain networks only).

## License

MIT. See the `LICENSE` file.
