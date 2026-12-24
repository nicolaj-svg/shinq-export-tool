// Kern des Programms: Anmeldungen, Kanäle und die Warteschlange. Kennt Electron nicht, damit er sich testen lässt.
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as twitch from './twitch.mjs'
import * as google from './google.mjs'
import { seal, unseal } from './invite.mjs'
import { config, configured, DEFAULTS, fail, forget } from './oauth.mjs'

const PRIVACY = ['private', 'unlisted', 'public']
const active = job => ['waiting', 'download', 'upload'].includes(job.status)
const text = e => (e.known ? e.message : 'Etwas ist schiefgelaufen')

// folder: Datenordner, configFile: Zugangsdaten der Apps, lock/unlock: Verschlüsselung (null, wenn es keine gibt)
export async function openCore({ folder, configFile, lock, unlock, openLink, ytdlp, pickFile, onBusy = () => {}, freeSpace = async path => { const { bavail, bsize } = await statfs(path); return bavail * bsize } }) {
  const file = join(folder, 'daten.json'), TEMP = join(folder, 'vods')
  await mkdir(folder, { recursive: true })
  // Eine kaputte Datei wird nie überschrieben, sondern beiseitegelegt. Dann gilt die Sicherung vom letzten Start.
  const read = async path => {
    let content
    try { content = await readFile(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e }
    try { return JSON.parse(content) } catch { await rename(path, path + '.defekt'); return null }
  }
  const load = async path => {
    const data = await read(path)
    if (data) await copyFile(path, path + '.sicherung')
    return data ?? await read(path + '.sicherung')
  }
  const known = await load(configFile)
  if (known) for (const key of Object.keys(config)) if (typeof known[key] === 'string') config[key] = known[key]
  const stored = await load(file) ?? {}
  let secret = {}
  try { if (stored.secret && unlock) secret = JSON.parse(unlock(stored.secret)) } catch (e) {
    console.error('Anmeldungen nicht lesbar:', e.message)
    await copyFile(file, file + '.gesperrt')
  }
  const db = { twitch: null, channels: [], ...secret, target: stored.target ?? '', jobs: stored.jobs ?? [] }

  let writing = Promise.resolve()
  const save = () => {
    const data = JSON.stringify({ target: db.target, jobs: db.jobs, secret: lock ? lock(JSON.stringify({ twitch: db.twitch, channels: db.channels })) : undefined })
    const write = writing.then(async () => { await writeFile(file + '.tmp', data, { mode: 0o600 }); await rename(file + '.tmp', file) })
    writing = write.catch(() => {})
    return write
  }
  const channel = id => db.channels.find(c => c.id === id)
  const account = () => {
    if (!db.twitch || db.twitch.broken) throw fail('Bitte melde dich bei Twitch an')
    return db.twitch
  }

  // Beim Start und vor jedem Export: noch Mod?
  let source = null
  async function check() {
    source = await twitch.moderates(account(), save)
    if (!source) throw fail(`${db.twitch.name} ist kein Mod bei ${config.twitchChannel}`)
    return source
  }

  let stopLogin = null
  async function login(job) {
    stopLogin?.abort()
    const stop = stopLogin = new AbortController()
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(6e5)])
    try { return await job(signal) } catch (e) {
      if (signal.aborted) throw fail(stop.signal.aborted ? 'Anmeldung abgebrochen' : 'Die Anmeldung hat zu lange gedauert. Versuch es noch einmal.')
      throw e
    }
  }

  const actions = {
    state: () => ({
      ready: configured(), config: { ...config },
      me: db.twitch && !db.twitch.broken ? db.twitch.name : '', twitchChannel: config.twitchChannel, target: db.target,
      channels: db.channels.map(({ id, title, broken, shared }) => ({ id, title, broken: Boolean(broken), shared: Boolean(shared) })), jobs: db.jobs.slice(0, 20),
    }),
    async setup(input) {
      const next = {}
      for (const key of Object.keys(config)) next[key] = String(input?.[key] ?? '').trim()
      next.twitchChannel = next.twitchChannel.replace(/^(https?:\/\/)?(www\.)?twitch\.tv\//i, '').replace(/^@/, '').toLowerCase()
      if (!/^\w{2,25}$/.test(next.twitchChannel)) throw fail('Dieser Twitch-Kanal sieht nicht richtig aus')
      if (!/^\w{10,60}$/.test(next.twitchClientId)) throw fail('Die Twitch Client-ID sieht nicht richtig aus')
      if (!/\.apps\.googleusercontent\.com$/.test(next.googleClientId)) throw fail('Die Google Client-ID endet auf .apps.googleusercontent.com')
      if (!next.googleClientSecret) throw fail('Das Google Client-Secret fehlt')
      await writeFile(configFile, JSON.stringify(next, null, 2), { mode: 0o600 })
      if (next.twitchClientId !== config.twitchClientId) db.twitch = null
      // Zugänge gelten nur für die Google-App, mit der sie erteilt wurden
      if (next.googleClientId !== config.googleClientId) for (const c of db.channels) c.broken = true
      Object.assign(config, next)
      source = null
      await save()
    },
    // Packt die eigenen Kanäle mit ein. Kanäle, die man selbst per Einladung bekommen hat, gibt niemand weiter.
    invite() {
      if (!configured()) throw fail('Richte das Programm zuerst ein')
      const own = db.channels.filter(c => !c.shared && !c.broken)
      return { ...seal({ config: Object.values(config), target: db.target, channels: own.map(({ id, title, refresh }) => ({ id, title, refresh })) }), channels: own.map(c => c.title) }
    },
    async join({ message, password } = {}) {
      const invite = unseal(message, password), keys = Object.keys(config)
      if (!Array.isArray(invite?.config) || invite.config.length !== keys.length) throw fail('In dem Text steckt kein gültiger Code. Kopier die ganze Nachricht vom Streamer.')
      await actions.setup(Object.fromEntries(keys.map((key, i) => [key, invite.config[i]])))
      const got = (invite.channels ?? []).filter(c => [c?.id, c?.title, c?.refresh].every(x => typeof x === 'string' && x))
      for (const { id, title, refresh } of got) {
        const known = channel(id)
        if (known && !known.shared && !known.broken) continue // selbst verbunden, das bleibt
        const next = { id, title, refresh, broken: false, shared: true }
        if (known) Object.assign(known, next)
        else db.channels.push(next)
      }
      if (!channel(db.target)) db.target = channel(invite.target)?.id ?? got[0]?.id ?? ''
      await save()
    },
    // Liest Client-ID und Client-Secret aus der Datei von Google. Leer, wenn niemand eine ausgewählt hat.
    async googleFile() {
      const content = await pickFile()
      if (!content) return null
      let data = null
      try { data = JSON.parse(content) } catch { /* unten */ }
      if (data?.web) throw fail('Das ist ein Client vom falschen Typ. Erstell bei Google einen neuen und wähl „Desktop-App“.')
      if (!data?.installed?.client_id || !data.installed.client_secret) throw fail('Das ist nicht die Datei von Google. Sie heißt „client_secret_….json“ und liegt meist unter Downloads.')
      return { googleClientId: data.installed.client_id, googleClientSecret: data.installed.client_secret }
    },
    loginTwitch: () => login(async signal => {
      const found = await twitch.signIn(openLink, signal)
      if (!await twitch.moderates(found, async () => {})) throw fail(`${found.name} ist kein Mod bei ${config.twitchChannel}`)
      db.twitch = found
      source = null
      await save()
    }),
    connectYoutube: () => login(async signal => {
      const found = await google.signIn(openLink, signal)
      const known = channel(found.id)
      if (known) Object.assign(known, found, { shared: false })
      else db.channels.push(found)
      db.target ||= found.id
      await save()
      return found.title
    }),
    cancelLogin: () => { stopLogin?.abort() },
    async logout() { if (db.twitch) forget('Twitch', db.twitch); db.twitch = source = null; await save() },
    // Dazu, auf welchen verbundenen Kanälen ein VOD schon liegt, egal wer es hochgeladen hat
    async vods() {
      const [list, ...checks] = await Promise.all([
        (async () => twitch.vods(account(), save, source ?? await check()))(),
        ...db.channels.map(async c => ({ c, videos: c.broken ? null : await google.uploads(c, save).catch(e => { console.error(c.title, e.message); return null }) })),
      ])
      return {
        vods: list.map(v => ({ ...v, uploaded: checks.flatMap(({ c, videos }) => { const hit = videos?.find(x => google.matches(x, v)); return hit ? [{ channel: c.title, video: hit.id }] : [] }) })),
        unchecked: checks.filter(x => !x.videos).map(x => x.c.title),
      }
    },
    // Alles auf diesem PC vergessen, auch die Sicherungen. Bei Google bleibt der Zugriff bestehen, sonst flögen auch die Mods raus.
    async reset() {
      for (const job of db.jobs) if (active(job)) cancel(job)
      stopLogin?.abort()
      if (db.twitch) forget('Twitch', db.twitch)
      for (const c of db.channels) forget('Google', c)
      Object.assign(db, { twitch: null, channels: [], target: '', jobs: [] })
      Object.assign(config, DEFAULTS)
      source = null
      await save()
      await Promise.all([configFile, file].flatMap(x => ['.sicherung', '.defekt', '.gesperrt'].map(y => rm(x + y, { force: true }))))
      await rm(configFile, { force: true })
    },
    async target(id) {
      if (!channel(id)) throw fail('Diesen Kanal gibt es nicht')
      db.target = id
      await save()
    },
    async disconnect(id) {
      const gone = channel(id)
      if (!gone) throw fail('Diesen Kanal gibt es nicht')
      for (const job of db.jobs) if (active(job) && job.channel === id) cancel(job)
      db.channels = db.channels.filter(c => c !== gone)
      if (db.target === id) db.target = ''
      await save()
      if (!gone.shared) await google.revoke(gone) // sonst flögen alle anderen Mods mit raus
    },
    async start({ vod: id, title, channel: to, privacy } = {}) {
      const goal = channel(to)
      if (!goal || goal.broken) throw fail(goal ? 'Dieser Kanal muss neu verbunden werden' : 'Wähl einen YouTube-Kanal aus')
      if (!/^\d{1,20}$/.test(String(id))) throw fail('Dieses VOD gibt es nicht')
      if (!PRIVACY.includes(privacy)) throw fail('Wähl eine Sichtbarkeit aus')
      title = String(title ?? '').replace(/[<>]/g, '').trim()
      if (!title || title.length > 100) throw fail('Der Titel braucht 1 bis 100 Zeichen')
      const vod = await twitch.vod(account(), save, await check(), String(id))
      if (vod.seconds > 12 * 3600) throw fail('YouTube nimmt höchstens 12 Stunden lange Videos an')
      if (db.jobs.some(j => active(j) && j.vod === vod.id && j.channel === to)) throw fail('Dieser Export läuft schon')
      const job = { id: randomBytes(6).toString('hex'), vod: vod.id, date: vod.date, seconds: vod.seconds, twitchChannel: config.twitchChannel, title, privacy, channel: to, channelTitle: goal.title, at: new Date().toISOString(), status: 'waiting', progress: 0 }
      const old = db.jobs.filter(j => !active(j)).slice(0, 100)
      db.jobs = [job, ...db.jobs.filter(j => active(j) || old.includes(j))]
      await save()
      work()
      return job.id
    },
    async cancel(id) {
      const job = db.jobs.find(j => j.id === id && active(j))
      if (!job) throw fail('Dieser Export läuft nicht mehr')
      cancel(job)
      await save()
    },
  }

  // ---------- Warteschlange: immer ein Export nach dem anderen ----------
  let current = null
  function cancel(job) {
    job.status = 'canceled'
    if (current?.job === job) current.stop.abort()
  }
  async function work() {
    if (current) return
    const job = db.jobs.findLast(j => j.status === 'waiting')
    onBusy(Boolean(job))
    if (!job) return
    const stop = new AbortController()
    current = { job, stop }
    try { await run(job, stop.signal) } catch (e) {
      if (job.status !== 'canceled') {
        if (!e.known) console.error(e)
        Object.assign(job, { status: 'failed', error: text(e) })
      }
    }
    await rm(TEMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(e => console.error('Aufräumen:', e.message))
    await save().catch(e => console.error('Speichern:', e.message))
    current = null
    work()
  }
  async function run(job, signal) {
    const step = async status => { signal.throwIfAborted(); Object.assign(job, { status, progress: 0 }); await save() }
    const options = { signal, onProgress: n => { job.progress = Math.min(1, n) } }
    await step('download')
    await rm(TEMP, { recursive: true, force: true })
    await mkdir(TEMP, { recursive: true })
    // Rund 1 MB pro Sekunde, und beim Umpacken liegt das Video kurz doppelt da
    if (await freeSpace(TEMP) < job.seconds * 2.2e6) throw fail(`Zu wenig Speicherplatz: etwa ${Math.ceil(job.seconds * 2.2e6 / 1e9)} GB müssen auf dem PC frei sein`)
    const video = join(TEMP, job.id + '.mp4')
    await twitch.download(await ytdlp(), job.vod, video, options)
    await step('upload')
    const to = channel(job.channel)
    if (!to) throw fail('Der Kanal ist nicht mehr verbunden')
    const day = new Date(job.date).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })
    const videoId = await google.upload(to, save, video, { vod: job.vod, title: job.title, privacy: job.privacy, description: `Stream vom ${day}\nhttps://www.twitch.tv/${job.twitchChannel}` }, options)
    Object.assign(job, { status: 'done', progress: 1, videoId })
    await save()
  }

  // Nach dem Schließen mittendrin: als Fehler zeigen, damit nichts doppelt hochgeladen wird. Wartendes läuft weiter.
  for (const job of db.jobs) if (['download', 'upload'].includes(job.status)) Object.assign(job, { status: 'failed', error: 'Das Programm wurde dabei geschlossen. Prüf auf YouTube, ob das Video da ist, und starte sonst neu.' })
  await rm(TEMP, { recursive: true, force: true }).catch(() => {})
  work()

  return {
    busy: () => current !== null || db.jobs.some(active),
    stop: () => current?.stop.abort(),
    async call(name, input) {
      if (!Object.hasOwn(actions, name)) return { error: 'Gibt es nicht' }
      try { return { data: await actions[name](input) } } catch (e) {
        if (!e.known) console.error(e)
        return { error: text(e) }
      }
    },
  }
}
