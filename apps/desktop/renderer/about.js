/** Text-only About modal. All values arrive as a JSON hash from the Electron shell. */
const element = id => document.getElementById(id)
const setText = (id, value) => { const node = element(id); if (node) node.textContent = value }

function readPayload() {
  const hash = window.location.hash.slice(1)
  if (hash === '') return undefined
  try {
    const value = JSON.parse(decodeURIComponent(hash))
    if (value === null || typeof value !== 'object' || typeof value.copy !== 'object'
      || value.copy === null || (value.language !== 'en' && value.language !== 'tr')
      || typeof value.name !== 'string' || typeof value.version !== 'string'
      || typeof value.license !== 'string') return undefined
    return value
  } catch (_invalid) {
    return undefined
  }
}

const payload = readPayload()
if (payload !== undefined) {
  const { copy, language, name, version, license } = payload
  document.title = `${name} — ${copy.title}`
  document.documentElement.lang = language
  setText('about-name', name)
  setText('about-version', `${name} ${version}`)
  setText('about-title', copy.title)
  setText('about-subtitle', copy.subtitle)
  setText('about-licenses', copy.licenses)
  setText('about-notice', copy.notice)
  setText('about-third-party', copy.thirdParty)
  setText('about-license', license)
  setText('about-close', copy.close)
} else {
  setText('about-title', 'About / Open Source Licenses')
  setText('about-notice', 'The license text is unavailable in this window.')
  setText('about-close', 'Close')
}

element('about-close').addEventListener('click', () => { window.close() })
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') window.close()
})
