// YouTube: Kanal verbinden und Videos in Stücken hochladen. Bricht die Leitung ab, geht es beim letzten Stück weiter.
import { createHash, randomBytes } from 'node:crypto'
import { open } from 'node:fs/promises'
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { accessToken, at, config, fail, post, remember, timeout } from './oauth.mjs'

const provider = { name: 'Google', tokenUrl: 'https://oauth2.googleapis.com/token', client: () => ({ client_id: config.googleClientId, client_secret: config.googleClientSecret }) }
const CHUNK = 32 * 1024 * 1024 // muss ein Vielfaches von 256 KB sein
const TRIES = 8
const WAIT = Number(process.env.EXPORT_RETRY_MS || 2000)

// Anmeldung im normalen Browser. Google schickt das Ergebnis an eine Adresse, die nur dieser PC erreicht.
export async function signIn(openLink, signal) {
  const verifier = randomBytes(32).toString('base64url'), state = randomBytes(16).toString('hex')
  const server = createServer()
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const redirect_uri = `http://127.0.0.1:${server.address().port}`
  try {
    const answer = new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      server.on('request', (req, res) => {
        const query = new URL(req.url, redirect_uri).searchParams
        if (query.get('state') !== state) return res.writeHead(404).end()
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' })
        res.end('Fertig. Du kannst das Fenster schließen und zum Programm zurückgehen.')
        if (query.get('code')) resolve(query.get('code'))
        else reject(fail('Die Anmeldung wurde abgebrochen'))
      })
    })
    answer.catch(() => {}) // falls schon vor dem Warten abgebrochen wird
    await openLink('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: config.googleClientId, redirect_uri, response_type: 'code', state,
      scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'offline', prompt: 'consent select_account', code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }))
    const { ok, data } = await post('Google', provider.tokenUrl, { ...provider.client(), code: await answer, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri })
    if (!ok || !data.refresh_token) throw fail('Google lehnt die Anmeldung ab. Prüf Client-ID und Client-Secret in der Einrichtung.')
    if (!['youtube.upload', 'youtube.readonly'].every(s => (data.scope ?? '').includes(s))) throw fail('Bitte bei Google beide Häkchen setzen, sonst kann das Programm nichts hochladen.')
    const account = { ...await channelOf(data.access_token), broken: false }
    remember('Google', account, data)
    return account
  } finally { server.close() }
}

async function channelOf(token) {
  const res = await fetch(at('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true'), { signal: timeout(), headers: { Authorization: 'Bearer ' + token } })
  if (!res.ok) throw await problem(res)
  const channel = (await res.json()).items?.[0]
  if (!channel) throw fail('Zu diesem Google-Konto gehört kein YouTube-Kanal')
  return { id: channel.id, title: channel.snippet.title }
}

export const revoke = account => fetch(at('https://oauth2.googleapis.com/revoke'), { method: 'POST', signal: timeout(), body: new URLSearchParams({ token: account.refresh }) }).catch(() => {})

// Jeder Export trägt diesen Tag. Daran erkennt das Programm auf jedem PC, was schon hochgeladen ist.
const tagOf = vod => 'twitch-vod-' + vod
const parse = duration => { const [, d = 0, h = 0, m = 0, s = 0] = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration ?? '') ?? []; return d * 86400 + h * 3600 + m * 60 + Number(s) }

// Die letzten 200 Videos des Kanals, auch private
export async function uploads(account, save) {
  const get = async path => {
    const ask = async renew => fetch(at('https://www.googleapis.com/youtube/v3/' + path), { signal: timeout(), headers: { Authorization: 'Bearer ' + await accessToken(provider, account, save, { renew }) } })
    let res = await ask(false)
    if (res.status === 401) res = await ask(true)
    if (res.status === 404) return { items: [] } // Kanal ohne Videos
    if (!res.ok) throw await problem(res)
    return res.json()
  }
  const list = (await get('channels?part=contentDetails&mine=true')).items?.[0]?.contentDetails?.relatedPlaylists?.uploads
  const found = []
  let page = ''
  for (let i = 0; list && i < 4; i++) {
    const { items = [], nextPageToken } = await get(`playlistItems?part=contentDetails&maxResults=50&playlistId=${list}${page && '&pageToken=' + page}`)
    if (items.length) {
      const videos = await get(`videos?part=snippet,contentDetails&id=${items.map(v => v.contentDetails.videoId).join(',')}`)
      found.push(...videos.items.map(v => ({ id: v.id, title: v.snippet.title, tags: v.snippet.tags ?? [], at: v.snippet.publishedAt, seconds: parse(v.contentDetails.duration) })))
    }
    if (!nextPageToken) break
    page = nextPageToken
  }
  return found
}
// Ohne Tag, also von Hand oder mit Twitch exportiert: gleiche Länge und später erschienen. Bei kurzen Videos muss auch der Titel stimmen.
export const matches = (video, vod) => video.tags.includes(tagOf(vod.id))
  || (Math.abs(video.seconds - vod.seconds) <= 3 && video.at > vod.date && (vod.seconds >= 600 || video.title === vod.title.replace(/[<>]/g, '').trim().slice(0, 100)))

