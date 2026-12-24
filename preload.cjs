const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('shinq', { call: (name, input) => ipcRenderer.invoke('call', name, input), update: () => ipcRenderer.invoke('update'), copy: text => ipcRenderer.invoke('copy', text), open: link => ipcRenderer.invoke('open', link) })
