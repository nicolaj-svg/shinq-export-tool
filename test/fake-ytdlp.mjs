#!/usr/bin/env node
// Steht im Test für yt-dlp: schreibt eine Datei von 40 MB
import { writeFileSync } from 'node:fs'
const file = process.argv[process.argv.indexOf('-o') + 1]
console.log('PROGRESS  50.0%')
setTimeout(() => { writeFileSync(file, Buffer.alloc(40e6, 7)); console.log('PROGRESS 100.0%') }, Number(process.env.FAKE_MS ?? 300))
