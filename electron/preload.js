const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  runCommand: (scriptPath, command) =>
    ipcRenderer.invoke('server:command', { scriptPath, command }),
  updateServer: (scriptPath) =>
    ipcRenderer.invoke('server:update', { scriptPath }),
  runPortForwardAdmin: (command) =>
    ipcRenderer.invoke('system:run-port-forward-admin', { command }),
  streamLogs: (scriptPath) =>
    ipcRenderer.send('server:stream-log', { scriptPath }),
  onLogData: (callback) =>
    ipcRenderer.on('log:data', (_, data) => callback(data)),

  close: () => ipcRenderer.send('window:close'),
  closeAndShutdown: () => ipcRenderer.send('window:close-and-shutdown'),
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
})