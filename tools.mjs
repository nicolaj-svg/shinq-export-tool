// Holt yt-dlp und ffmpeg für Windows nach tools/, damit sie in die .exe kommen.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const get = async url => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}
await mkdir('tools', { recursive: true })
if (!existsSync('tools/yt-dlp.exe')) {
  const from = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/'
  const [data, sums] = await Promise.all([get(from + 'yt-dlp.exe'), get(from + 'SHA2-256SUMS')])
  const sum = createHash('sha256').update(data).digest('hex')
  if (!sums.toString().includes(`${sum}  yt-dlp.exe`)) throw new Error('yt-dlp.exe: Prüfsumme stimmt nicht')
  await writeFile('tools/yt-dlp.exe', data)
}
if (!existsSync('tools/ffmpeg.exe')) await writeFile('tools/ffmpeg.exe', gunzipSync(await get('https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz')))
