// Der Kern gegen ein nachgebautes Twitch und Google: Anmeldung, Mod-Prüfung, Kanäle, Upload mit Abbruch
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startExportMock } from './mock.mjs'

process.env.EXPORT_RETRY_MS = '10'
const { openCore } = await import('../lib/core.mjs')
const { setMock } = await import('../lib/oauth.mjs')
const { seconds } = await import('../lib/twitch.mjs')

let mock, core, folder, picked = '', free = 1e12
const wait = ms => new Promise(r => setTimeout(r, ms))
const start = (over = {}) => openCore({
  folder, configFile: join(folder, 'shinq-Export.json'), lock: s => Buffer.from(s).toString('hex'), unlock: s => Buffer.from(s, 'hex').toString(),
  openLink: async url => { fetch(url.replace('https://', mock.origin + '/')).catch(() => {}) },
  pickFile: async () => picked, freeSpace: async () => free,
  ytdlp: async () => ({ program: process.execPath, args: [fileURLToPath(new URL('fake-ytdlp.mjs', import.meta.url))] }),
  ...over,
})
const state = async () => (await core.call('state')).data
const idle = async () => { for (let i = 0; i < 400 && core.busy(); i++) await wait(25); assert.equal(core.busy(), false, 'Programm kommt nicht zur Ruhe') }
async function until(check) {
  for (let i = 0; i < 200; i++) { const [job] = (await state()).jobs; if (check(job)) return job; await wait(25) }
  assert.fail('Export wurde nicht fertig')
}
before(async () => { mock = await startExportMock(); setMock(mock.origin); folder = await mkdtemp(join(tmpdir(), 'shinq-export-')); core = await start() })
after(() => mock.close())

