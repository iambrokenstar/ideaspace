'use strict'

const { contextBridge, ipcRenderer } = require('electron')

// Expose a minimal, safe API to the renderer
contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  // Let the app know it's running inside Electron
  isElectron: true,
})