const REASONS = {
  uploadLimitExceeded: 'Der Kanal hat sein Upload-Limit für heute erreicht',
  quotaExceeded: 'Das Tageslimit der YouTube-API ist erreicht. Morgen geht es wieder.',
  youtubeSignupRequired: 'Zu diesem Google-Konto gehört kein YouTube-Kanal',
  invalidTitle: 'YouTube akzeptiert den Titel nicht',
  insufficientPermissions: 'Beim Verbinden wurden nicht alle Rechte erlaubt. Verbinde den Kanal neu.',
}
async function problem(res) {
  const { error } = await res.json().catch(() => ({}))
  const reason = error?.errors?.[0]?.reason
  return fail(REASONS[reason] ?? `YouTube antwortet mit ${res.status}${reason ? ` (${reason})` : ''}`)
}

export async function upload(account, save, file, { title, description, privacy, vod }, { signal, onProgress }) {
  const auth = async renew => ({ Authorization: 'Bearer ' + await accessToken(provider, account, save, { renew }) })
  const limit = ms => AbortSignal.any([signal, timeout(ms)])
  const handle = await open(file)
  try {
    const { size } = await handle.stat()
    const start = async renew => fetch(at('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'), {
      method: 'POST', signal: limit(30000),
      headers: { ...await auth(renew), 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': size, 'X-Upload-Content-Type': 'video/mp4' },
      body: JSON.stringify({ snippet: { title, description, tags: [tagOf(vod)] }, status: { privacyStatus: privacy } }),
    })
    let res = await start(false)
    if (res.status === 401) res = await start(true)
    const session = res.headers.get('location')
    if (!res.ok || !session) throw await problem(res)

    let offset = 0, misses = 0, ask = false
    const buffer = Buffer.alloc(Math.min(CHUNK, size))
    while (true) {
      try {
        // ask: nach einem Fehler erst fragen, wie viel angekommen ist
        const { bytesRead } = ask ? { bytesRead: 0 } : await handle.read(buffer, 0, Math.min(CHUNK, size - offset), offset)
        res = await fetch(session, {
          method: 'PUT', signal: limit(ask ? 30000 : 15 * 60000), body: ask ? undefined : buffer.subarray(0, bytesRead),
          headers: { ...await auth(misses > 0 && res.status === 401), 'Content-Range': ask ? `bytes */${size}` : `bytes ${offset}-${offset + bytesRead - 1}/${size}` },
        })
        if (res.ok) return (await res.json()).id
        if (res.status === 308) {
          const next = Number(/-(\d+)$/.exec(res.headers.get('range') ?? '')?.[1] ?? -1) + 1
          if (next > offset) misses = 0
          else if (!ask) throw new Error('kein Fortschritt')
          offset = next
          ask = false
          onProgress(offset / size)
          continue
        }
        if (res.status < 500 && res.status !== 401 && res.status !== 429) throw Object.assign(await problem(res), { final: true })
        throw new Error('Antwort ' + res.status)
      } catch (e) {
        if (signal.aborted || e.final || account.broken) throw e
        if (++misses > TRIES) throw fail('Der Upload zu YouTube ist mehrmals abgebrochen')
        console.error('YouTube-Upload, neuer Versuch:', e.message)
        ask = true
        await sleep(WAIT * 2 ** (misses - 1), undefined, { signal })
      }
    }
  } finally { await handle.close() }
}
