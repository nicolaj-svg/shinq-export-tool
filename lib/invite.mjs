// Einladung für Mods: Einrichtung und Kanal-Zugänge, verschlüsselt mit einem Passwort, das getrennt verschickt wird.
import { createCipheriv, createDecipheriv, randomBytes, randomInt, scryptSync } from 'node:crypto'
import { fail } from './oauth.mjs'

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789' // ohne l, i, o, 0 und 1, die man leicht verwechselt
const newPassword = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')
const keyOf = (password, salt) => scryptSync(String(password ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''), salt, 32, { N: 2 ** 15, maxmem: 2 ** 26 })

export function seal(data) {
  const password = newPassword(), salt = randomBytes(16), iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyOf(password, salt), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return { password, code: 'shinq2-' + Buffer.concat([salt, iv, cipher.getAuthTag(), body]).toString('base64url') }
}

// Der Code darf mitten in der eingefügten Nachricht stehen
export function unseal(message, password) {
  const [, version, code] = /shinq([12])-([\w-]+)/.exec(String(message ?? '')) ?? []
  const raw = Buffer.from(code ?? '', 'base64url')
  const invalid = () => fail('In dem Text steckt kein gültiger Code. Kopier die ganze Nachricht vom Streamer.')
  if (version === '1') { // Einladungen aus 2.2, ohne Kanäle und ohne Passwort
    try { return { config: JSON.parse(raw.toString()), channels: [] } } catch { throw invalid() }
  }
  if (raw.length < 45) throw invalid()
  if (!String(password ?? '').trim()) throw fail('Gib das Passwort ein, das du vom Streamer bekommen hast')
  const decipher = createDecipheriv('aes-256-gcm', keyOf(password, raw.subarray(0, 16)), raw.subarray(16, 28))
  decipher.setAuthTag(raw.subarray(28, 44))
  try { return JSON.parse(Buffer.concat([decipher.update(raw.subarray(44)), decipher.final()]).toString()) } catch { throw fail('Das Passwort stimmt nicht, oder die Nachricht ist nicht vollständig.') }
}
