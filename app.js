// Oberfläche: einrichten, anmelden, Zielkanal wählen, VOD starten, Fortschritt sehen
const $ = (sel, root = document) => root.querySelector(sel)
const $$ = sel => [...document.querySelectorAll(sel)]
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
async function api(name, input) {
  const { data, error } = await window.shinq.call(name, input)
  if (error !== undefined) throw new Error(error)
  return data
}
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children.filter(Boolean))
  return node
}
let toastTimer
function toast(text, bad = false) {
  $('#toast').textContent = text
  $('#toast').className = `toast show${bad ? ' bad' : ''}`
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { $('#toast').className = 'toast' }, bad ? 7000 : 3500)
}
async function busy(button, label, job) {
  const before = button.textContent
  button.disabled = true
  button.textContent = label
  try { return await job() } catch (e) { toast(e.message, true) } finally { button.disabled = false; button.textContent = before }
}

const STATUS = { waiting: 'Wartet', download: 'Lädt von Twitch', upload: 'Lädt zu YouTube hoch', done: 'Fertig', failed: 'Fehlgeschlagen', canceled: 'Abgebrochen' }
const RUNNING = ['waiting', 'download', 'upload']
const when = iso => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const length = s => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')} Std.`
const hint = textContent => el('p', { className: 'hint', textContent })

let state, vods = null, unchecked = [], timer

const show = id => { for (const x of ['setup', 'login', 'app']) $('#' + x).hidden = x !== id }

const options = selected => state.channels.map(c => el('option', { value: c.id, textContent: c.title + (c.broken ? ' (muss neu verbunden werden)' : ''), disabled: c.broken, selected: c.id === selected }))
const line = (title, sub, action, warn) => el('div', { className: 'line-up' }, el('span', {}, el('strong', { textContent: title }), el('small', { textContent: sub, className: warn ? 'warn' : '' })), action)
const button = (textContent, onclick, className = 'btn line small') => el('button', { type: 'button', className, textContent, onclick })

function draw() {
  const { me, channels, target } = state
  $('#me').textContent = me
  $('#target-label').hidden = !channels.length
  $('#target-hint').textContent = channels.length ? 'Beim Starten kannst du für ein einzelnes VOD auch einen anderen Kanal wählen.' : 'Verbinde unten den ersten YouTube-Kanal.'
  $('#target').replaceChildren(...(channels.some(c => c.id === target) ? [] : [el('option', { value: '', textContent: 'Bitte wählen', disabled: true, selected: true })]), ...options(target))

  $('#channels').replaceChildren(...channels.map(c => el('div', { className: 'card' }, line(c.title, c.broken ? 'Zugriff abgelaufen, bitte neu verbinden' : c.shared ? 'Aus der Einladung' : 'Verbunden', button('Trennen', () => disconnect(c), 'link danger'), c.broken))))

  $('#jobs-box').hidden = !state.jobs.length
  $('#jobs').replaceChildren(...state.jobs.map(job => {
    const running = RUNNING.includes(job.status), percent = Math.round(job.progress * 100)
    const status = STATUS[job.status] + (['download', 'upload'].includes(job.status) ? ` · ${percent} %` : '')
    return el('div', { className: 'card' },
      line(job.title, `→ ${job.channelTitle} · ${when(job.at)}`, running && button('Abbrechen', async e => { await busy(e.target, 'Bricht ab …', () => api('cancel', job.id)); load() }, 'link danger')),
      el('small', { textContent: job.error ? `${status}: ${job.error}` : status, className: job.status === 'failed' ? 'warn' : '' }),
      running && job.status !== 'waiting' && el('progress', { max: 100, value: percent, ariaLabel: status }),
      job.videoId && button('Auf YouTube ansehen', () => window.shinq.open(`https://youtu.be/${job.videoId}`), 'link'))
  }))
  drawVods()
}

function drawVods() {
  if (!vods) return
  $('#unchecked').hidden = !unchecked.length
  $('#unchecked').textContent = `Bei ${unchecked.join(', ')} ließ sich gerade nicht prüfen, was schon hochgeladen ist.`
  $('#vods').replaceChildren(...(vods.length ? vods.map(v => {
    // Von YouTube gemeldet, dazu eben erst fertig gewordene Exporte von diesem PC
    const done = new Map(state.jobs.filter(j => j.vod === v.id && j.status === 'done').map(j => [j.channelTitle, j.videoId]))
    for (const u of v.uploaded) done.set(u.channel, u.video)
    const sub = [when(v.date), length(v.seconds), v.running && 'Stream läuft noch'].filter(Boolean).join(' · ')
    const start = button(done.size ? 'Nochmal' : 'Exportieren', () => openStart(v), done.size ? 'link' : 'btn line small')
    start.disabled = v.running || !state.channels.some(c => !c.broken)
    return el('div', { className: 'card' }, line(v.title, sub, start),
      done.size > 0 && el('div', { className: 'done' }, ...[...done].map(([channel, video]) => button(`✓ Auf YouTube: ${channel}`, () => window.shinq.open(`https://youtu.be/${video}`), 'link'))))
  }) : [hint('Keine VODs gefunden.')]))
}

