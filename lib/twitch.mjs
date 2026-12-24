// Twitch: anmelden, Mod-Rechte prüfen, VODs auflisten und herunterladen
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { accessToken, at, config, fail, post, remember, timeout } from './oauth.mjs'

const provider = { name: 'Twitch', tokenUrl: 'https://id.twitch.tv/oauth2/token', client: () => ({ client_id: config.twitchClientId }) }
const SCOPE = 'user:read:moderated_channels'

async function helix(path, token) {
  const res = await fetch(at('https://api.twitch.tv/helix/' + path), { signal: timeout(), headers: { 'Client-Id': config.twitchClientId, Authorization: 'Bearer ' + token } })
    .catch(() => { throw fail('Twitch antwortet gerade nicht. Prüf dein Internet.') })
  if (!res.ok) throw Object.assign(fail('Twitch antwortet mit ' + res.status), { status: res.status })
  return res.json()
}
async function get(account, save, path) {
  try { return await helix(path, await accessToken(provider, account, save)) } catch (e) {
    if (e.status !== 401) throw e
    return helix(path, await accessToken(provider, account, save, { renew: true }))
  }
}

// Anmeldung mit Code im Browser. Dafür braucht das Programm kein Twitch-Geheimnis.
export async function signIn(openLink, signal) {
  const begin = await post('Twitch', 'https://id.twitch.tv/oauth2/device', { ...provider.client(), scopes: SCOPE })
  if (!begin.ok) throw fail('Twitch nimmt die Client-ID nicht an. Prüf die Einrichtung.')
  await openLink(begin.data.verification_uri)
  while (true) {
    await sleep((begin.data.interval ?? 5) * 1000, undefined, { signal })
    const { ok, data } = await post('Twitch', provider.tokenUrl, { ...provider.client(), scopes: SCOPE, device_code: begin.data.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
    if (ok) {
      const [user] = (await helix('users', data.access_token)).data
      const account = { id: user.id, login: user.login, name: user.display_name, broken: false }
      remember('Twitch', account, data)
      return account
    }
    if (!/authorization_pending/i.test(data.message ?? '')) throw fail('Die Anmeldung ist abgelaufen. Versuch es noch einmal.')
  }
}

// Die ID des Twitch-Kanals, wenn das Konto dort Mod ist oder er ihm gehört, sonst leer
export async function moderates(account, save) {
  if (account.login === config.twitchChannel) return account.id
  let after = ''
  do {
    const page = await get(account, save, `moderation/channels?user_id=${account.id}&first=100${after && '&after=' + encodeURIComponent(after)}`)
    const hit = page.data.find(c => c.broadcaster_login === config.twitchChannel)
    if (hit) return hit.broadcaster_id
    after = page.pagination?.cursor ?? ''
  } while (after)
  return ''
}

const liveId = async (account, save, source) => (await get(account, save, `streams?user_id=${source}`)).data[0]?.id
const tidy = v => ({ id: v.id, title: v.title, date: v.created_at, seconds: seconds(v.duration) })
export async function vods(account, save, source) {
  const [{ data }, live] = await Promise.all([get(account, save, `videos?user_id=${source}&type=all&first=30`), liveId(account, save, source)])
  return data.map(v => ({ ...tidy(v), running: Boolean(live && v.stream_id === live) }))
}
export async function vod(account, save, source, id) {
  const { data: [video] } = await get(account, save, `videos?id=${id}`).catch(e => { if (e.status === 404) return { data: [] }; throw e })
  if (video?.user_id !== source) throw fail('Dieses VOD gehört nicht zum Kanal')
  const live = await liveId(account, save, source)
  if (live && video.stream_id === live) throw fail('Der Stream läuft noch. Exportiere ihn, wenn er vorbei ist.')
  return tidy(video)
}

export function seconds(duration) {
  const [, h = 0, m = 0, s = 0] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(duration ?? '') ?? []
  return h * 3600 + m * 60 + Number(s)
}

// Twitch hat keine offizielle Schnittstelle zum Herunterladen, deshalb yt-dlp.
export function download({ program, args = [], ffmpeg }, id, file, { signal, onProgress }) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [
      ...args,
      ...(ffmpeg ? ['--ffmpeg-location', ffmpeg] : []),
      '--ignore-config', '--no-cache-dir', '--no-playlist', '--no-part', '--newline', '--progress', '-N', '4', '-f', 'best', '--retries', '10', '--fragment-retries', '10', '--abort-on-unavailable-fragments',
      '--progress-template', 'download:PROGRESS %(progress._percent_str)s', '-o', file, '--', `https://www.twitch.tv/videos/${id}`,
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
    // yt-dlp startet weitere Prozesse, deshalb immer die ganze Gruppe beenden
    const quit = () => { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); else try { process.kill(-child.pid) } catch { /* schon beendet */ } }
    const tidyUp = () => { process.off('exit', quit); signal.removeEventListener('abort', quit) }
    process.once('exit', quit)
    signal.addEventListener('abort', quit, { once: true })
    let errors = ''
    child.stdout.on('data', d => {
      const all = [...String(d).matchAll(/PROGRESS\s+([\d.]+)%/g)]
      if (all.length) onProgress(Number(all.at(-1)[1]) / 100)
    })
    child.stderr.on('data', d => { errors = (errors + d).slice(-2000) })
    child.once('error', e => { tidyUp(); console.error(e); reject(fail('yt-dlp ließ sich nicht starten. Vielleicht blockiert es dein Virenschutz.')) })
    child.once('close', code => {
      tidyUp()
      if (signal.aborted) return reject(signal.reason)
      if (code === 0) return resolve()
      console.error('yt-dlp:', errors)
      reject(fail(/subscriber/i.test(errors) ? 'Das VOD ist nur für Abonnenten und lässt sich nicht herunterladen' : 'Das VOD ließ sich nicht von Twitch herunterladen'))
    })
  })
}
