// Nachgebautes Twitch und Google. Wer sich anmeldet, steht in mock.login, Mods in mock.mods.
import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'

const USERS = { shinqlive: { id: '1', display_name: 'ShinqLive' }, mia: { id: '2', display_name: 'Mia' }, fremd: { id: '3', display_name: 'Fremd' } }
export async function startExportMock() {
  const mock = { login: 'mia', mods: new Set(['2']), live: false, channel: { id: 'UC_a', title: 'Shinq VODs' }, revokes: 0, uploads: [], videos: [], broken: false, drops: 0, revoked: false, scope: 'x/youtube.upload x/youtube.readonly' }
  const tokens = {}, sessions = {}
  let challenge, pending = 0
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks), url = new URL(req.url, 'http://x'), q = url.searchParams
    const json = (data, status = 200, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(data)) }
    const [, host, ...rest] = url.pathname.split('/'), path = `${host}/${rest.join('/')}`
    const bearer = (req.headers.authorization || '').slice(7)
    if (path === 'accounts.google.com/o/oauth2/v2/auth') {
      challenge = q.get('code_challenge')
      const back = new URL(q.get('redirect_uri'))
      back.search = new URLSearchParams({ code: 'google', state: q.get('state') })
      res.writeHead(302, { Location: back.href }); return res.end()
    }
    if (path === 'id.twitch.tv/oauth2/device') { pending = 1; return json({ device_code: 'd', user_code: 'ABCD', verification_uri: 'https://www.twitch.tv/activate?device-code=ABCD', interval: 0.02, expires_in: 1800 }) }
    if (path === 'id.twitch.tv/oauth2/token' || path === 'oauth2.googleapis.com/token') {
      const form = new URLSearchParams(raw.toString())
      if (form.get('grant_type') === 'refresh_token' && mock.revoked) return json({ error: 'invalid_grant' }, 400)
      if (form.get('device_code') && pending-- > 0) return json({ status: 400, message: 'authorization_pending' }, 400)
      if (form.get('code') && createHash('sha256').update(form.get('code_verifier')).digest('base64url') !== challenge) return json({ error: 'invalid_grant' }, 400)
      const user = form.get('refresh_token')?.split('-')[1] ?? form.get('code') ?? mock.login, value = randomBytes(6).toString('hex')
      tokens[value] = user
      return json({ access_token: value, refresh_token: `r-${user}-${value}`, expires_in: 3600, scope: host.includes('google') ? mock.scope : [] })
    }
    if (path === 'oauth2.googleapis.com/revoke') mock.revokes++
    if (path === 'oauth2.googleapis.com/revoke') return json({})
    if (host === 'upload' && sessions[rest[0]]) {
      const s = sessions[rest[0]], range = req.headers['content-range']
      if (!range.startsWith('bytes */')) {
        if (mock.drops > 0) { mock.drops--; s.data = Buffer.concat([s.data, raw.subarray(0, 1000)]); return res.destroy() }
        s.data = Buffer.concat([s.data.subarray(0, Number(/bytes (\d+)/.exec(range)[1])), raw])
      }
      if (s.data.length === s.size) { mock.uploads.push(s); return json({ id: 'VIDEOVIDEO1' }) }
      return json({}, 308, s.data.length ? { Range: `bytes=0-${s.data.length - 1}` } : {})
    }
    if (!tokens[bearer]) return json({}, 401)
    if (path === 'api.twitch.tv/helix/users') return json({ data: [{ ...USERS[tokens[bearer]], login: tokens[bearer] }] })
    if (path === 'api.twitch.tv/helix/moderation/channels') {
      // Der gesuchte Kanal steht erst auf der zweiten Seite
      if (!q.get('after')) return json({ data: [{ broadcaster_id: '7', broadcaster_login: 'andere' }], pagination: { cursor: 'c' } })
      return json({ data: mock.mods.has(q.get('user_id')) ? [{ broadcaster_id: '1', broadcaster_login: 'shinqlive' }] : [], pagination: {} })
    }
    if (path === 'api.twitch.tv/helix/streams') return json({ data: mock.live ? [{ id: 's2' }] : [] })
    if (path === 'api.twitch.tv/helix/videos') {
      const all = [{ id: '22', user_id: '1', title: 'Horror <Nacht> mit Chat', stream_id: 's2' }, { id: '11', user_id: '1', title: 'Minecraft Comeback', stream_id: 's1' }, { id: '99', user_id: '3', title: 'Fremd', stream_id: 's9' }]
      return json({ data: all.filter(v => (q.get('id') ? v.id === q.get('id') : v.user_id === q.get('user_id'))).map(v => ({ ...v, created_at: '2026-12-20T18:00:00Z', duration: '3h8m33s' })) })
    }
    if (path === 'www.googleapis.com/youtube/v3/channels' && q.get('part') === 'contentDetails') return mock.broken ? json({}, 500) : json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'UU' } } }] })
    if (path === 'www.googleapis.com/youtube/v3/playlistItems') {
      // Zwei Seiten, die eigentlichen Videos stehen erst auf der zweiten
      if (!q.get('pageToken')) return json({ items: [{ contentDetails: { videoId: 'x' } }], nextPageToken: 'p' })
      return json({ items: mock.videos.map(v => ({ contentDetails: { videoId: v.id } })) })
    }
    if (path === 'www.googleapis.com/youtube/v3/videos') return json({ items: mock.videos.filter(v => q.get('id').split(',').includes(v.id)).map(v => ({ id: v.id, snippet: { title: v.title, tags: v.tags, publishedAt: v.at }, contentDetails: { duration: v.duration } })) })
    if (path === 'www.googleapis.com/youtube/v3/channels') return json({ items: [{ id: mock.channel.id, snippet: { title: mock.channel.title } }] })
    if (path === 'www.googleapis.com/upload/youtube/v3/videos') {
      const id = randomBytes(4).toString('hex')
      sessions[id] = { size: Number(req.headers['x-upload-content-length']), data: Buffer.alloc(0), meta: JSON.parse(raw) }
      return json({}, 200, { Location: `${mock.origin}/upload/${id}` })
    }
    json({}, 404)
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  mock.origin = `http://127.0.0.1:${server.address().port}`
  mock.close = () => { server.closeAllConnections(); server.close() }
  return mock
}
