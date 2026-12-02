const { contextBridge, ipcRenderer } = require('electron')

// Flags main.js forwarded via webPreferences.additionalArguments. Plain booleans only.
const features = Object.freeze({
  claude: process.argv.includes('--feature-claude'),
  sshAgent: process.argv.includes('--feature-ssh-agent'),
})

contextBridge.exposeInMainWorld('guiHTOP', {
  features,
  onData: (cb) => ipcRenderer.on('sys-data', (_e, data) => cb(data)),
  onClaudeUsage: (cb) => ipcRenderer.on('claude-usage', (_e, data) => cb(data)),
  onClaudeSwap: (cb) => ipcRenderer.on('claude-swap', (_e, data) => cb(data)),
  onHostList: (cb) => ipcRenderer.on('host-list', (_e, hosts) => cb(hosts)),
  getHosts: () => ipcRenderer.invoke('get-hosts'),
  addHost: (config) => ipcRenderer.invoke('add-host', config),
  removeHost: (label) => ipcRenderer.invoke('remove-host', label),
  editHost: (label, config) => ipcRenderer.invoke('edit-host', label, config),
  killProcess: (label, pid, signal) => ipcRenderer.invoke('kill-process', label, pid, signal),
  reniceProcess: (label, pid, niceValue) => ipcRenderer.invoke('renice-process', label, pid, niceValue),
  getWebStatus: () => ipcRenderer.invoke('get-web-status'),
  getWebFirewall: () => ipcRenderer.invoke('web-firewall-check'),
  allowWebFirewall: () => ipcRenderer.invoke('web-firewall-allow'),
  isWeb: false,
})