test('Dauer lesen', () => { assert.equal(seconds('3h8m33s'), 11313); assert.equal(seconds('45s'), 45) })
const SETUP = { twitchChannel: 'https://twitch.tv/ShinqLive', twitchClientId: 'abcdefghij123', googleClientId: '1.apps.googleusercontent.com', googleClientSecret: 'g' }
test('Einrichtung', async () => {
  assert.equal((await state()).ready, false)
  assert.match((await core.call('setup', { ...SETUP, googleClientId: 'x' })).error, /endet auf/)
  assert.equal((await core.call('setup', SETUP)).error, undefined)
  assert.equal((await state()).ready, true)
  assert.equal(JSON.parse(await readFile(join(folder, 'shinq-Export.json'), 'utf8')).twitchChannel, 'shinqlive')
})
test('Datei von Google einlesen', async () => {
  assert.equal((await core.call('googleFile')).data, null)
  picked = 'kein json'
  assert.match((await core.call('googleFile')).error, /nicht die Datei/)
  picked = JSON.stringify({ web: { client_id: 'a', client_secret: 'b' } })
  assert.match((await core.call('googleFile')).error, /Desktop-App/)
  picked = JSON.stringify({ installed: { client_id: 'a', client_secret: 'b' } })
  assert.deepEqual((await core.call('googleFile')).data, { googleClientId: 'a', googleClientSecret: 'b' })
})
test('nur Mods und der Streamer kommen rein', async () => {
  assert.match((await core.call('vods')).error, /melde dich bei Twitch an/)
  mock.login = 'fremd'
  assert.match((await core.call('loginTwitch')).error, /kein Mod/)
  assert.equal((await state()).me, '')
  mock.login = 'shinqlive'
  assert.equal((await core.call('loginTwitch')).error, undefined)
  mock.login = 'mia'
  assert.equal((await core.call('loginTwitch')).error, undefined)
  assert.equal((await state()).me, 'Mia')
})
test('YouTube-Kanäle verbinden und Ziel wechseln', async () => {
  mock.scope = 'x/youtube.readonly'
  assert.match((await core.call('connectYoutube')).error, /beide Häkchen/)
  mock.scope = 'x/youtube.upload x/youtube.readonly'
  assert.equal((await core.call('connectYoutube')).data, 'Shinq VODs')
  mock.channel = { id: 'UC_b', title: 'Zweitkanal' }
  await core.call('connectYoutube')
  assert.equal((await state()).target, 'UC_a')
  assert.ok((await core.call('target', 'UC_x')).error)
  await core.call('target', 'UC_b')
  assert.equal((await state()).target, 'UC_b')
  assert.doesNotMatch(JSON.stringify(await state()), /refresh|r-google/)
  assert.doesNotMatch(await readFile(join(folder, 'daten.json'), 'utf8'), /r-google|r-mia/, 'Anmeldungen liegen nur verschlüsselt auf der Platte')
})
const run = (over = {}) => core.call('start', { vod: '11', title: 'Minecraft', channel: 'UC_b', privacy: 'unlisted', ...over })
test('ungültige Exporte', async () => {
  for (const over of [{ vod: '99' }, { vod: '../x' }, { privacy: 'x' }, { channel: 'x' }, { title: ' ' }]) assert.ok((await run(over)).error)
  mock.live = true
  assert.match((await run({ vod: '22' })).error, /läuft noch/)
  assert.deepEqual((await core.call('vods')).data.vods.map(v => v.running), [true, false])
  mock.live = false
})
test('wer kein Mod mehr ist, kann nichts mehr starten', async () => {
  mock.mods.clear()
  assert.match((await run()).error, /kein Mod/)
  mock.mods.add('2')
})
test('Export läuft durch, auch wenn die Leitung abbricht', async () => {
  mock.drops = 2
  assert.equal((await run()).error, undefined)
  assert.match((await run()).error, /läuft schon/)
  const job = await until(j => j.status === 'done' || j.status === 'failed')
  assert.equal(job.status, 'done', job.error)
  const [up] = mock.uploads
  assert.equal(up.data.length, 40e6)
  assert.ok(up.data.every(b => b === 7))
  assert.deepEqual(up.meta.snippet.tags, ['twitch-vod-11'])
  assert.equal(up.meta.status.privacyStatus, 'unlisted')
  assert.match(up.meta.snippet.description, /20\.12\.2026/)
  await idle()
  assert.ok(!(await readdir(folder)).includes('vods'), 'Datei ist wieder gelöscht')
})
test('Haken: schon auf YouTube, egal wer es hochgeladen hat', async () => {
  const marks = async () => (await core.call('vods')).data.vods.map(v => v.uploaded.length)
  const video = { id: 'v1', title: 'ganz anders', tags: [], at: '2026-12-21T00:00:00Z', duration: 'PT1H' }
  mock.videos = [video]
  assert.deepEqual(await marks(), [0, 0])
  mock.videos = [{ ...video, tags: ['twitch-vod-22'] }]
  const { data } = await core.call('vods')
  assert.deepEqual(data.vods.map(v => v.uploaded), [[{ channel: 'Shinq VODs', video: 'v1' }, { channel: 'Zweitkanal', video: 'v1' }], []])
  mock.videos = [{ ...video, duration: 'PT3H8M34S' }]
  assert.deepEqual(await marks(), [2, 2], 'ohne Tag zählt die Länge')
  mock.videos = [{ ...video, duration: 'PT3H8M34S', at: '2026-12-01T00:00:00Z' }]
  assert.deepEqual(await marks(), [0, 0], 'älter als der Stream')
  mock.broken = true
  assert.deepEqual((await core.call('vods')).data.unchecked, ['Shinq VODs', 'Zweitkanal'], 'VODs kommen trotzdem')
  mock.broken = false
  mock.videos = []
})
test('Einladung mit Kanälen und Passwort', async () => {
  const { code, password, channels } = (await core.call('invite')).data
  assert.deepEqual(channels, ['Shinq VODs', 'Zweitkanal'])
  assert.match(password, /^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/)
  assert.doesNotMatch(Buffer.from(code.slice(7), 'base64url').toString('latin1'), /refresh|r-google|shinqlive/)
  const dir = await mkdtemp(join(tmpdir(), 'shinq-mod-'))
  const other = await start({ folder: dir, configFile: join(dir, 'c.json') })
  const join2 = (message, pw) => other.call('join', { message, password: pw })
  assert.match((await join2('Hallo', password)).error, /kein gültiger Code/)
  assert.match((await join2('shinq2-abc', password)).error, /kein gültiger Code/)
  assert.match((await join2(code, '')).error, /Gib das Passwort ein/)
  assert.match((await join2(code, 'falsch')).error, /Passwort stimmt nicht/)
  assert.match((await join2(code.slice(0, -4), password)).error, /nicht vollständig/)
  assert.deepEqual((await other.call('state')).data.channels, [])
  assert.equal((await join2(`Hier ist das Programm:\n${code}\nViel Spaß`, ` ${password.toUpperCase()} `)).error, undefined)
  const s = (await other.call('state')).data
  assert.deepEqual(s.channels.map(c => [c.id, c.shared]), [['UC_a', true], ['UC_b', true]])
  assert.equal(s.target, 'UC_b')
  // Der Mod kann damit wirklich arbeiten
  await other.call('loginTwitch')
  assert.deepEqual((await other.call('vods')).data.unchecked, [])
  assert.deepEqual((await other.call('invite')).data.channels, [], 'fremde Kanäle gibt er nicht weiter')
  // Trennen beim Mod entzieht den anderen nichts, beim Besitzer schon
  mock.revokes = 0
  await other.call('disconnect', 'UC_a')
  assert.equal(mock.revokes, 0)
  // Alte Einladung ohne Passwort geht weiter
  const old = 'shinq1-' + Buffer.from(JSON.stringify(Object.values((await state()).config))).toString('base64url')
  assert.equal((await join2(old)).error, undefined)
})
test('Update: alte Einrichtung neben dem Programm wird übernommen', async () => {
  const old = await mkdtemp(join(tmpdir(), 'shinq-alt-')), fresh = await mkdtemp(join(tmpdir(), 'shinq-neu-'))
  await writeFile(join(old, 'c.json'), await readFile(join(folder, 'shinq-Export.json')))
  const updated = await start({ folder: fresh, configFile: join(fresh, 'c.json'), oldConfigFile: join(old, 'c.json') })
  assert.equal((await updated.call('state')).data.ready, true)
  assert.match(await readFile(join(fresh, 'c.json'), 'utf8'), /shinqlive/)
})
test('zu wenig Platz auf der Festplatte', async () => {
  free = 1e9
  await run({ vod: '22' })
  assert.match((await until(j => j.status === 'failed')).error, /etwa 25 GB müssen auf dem PC frei sein/)
  await idle()
  free = 1e12
})
test('Abbrechen', async () => {
  const { data: id } = await run({ vod: '22' })
  await until(j => j.status === 'download')
  await core.call('cancel', id)
  await idle()
  assert.equal((await until(() => true)).status, 'canceled')
  assert.equal(mock.uploads.length, 1)
})
test('nach dem Neustart ist alles noch da, Unterbrochenes gilt als Fehler', async () => {
  const file = join(folder, 'daten.json'), data = JSON.parse(await readFile(file, 'utf8'))
  data.jobs[0].status = 'upload'
  await writeFile(file, JSON.stringify(data))
  core = await start()
  const s = await state()
  assert.equal(s.me, 'Mia')
  assert.equal(s.target, 'UC_b')
  assert.equal(s.jobs[0].status, 'failed')
  assert.equal((await core.call('vods')).data.vods.length, 2)
})
test('kaputte Datei: die Sicherung springt ein', async () => {
  await writeFile(join(folder, 'daten.json'), '{"halb')
  core = await start()
  assert.equal((await state()).me, 'Mia')
  assert.equal((await state()).channels.length, 2)
  assert.ok((await readdir(folder)).includes('daten.json.defekt'))
})
test('Kanal trennen', async () => {
  mock.revokes = 0
  await core.call('disconnect', 'UC_b')
  assert.equal(mock.revokes, 1)
  assert.equal((await state()).target, '')
  assert.deepEqual((await state()).channels.map(c => c.id), ['UC_a'])
})
