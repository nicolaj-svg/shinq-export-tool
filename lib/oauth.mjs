// Gemeinsames für Twitch und Google: Zugangsdaten der Apps und Tokens, die sich selbst erneuern.
export const DEFAULTS = { twitchChannel: 'shinqlive', twitchClientId: '', googleClientId: '', googleClientSecret: '' }
export const config = { ...DEFAULTS }
export const configured = () => Object.values(config).every(Boolean)
export const fail = message => Object.assign(new Error(message), { known: true }) // Fehler mit Text für den Benutzer
export const timeout = (ms = 15000) => AbortSignal.timeout(ms)

// Nur für Tests: leitet https://host/pfad auf MOCK/host/pfad um.
let mock = ''
export const setMock = origin => { mock = origin }
export const at = url => (mock ? url.replace('https://', mock + '/') : url)

export async function post(name, url, params, signal = timeout()) {
  const res = await fetch(at(url), { method: 'POST', signal, body: new URLSearchParams(params) })
    .catch(e => { if (signal.aborted && signal.reason?.name !== 'TimeoutError') throw e; throw fail(`${name} antwortet gerade nicht. Prüf dein Internet.`) })
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) }
}

// Zugriffstokens bleiben im Speicher, auf der Platte liegt nur das verschlüsselte Refresh-Token.
const cache = new Map()
const keyOf = (name, account) => `${name}:${account.id}`
export const forget = (name, account) => cache.delete(keyOf(name, account))
export function remember(name, account, data) {
  if (data.refresh_token) account.refresh = data.refresh_token
  cache.set(keyOf(name, account), { value: data.access_token, refresh: account.refresh, until: Date.now() + (data.expires_in - 120) * 1000 })
}
export function accessToken(provider, account, save, { renew = false } = {}) {
  const key = keyOf(provider.name, account), hit = cache.get(key)
  if (hit?.running) return hit.running
  if (!renew && hit && hit.refresh === account.refresh && Date.now() < hit.until) return Promise.resolve(hit.value)
  const running = (async () => {
    try {
      const { ok, data } = await post(provider.name, provider.tokenUrl, { ...provider.client(), grant_type: 'refresh_token', refresh_token: account.refresh })
      if (!ok) {
        // Zugriff entzogen oder abgelaufen
        if (data.error === 'invalid_grant' || /invalid refresh token/i.test(data.message ?? '')) { account.broken = true; await save() }
        throw fail(account.broken ? `Die Anmeldung bei ${provider.name} ist abgelaufen` : `${provider.name} lehnt den Zugriff ab`)
      }
      account.broken = false
      remember(provider.name, account, data)
      await save()
      return data.access_token
    } catch (e) { if (cache.get(key)?.running) cache.delete(key); throw e }
  })()
  cache.set(key, { running })
  return running
}