function openStart(vod) {
  const form = $('#start form')
  form.dataset.vod = vod.id
  form.elements.title.value = vod.title.replace(/[<>]/g, '').slice(0, 100)
  form.channel.replaceChildren(...options(state.target))
  $('#start-error').textContent = ''
  $('#start').showModal()
}

async function confirmed(title, text, yes) {
  $('#confirm-title').textContent = title
  $('#confirm-text').textContent = text
  $('#confirm-yes').textContent = yes
  const box = $('#confirm')
  box.returnValue = 'no'
  box.showModal()
  await new Promise(done => box.addEventListener('close', done, { once: true }))
  return box.returnValue === 'yes'
}
async function disconnect(channel) {
  if (!await confirmed('Kanal trennen?', `Laufende Exporte auf „${channel.title}“ brechen ab. Schon hochgeladene Videos bleiben.${channel.shared ? '' : ' Hast du den Kanal in einer Einladung verschickt, verlieren auch alle Mods den Zugang.'}`, 'Kanal trennen')) return
  await api('disconnect', channel.id).catch(e => toast(e.message, true))
  load()
}

let editing = false // Einrichtung ist offen
function openSetup() {
  editing = true
  const form = $('#setup-twitch')
  form.elements.twitchChannel.value = state.config.twitchChannel
  form.elements.twitchClientId.value = state.config.twitchClientId
  for (const b of $$('[data-setup-close]')) b.hidden = !state.ready
  setupStep('start')
  show('setup')
}
function setupStep(name) {
  $('#setup-error').textContent = ''
  $('#setup-start').hidden = name !== 'start'
  $('#setup-twitch').hidden = name !== 'twitch'
  $('#setup-google').hidden = name !== 'google'
  scrollTo(0, 0)
}
let turn = 0
async function load() {
  clearTimeout(timer)
  const mine = ++turn
  const next = await api('state')
  if (mine !== turn) return // ein neuerer Aufruf ist schon unterwegs
  const changed = !same(next, state), entered = next.me && (!state?.me || !same(next.channels, state.channels))
  state = next
  if (!state.ready && !editing) openSetup()
  if (!editing) {
    show(state.me ? 'app' : 'login')
    if ($('#login-cancel').hidden) $('#login-hint').textContent = `VODs von ${state.twitchChannel} zu YouTube exportieren. Nur für Mods.`
    // Nicht neu zeichnen, während jemand den Kanal auswählt
    if (state.me && changed && document.activeElement !== $('#target')) draw()
  }
  if (!state.me) vods = null
  else if (entered) loadVods()
  timer = setTimeout(load, state.jobs.some(j => RUNNING.includes(j.status)) ? 1000 : 10000)
}

async function loadVods() {
  try { ({ vods, unchecked } = await api('vods')); drawVods() } catch (e) { vods = null; $('#vods').replaceChildren(hint(e.message)) }
}

