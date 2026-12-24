// Fenster und Zugriff auf Windows. Alles läuft auf diesem PC, das Programm spricht nur mit Twitch und Google.
import { app, BrowserWindow, clipboard, dialog, ipcMain, powerSaveBlocker, safeStorage, shell } from 'electron'
import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { openCore } from './lib/core.mjs'
import { setMock } from './lib/oauth.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
if (!app.isPackaged) { // nur für Tests
  if (process.env.SHINQ_DATA) app.setPath('userData', process.env.SHINQ_DATA)
  if (process.env.SHINQ_MOCK) setMock(process.env.SHINQ_MOCK)
}
if (!app.requestSingleInstanceLock()) app.exit()

const TOOLS = app.isPackaged ? join(process.resourcesPath, 'tools') : join(HERE, 'tools')
const folder = app.getPath('userData')

// yt-dlp liegt als Kopie im Datenordner, damit es sich vor jedem Export selbst aktualisieren kann.
async function ytdlp() {
  if (!app.isPackaged && process.env.SHINQ_YTDLP) return { program: process.env.SHINQ_YTDLP }
  const ending = process.platform === 'win32' ? '.exe' : ''
  const program = join(folder, 'yt-dlp' + ending)
  if (!await stat(program).catch(() => null)) { await mkdir(folder, { recursive: true }); await copyFile(join(TOOLS, 'yt-dlp' + ending), program + '.neu'); await chmod(program + '.neu', 0o755); await rename(program + '.neu', program) }
  await promisify(execFile)(program, ['--ignore-config', '-U'], { timeout: 90000, windowsHide: true }).catch(e => console.error('yt-dlp-Update:', e.message))
  return { program, ffmpeg: join(TOOLS, 'ffmpeg' + ending) }
}

// Nur diese Seiten darf das Programm im Browser öffnen
const ALLOWED = ['id.twitch.tv', 'www.twitch.tv', 'accounts.google.com', 'youtu.be', 'dev.twitch.tv', 'console.cloud.google.com', 'github.com']
async function openLink(link) {
  const url = new URL(link)
  if (url.protocol !== 'https:' || !ALLOWED.includes(url.hostname)) throw new Error('Link nicht erlaubt: ' + url.hostname)
  await shell.openExternal(url.href)
}

// Die Datei, die Google beim Anlegen des Clients zum Herunterladen anbietet
async function pickFile() {
  const { filePaths: [file] } = await dialog.showOpenDialog(win, { title: 'Datei von Google auswählen', defaultPath: app.getPath('downloads'), properties: ['openFile'], filters: [{ name: 'Datei von Google', extensions: ['json'] }] })
  return file ? readFile(file, 'utf8') : ''
}

// Gibt es eine neuere Version? Solange das Repository privat ist, bekommt das Programm keine Antwort und schweigt.
const REPO = 'nicolaj-svg/shinq-export-tool'
async function newer() {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { signal: AbortSignal.timeout(10000) })
    const latest = res.ok ? String((await res.json()).tag_name).replace(/^v/, '') : ''
    return latest.localeCompare(app.getVersion(), 'en', { numeric: true }) > 0 ? latest : ''
  } catch { return '' }
}

let win, core, blocker = null
app.on('second-instance', () => { win?.restore(); win?.focus() })
app.on('window-all-closed', () => app.quit())
// Nicht mit await auf oberster Ebene: Electron wird erst bereit, wenn diese Datei fertig geladen ist.
app.whenReady().then(main).catch(e => { console.error(e); dialog.showErrorBox('shinq Export startet nicht', e.message); app.exit(1) })

async function main() {
  // Linux ohne Schlüsselbund (z. B. Arch mit Hyprland oder Sway): Anmeldungen trotzdem behalten, geschützt nur durch die Dateirechte
  if (process.platform === 'linux' && !safeStorage.isEncryptionAvailable()) safeStorage.setUsePlainTextEncryption(true)
  const canLock = safeStorage.isEncryptionAvailable()
  core = await openCore({
    folder, openLink, ytdlp, pickFile,
    // Alles liegt im Datenordner des Benutzers, nichts neben dem Programm. Ein Update tauscht nur das Programm.
    configFile: join(folder, 'shinq-Export.json'),
    oldConfigFile: process.env.PORTABLE_EXECUTABLE_DIR ? join(process.env.PORTABLE_EXECUTABLE_DIR, 'shinq-Export.json') : '',
    // Das System verschlüsselt die Anmeldungen für das eigene Konto. Geht das nicht, gelten sie nur bis zum Schließen.
    lock: canLock ? value => safeStorage.encryptString(value).toString('base64') : null,
    unlock: canLock ? value => safeStorage.decryptString(Buffer.from(value, 'base64')) : null,
    // Der PC darf während eines Exports nicht einschlafen
    onBusy(busy) {
      if (busy && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
      if (!busy && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null }
    },
  })

  ipcMain.handle('call', async (_, name, input) => {
    const result = await core.call(String(name), input)
    if (['loginTwitch', 'connectYoutube'].includes(name)) { win?.show(); win?.focus() }
    return result
  })
  ipcMain.handle('update', newer)
  ipcMain.handle('copy', (_, text) => clipboard.writeText(String(text)))
  ipcMain.handle('open', (_, link) => openLink(link))

  win = new BrowserWindow({
    width: 900, height: 820, minWidth: 420, minHeight: 480, backgroundColor: '#0b1120', icon: process.platform === 'linux' ? join(HERE, 'icon.png') : undefined, title: 'shinq Export',
    webPreferences: { preload: join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_, __, done) => done(false))
  win.on('close', e => {
    if (core.busy() && dialog.showMessageBoxSync(win, { type: 'warning', message: 'Ein Export läuft noch', detail: 'Wenn du das Programm schließt, bricht er ab.', buttons: ['Weiterlaufen lassen', 'Trotzdem schließen'], defaultId: 0, cancelId: 0, noLink: true }) === 0) e.preventDefault()
  })
  win.on('closed', () => { win = null })
  app.on('will-quit', () => core.stop())
  win.loadFile('index.html')
}
