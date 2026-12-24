// Updater: fragt beim Start das Repository nach dem neuesten Release, lädt es herunter und tauscht das Programm aus.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chmod, open, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fail } from './oauth.mjs'

// Wie das Programm installiert ist, bestimmt, welche Datei es braucht
export function installKind(env = process.env, platform = process.platform) {
  if (platform === 'win32') return { asset: 'shinq-Export-Setup.exe', setup: true }
  if (platform === 'linux' && env.APPIMAGE) return { asset: 'shinq-Export.AppImage', target: env.APPIMAGE }
  if (platform === 'linux') return { asset: 'shinq-Export-arch.pkg.tar.xz', pacman: true }
  return null
}

const parts = version => String(version).replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0)
export function isNewer(a, b) {
  const x = parts(a), y = parts(b)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

export async function check(feed, version, asset) {
  const res = await fetch(feed, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error('GitHub antwortet mit ' + res.status)
  const release = await res.json()
  if (!isNewer(release.tag_name, version)) return null
  const file = release.assets?.find(a => a.name === asset)
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(file?.digest ?? '')?.[1]
  return file && sha256 ? { version: release.tag_name.replace(/^v/, ''), url: file.browser_download_url, size: file.size, sha256 } : null
}

// Schreibt erst in eine Nebendatei und prüft die Prüfsumme. Vorher wird am Programm nichts angefasst.
export async function download({ url, size, sha256 }, to, onProgress = () => {}) {
  const hash = createHash('sha256')
  const file = await open(to, 'w').catch(() => { throw fail('In den Ordner des Programms lässt sich nichts schreiben. Leg es zum Beispiel unter Dokumente ab.') })
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30 * 60000) })
    if (!res.ok) throw new Error('Antwort ' + res.status)
    let done = 0
    for await (const chunk of res.body) {
      hash.update(chunk)
      await file.writeFile(chunk)
      onProgress((done += chunk.length) / size)
    }
  } catch (e) {
    await file.close()
    await rm(to, { force: true })
    console.error('Update:', e.message)
    throw fail('Das Update ließ sich nicht herunterladen. Versuch es später noch einmal.')
  }
  await file.close()
  if (hash.digest('hex') !== sha256) { await rm(to, { force: true }); throw fail('Das heruntergeladene Update ist beschädigt. Versuch es noch einmal.') }
}

// Tauscht das AppImage aus. Geht etwas schief, bleibt das alte.
export async function swap(target, fresh) {
  const old = target + '.alt'
  await rm(old, { force: true })
  await rename(target, old)
  try { await rename(fresh, target) } catch (e) { await rename(old, target); throw e }
}

export async function install(update, { asset, target, setup }, folder, onProgress) {
  if (target) {
    const fresh = target + '.neu'
    await download(update, fresh, onProgress)
    await chmod(fresh, 0o755)
    await swap(target, fresh).catch(e => { console.error('Update:', e.message); throw fail('Das Programm ließ sich nicht austauschen. Lade die neue Version von Hand herunter.') })
    // Erst starten, wenn das alte AppImage ganz beendet ist und seinen Ordner aufgeräumt hat. process.ppid ist sein Starter.
    const wait = 'for p in "$1" "$2"; do while [ "$p" -gt 1 ] && kill -0 "$p" 2>/dev/null; do sleep 0.2; done; done; shift 2; exec "$@"'
    return () => spawn('/bin/sh', ['-c', wait, 'sh', String(process.pid), String(starter()), target, ...process.argv.slice(1)], { detached: true, stdio: 'ignore', cwd: homedir(), env: cleanEnv() }).unref()
  }
  if (setup) {
    // Der Installer wartet, bis dieses Programm zu ist, und startet dann die neue Version
    const file = join(folder, asset)
    await download(update, file, onProgress)
    return () => spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
  }
  // Arch: pacman braucht Administratorrechte, pkexec fragt mit einem Fenster nach dem Passwort
  const file = join(folder, asset)
  await download(update, file, onProgress)
  await promisify(execFile)('pkexec', ['pacman', '-U', '--noconfirm', file]).catch(e => {
    console.error('Update:', e.stderr || e.message)
    throw fail(`Installier das Update im Terminal: sudo pacman -U "${file}"`)
  })
  await rm(file, { force: true })
  return null
}
// Reste vom letzten Update
export const cleanUp = ({ asset, target }, folder) => Promise.all((target ? [target + '.alt', target + '.neu'] : [join(folder, asset)]).map(x => rm(x, { force: true, maxRetries: 5, retryDelay: 1000 }).catch(() => {})))

// Der Elternprozess, aber nur, wenn er das AppImage selbst ist und nicht etwa das Terminal oder der Desktop
function starter() {
  try { return readFileSync(`/proc/${process.ppid}/cmdline`, 'utf8').split('\0')[0].endsWith('.AppImage') ? process.ppid : 0 } catch { return 0 }
}
// Die neue Version soll ihre eigenen Pfade setzen und nicht die der alten erben
function cleanEnv() {
  const env = { ...process.env }, { APPDIR } = env
  for (const key of Object.keys(env)) {
    if (/^(APPIMAGE|APPDIR|ARGV0|OWD)$/.test(key)) delete env[key]
    else if (APPDIR && env[key].includes(APPDIR)) {
      env[key] = env[key].split(':').filter(x => x && !x.startsWith(APPDIR)).join(':')
      if (!env[key]) delete env[key]
    }
  }
  return env
}
