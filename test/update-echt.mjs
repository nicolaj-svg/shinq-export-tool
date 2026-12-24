// Startet eine alte, fertig gebaute Version, klickt auf „Jetzt aktualisieren“ und wartet, bis die neue läuft.
// node test/update-echt.mjs <altes Programm> <neue Datei> <Name im Release> [weitere Argumente]
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [program, fresh, name, ...args] = process.argv.slice(2)
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const digest = 'sha256:' + createHash('sha256').update(await readFile(fresh)).digest('hex'), { size } = await stat(fresh)
// Dieselbe Adresse steckt der Workflow als updateFeed in die alte Version
createServer((req, res) => {
  if (req.url === '/datei') return createReadStream(fresh).pipe(res)
  res.end(JSON.stringify({ tag_name: 'v' + version, assets: [{ name, digest, size, browser_download_url: 'http://127.0.0.1:8123/datei' }] }))
}).listen(8123, '127.0.0.1')

// Jeder Start sucht sich einen freien Anschluss und schreibt ihn in diese Datei. Ein fester bliebe nach dem Update von der alten Version belegt.
const settings = process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
const pages = async () => {
  const [port] = (await readFile(join(settings, 'shinq Export', 'DevToolsActivePort'), 'utf8')).split('\n')
  return (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(2000) })).json()
}
async function evaluate(expression) {
  const [page] = (await pages()).filter(p => p.type === 'page')
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(reject, 3000, new Error('keine Antwort'))
      socket.onerror = reject
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
      socket.onmessage = m => resolve(JSON.parse(m.data).result.result.value)
    })
  } finally { socket.close() }
}
async function until(what, expression, seconds) {
  let seen
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    seen = await evaluate(expression).catch(e => e?.message ?? 'Fehler')
    if (seen === true) return console.log('✓', what)
    await new Promise(r => setTimeout(r, 500))
  }
  console.error('✗', what, '| zuletzt:', seen, '|', await evaluate("document.querySelector('#update').innerText").catch(() => ''))
  process.exit(1)
}
spawn(program, ['--remote-debugging-port=0', ...args], { stdio: 'inherit', detached: true }).unref()
await until('alte Version läuft', "document.querySelector('#version').textContent === 'Version 0.0.1'", 90)
await until('Update wird angezeigt', "!document.querySelector('#update').hidden", 20)
await evaluate("document.querySelector('#update-now').click()")
if (process.platform === 'win32') {
  // Der Installer startet die neue Version ohne unsere Argumente, den Rest prüft deshalb der Workflow
  for (const end = Date.now() + 120000; Date.now() < end;) {
    const closed = await pages().then(() => false, () => true)
    if (closed) { console.log('✓ alte Version hat sich für das Update beendet'); process.exit(0) }
    await new Promise(r => setTimeout(r, 500))
  }
  console.error('✗ Update startet nicht:', await evaluate("document.querySelector('#update').innerText").catch(() => ''))
  process.exit(1)
}
await until('neue Version läuft', `document.querySelector('#version').textContent === 'Version ${version}'`, 60)
process.exit(0)
