// Holt yt-dlp und ffmpeg nach tools/, damit sie im fertigen Programm stecken. Für das System, auf dem gebaut wird, oder: node tools.mjs win32
import { createHash } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const windows = (process.argv[2] ?? process.platform) === 'win32'
const get = async url => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}
await rm('tools', { recursive: true, force: true })
await mkdir('tools')
const from = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/', name = windows ? 'yt-dlp.exe' : 'yt-dlp_linux'
const [ytdlp, sums, ffmpeg] = await Promise.all([get(from + name), get(from + 'SHA2-256SUMS'), get(`https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-${windows ? 'win32' : 'linux'}-x64.gz`)])
const sum = createHash('sha256').update(ytdlp).digest('hex')
if (!sums.toString().split('\n').includes(`${sum}  ${name}`)) throw new Error(name + ': Prüfsumme stimmt nicht')
await writeFile(windows ? 'tools/yt-dlp.exe' : 'tools/yt-dlp', ytdlp, { mode: 0o755 })
await writeFile(windows ? 'tools/ffmpeg.exe' : 'tools/ffmpeg', gunzipSync(ffmpeg), { mode: 0o755 })
