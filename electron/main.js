'use strict'

const { app, BrowserWindow, Menu, shell, dialog, nativeTheme } = require('electron')
const path = require('path')

const isDev = process.env.NODE_ENV === 'development'
const DEV_URL = 'http://localhost:5173'

// Force dark mode
nativeTheme.themeSource = 'dark'

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 600,
    minHeight: 400,
    // macOS native titlebar with traffic lights
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 17 },
    // Windows / Linux fallback
    frame: process.platform !== 'darwin',
    backgroundColor: '#0e0e10',
    show: false,
    icon: path.join(__dirname, '../public/icons/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // Show once ready to avoid white flash
  win.once('ready-to-show', () => win.show())

  if (isDev) {
    win.loadURL(DEV_URL)
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  // Open external links in the system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  return win
}

function buildMenu() {
  const isMac = process.platform === 'darwin'
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: (_, win) => win?.webContents.executeJavaScript('doSave && doSave()'),
        },
        {
          label: 'Load',
          accelerator: 'CmdOrCtrl+O',
          click: (_, win) => win?.webContents.executeJavaScript('doLoadPre && doLoadPre()'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: (_, win) => win?.webContents.executeJavaScript('doUndo && doUndo()'),
        },
        {
          label: 'Redo',
          accelerator: 'CmdOrCtrl+Shift+Z',
          click: (_, win) => win?.webContents.executeJavaScript('doRedo && doRedo()'),
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Fit Canvas',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: (_, win) => win?.webContents.executeJavaScript('fitObjs && fitObjs()'),
        },
        {
          label: 'Reset View',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: (_, win) => win?.webContents.executeJavaScript('resetView && resetView()'),
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        ...(isDev ? [{ role: 'toggleDevTools' }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front' },
        ] : [{ role: 'close' }]),
      ],
    },
  ]
  return Menu.buildFromTemplate(template)
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(buildMenu())
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Security: block navigation away from allowed origins
app.on('web-contents-created', (_, contents) => {
  contents.on('will-navigate', (event, url) => {
    const allowed = isDev ? DEV_URL : `file://${path.join(__dirname, '../dist')}`
    if (!url.startsWith(allowed) && !url.startsWith('file://')) {
      event.preventDefault()
    }
  })
})
