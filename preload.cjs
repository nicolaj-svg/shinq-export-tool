const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('shinq', { call: (name, input) => ipcRenderer.invoke('call', name, input), open: link => ipcRenderer.invoke('open', link) })
