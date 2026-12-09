# guiHTOP

guiHTOP monitors CPU, memory, disks, network, GPUs and processes from a Windows or Linux desktop. It monitors the computer it runs on and reads `/proc` over SSH on remote Linux hosts. Those hosts need an SSH server, with no guiHTOP agent to install.

## Rust / Qt preview

This fork is porting the Electron desktop to Qt/QML and adding a standalone headless service. The Electron app is the reference for the port's screens, interactions and monitoring behavior.

The desktop and optional read-only browser dashboard share one Tokio sampler. Both desktop and headless mode use an embedded Rust SSH client.

- [Build and run the Rust preview](native/README.md)
- [Check feature and platform status](native/PORT-AUDIT.md)
- [Follow the Electron parity checklist](native/README.md#desktop-parity-checklist)

## Electron reference

The downloads and npm commands below apply to the original Electron app. Use the [native build instructions](native/README.md) for the Rust / Qt preview.

## Download

Get the installer or package from the [latest Electron release](https://github.com/an80sPWNstar/guiHTOP/releases/latest).

> [!WARNING]
> The Windows installer is unsigned, so SmartScreen may warn. Only proceed if you intended to run the installer from the release above.

- **Windows.** Run `guiHTOP-Setup-<version>.exe`. If SmartScreen prompts, select **More info**, then **Run anyway**.
- **Linux.** Use the AppImage across distributions. Make `guiHTOP-<version>.AppImage` executable, then run it.
- **Debian or Ubuntu.** Install the downloaded `guihtop_<version>_amd64.deb` with `apt`.

Run the command for your package from the download directory. These examples use the v0.7.1 filenames. Adjust the version to match your download.

```bash
chmod +x guiHTOP-0.7.1.AppImage
./guiHTOP-0.7.1.AppImage
```

```bash
sudo apt install ./guihtop_0.7.1_amd64.deb
```

## Features

- Use **Single** for one host or **Multi** for a grid of hosts.
- Pick a skin such as **phone** for narrow screens, **win98** for a Windows 98 Task Manager look, or **vram** to see the process using the most VRAM on each GPU.
- Open the per-host process table to kill or renice processes on Linux. The table is hidden by default.
- Enable the optional read-only web view to monitor hosts from other devices on your network.

## Requirements

- Windows 10/11 or a 64-bit Linux desktop.
- An SSH server on each remote Linux host.
- Node.js and npm if you run the Electron app from source.

Sign in to remote hosts with a password or an SSH agent. To use the agent, start guiHTOP where `SSH_AUTH_SOCK` is set and leave the password blank. Saved passwords are encrypted using the system keyring or Windows protection. On Linux without a keyring such as GNOME Keyring or KWallet, enter the password again after a restart.

## Run it

From the repository root, install the dependencies and start Electron.

```bash
npm install
npm start
```

| To | Run |
| --- | --- |
| Try synthetic data without any hosts | `npm run dev:mock` |
| Run the tests | `npm test` |
| Build the installer on Windows | `npm run build` |
| Build the AppImage and `.deb` on Linux with gcc, make and python3 | `npm run build:linux` |

## Adding hosts

guiHTOP lists the local computer automatically. Follow these steps to add a remote Linux machine.

1. Open **Manage Hosts**.
2. Enter a label, the hostname or IP address, the username and the SSH port. Enter a password if using password login.
3. On first connection, compare the displayed SSH fingerprint with the server's fingerprint from a trusted source before confirming it.

## Web view

The web view is off by default. The toolbar shows its status when enabled.

> [!WARNING]
> Anyone on your network can open the Electron web view while it is running. Use it on a trusted home or office LAN and keep it off the public internet.

1. Start Electron with the web view enabled.

   ```bash
   npm start -- --web
   ```
2. Open `http://<this-pc>:17592/` from another device on the same network. Use the computer's IP address or hostname in place of `<this-pc>`.
3. If Windows Firewall blocks the connection, use the toolbar's web view control to allow access on private and domain networks. On Linux, open TCP port 17592 if your firewall blocks it.

The browser has read-only access. Add hosts and manage processes from the desktop. The web server refuses unknown hostnames and keeps SSH usernames, passwords, keys and process arguments out of browser samples.

## License

MIT. See [LICENSE](LICENSE).