for (const b of $$('[data-open]')) b.addEventListener('click', () => window.shinq.open(b.dataset.open))
for (const b of $$('[data-setup]')) b.addEventListener('click', openSetup)
for (const b of $$('[data-copy]')) b.addEventListener('click', async () => { await window.shinq.copy(b.dataset.copy); toast('Kopiert') })
for (const b of $$('[data-setup-close]')) b.addEventListener('click', () => { editing = false; load() })
$('#reset').addEventListener('click', async () => {
  if (!await confirmed('Alle Daten löschen?', 'Einrichtung, Twitch-Anmeldung, YouTube-Kanäle und die Liste der Exporte verschwinden von diesem PC. Laufende Exporte brechen ab. Danach brauchst du eine Einladung oder richtest alles neu ein. Deine Videos und die anderen Mods sind nicht betroffen.', 'Alles löschen')) return
  try { await api('reset') } catch (e) { return toast(e.message, true) }
  $('#join').reset()
  $('#join-password').hidden = true
  $('#setup-twitch').reset()
  editing = false
  state = vods = null
  await load()
  toast('Alles gelöscht')
})
$('#setup-own').addEventListener('click', () => setupStep('twitch'))
$('#join').addEventListener('submit', async e => {
  e.preventDefault()
  $('#join-error').textContent = ''
  try {
    await api('join', { message: e.target.elements.code.value, password: e.target.elements.password.value })
    e.target.reset()
    $('#join-password').hidden = true
    editing = false
    state = null
    load()
  } catch (err) { $('#join-error').textContent = err.message }
})
let invite = null
$('#invite').addEventListener('click', async () => {
  try { invite = await api('invite') } catch (e) { return toast(e.message, true) }
  $('#invite-text').textContent = invite.channels.length ? `Diese Kanäle sind dabei: ${invite.channels.join(', ')}. Der Mod muss sich nur noch bei Twitch anmelden.`
    : 'Achtung: Es ist kein Kanal dabei. Mitgeben kannst du nur Kanäle, die auf diesem PC selbst verbunden wurden.'
  $('#invite-password').textContent = invite.password
  $('#invite-box').showModal()
})
$('#invite-box').addEventListener('close', () => { invite = null; $('#invite-password').textContent = '' })
const copied = async (button, text) => {
  await window.shinq.copy(text)
  button.textContent = 'Kopiert ✓'
  setTimeout(() => { button.textContent = 'Kopieren' }, 2000)
}
$('#invite-message').addEventListener('click', e => copied(e.target, `Hier ist das Programm für den VOD-Export von ${state.twitchChannel}:\nhttps://github.com/nicolaj-svg/shinq-export-tool/releases/latest\n\nWindows: shinq-Export-Setup.exe, Arch Linux: shinq-Export-arch.pkg.tar.xz, anderes Linux: shinq-Export.AppImage\n\nStarte es und füg diese ganze Nachricht dort ein. Schon eingerichtet? Dann oben auf „Einrichtung“. Das Passwort bekommst du extra. Bitte nicht weitergeben.\n${invite.code}`))
$('#invite-copy').addEventListener('click', e => copied(e.target, invite.password))
$('#join').elements.code.addEventListener('input', e => { $('#join-password').hidden = !e.target.value.includes('shinq2-') })
$('#setup-back').addEventListener('click', () => setupStep('twitch'))
async function finishSetup(google) {
  await api('setup', { ...Object.fromEntries(new FormData($('#setup-twitch'))), ...google })
  editing = false
  state = null // anderer Kanal: alles neu laden
  load()
}
$('#setup-twitch').addEventListener('submit', e => { e.preventDefault(); setupStep('google') })
$('#setup-file').addEventListener('click', async () => {
  $('#setup-error').textContent = ''
  try {
    const google = await api('googleFile')
    if (google) await finishSetup(google)
  } catch (err) { $('#setup-error').textContent = err.message }
})
$('#login-start').addEventListener('click', async e => {
  $('#login-error').textContent = ''
  e.target.hidden = true
  $('#login-cancel').hidden = false
  $('#login-hint').textContent = 'Bestätige die Anmeldung jetzt im Browser.'
  try { await api('loginTwitch') } catch (err) { $('#login-error').textContent = err.message }
  e.target.hidden = false
  $('#login-cancel').hidden = true
  load()
})
$('#connect').addEventListener('click', async e => {
  $('#connect-cancel').hidden = false
  await busy(e.target, 'Warte auf den Browser …', async () => { toast(`„${await api('connectYoutube')}“ ist verbunden`) })
  $('#connect-cancel').hidden = true
  load()
})
for (const id of ['#login-cancel', '#connect-cancel']) $(id).addEventListener('click', () => api('cancelLogin'))
$('#logout').addEventListener('click', async () => { await api('logout').catch(e => toast(e.message, true)); load() })
$('#reload').addEventListener('click', e => busy(e.target, 'Lädt …', loadVods))
$('#target').addEventListener('change', async e => {
  const name = e.target.selectedOptions[0].textContent
  try { await api('target', e.target.value); toast(`Neue Exporte gehen auf ${name}`) } catch (err) { toast(err.message, true) }
  e.target.blur()
  if (state) state.target = null // erzwingt neues Zeichnen
  load()
})
$('#start-close').addEventListener('click', () => $('#start').close())
$('#start form').addEventListener('submit', async e => {
  e.preventDefault()
  const form = e.target, submit = $('.hot', form)
  submit.disabled = true
  try {
    await api('start', { vod: form.dataset.vod, title: form.elements.title.value, channel: form.channel.value, privacy: form.privacy.value })
    $('#start').close()
    toast('Export gestartet')
    load()
  } catch (err) { $('#start-error').textContent = err.message } finally { submit.disabled = false }
})

load()
// Beim Start nach einer neuen Version sehen
window.shinq.version().then(v => { $('#version').textContent = `Version ${v}` })
window.shinq.update().then(update => {
  $('#update').hidden = !update
  if (update) $('#update-text').textContent = `Version ${update.version} ist da`
})
$('#update-now').addEventListener('click', async e => {
  const note = $('#update-note')
  e.target.disabled = true
  note.className = ''
  const ticker = setInterval(async () => { const p = await window.shinq.progress(); note.textContent = p < 1 ? `Lädt herunter … ${Math.round(p * 100)} %` : 'Wird installiert …' }, 300)
  const problem = await window.shinq.install()
  clearInterval(ticker)
  note.textContent = problem || 'Startet neu …'
  note.className = problem ? 'warn' : ''
  e.target.disabled = !problem
  $('#update-page').hidden = !problem
})
