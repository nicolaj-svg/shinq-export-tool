import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, download, installKind, isNewer, swap } from '../lib/update.mjs'

test('Versionen vergleichen', () => {
  assert.ok(isNewer('v2.10.0', '2.9.9'))
  assert.ok(!isNewer('v2.4.0', '2.4.0'))
  assert.ok(!isNewer('v2.3.9', '2.4.0'))
  assert.ok(!isNewer('quatsch', '2.4.0'))
})
test('passende Datei je System', () => {
  assert.equal(installKind({}, 'win32').asset, 'shinq-Export-Setup.exe')
  assert.equal(installKind({ APPIMAGE: '/x' }, 'linux').asset, 'shinq-Export.AppImage')
  assert.equal(installKind({}, 'linux').asset, 'shinq-Export-arch.pkg.tar.xz')
})
test('herunterladen, prüfen, austauschen', async () => {
  const body = Buffer.alloc(3e6, 5), digest = 'sha256:' + createHash('sha256').update(body).digest('hex')
  const server = createServer((req, res) => {
    if (req.url === '/datei') return res.end(body)
    res.end(JSON.stringify({ tag_name: 'v9.0.0', assets: [{ name: 'a', digest, size: body.length, browser_download_url: `http://127.0.0.1:${server.address().port}/datei` }] }))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const feed = `http://127.0.0.1:${server.address().port}/latest`, dir = await mkdtemp(join(tmpdir(), 'shinq-update-')), target = join(dir, 'programm')
  assert.equal(await check(feed, '9.0.0', 'a'), null)
  assert.equal(await check(feed, '1.0.0', 'gibt es nicht'), null)
  const update = await check(feed, '1.0.0', 'a')
  await writeFile(target, 'alt')
  await assert.rejects(download({ ...update, sha256: '0'.repeat(64) }, target + '.neu'), /beschädigt/)
  assert.deepEqual(await readdir(dir), ['programm'], 'nichts angefasst')
  let last = 0
  await download(update, target + '.neu', n => { last = n })
  assert.equal(last, 1)
  await swap(target, target + '.neu')
  assert.ok((await readFile(target)).equals(body))
  await assert.rejects(swap(target, target + '.fehlt'))
  assert.ok((await readFile(target)).equals(body), 'geht etwas schief, bleibt das alte Programm')
  server.close()
})
