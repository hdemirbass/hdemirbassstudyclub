/** Real Electron Chromium fixture for the Desktop study-runtime integration test. */
import { app, BrowserWindow, session } from 'electron'

const UI_TIMEOUT_MS = 30_000

function buttonExpression(name) {
  return `(() => {
    const expected = ${JSON.stringify(name)}
    return [...document.querySelectorAll('button')].find(button =>
      (button.getAttribute('aria-label') || button.innerText || '').trim() === expected)
  })()`
}

async function waitFor(webContents, expression, label) {
  const script = `new Promise((resolve, reject) => {
    const deadline = Date.now() + ${UI_TIMEOUT_MS}
    const poll = () => {
      let value
      try { value = (${expression}) } catch {}
      if (value) { resolve(value); return }
      if (Date.now() >= deadline) { reject(new Error('Timed out waiting for ${label}')); return }
      setTimeout(poll, 100)
    }
    poll()
  })`
  return webContents.executeJavaScript(script, true)
}

async function clickButton(webContents, name) {
  const expression = buttonExpression(name)
  await waitFor(webContents, `!!(${expression})`, `button ${name}`)
  const clicked = await webContents.executeJavaScript(`(() => {
    const button = ${expression}
    if (!button) return false
    button.click()
    return true
  })()`, true)
  if (clicked !== true) throw new Error(`Could not click ${name}`)
}

async function waitForTab(webContents, name) {
  const expression = `(() => [...document.querySelectorAll('[role="tab"]')].find(tab =>
    (tab.getAttribute('aria-label') || tab.innerText || tab.textContent || '').trim() === ${JSON.stringify(name)}))()`
  return waitFor(webContents, `!!(${expression})`, `tab ${name}`)
}

async function clickTab(webContents, name) {
  const expression = `(() => [...document.querySelectorAll('[role="tab"]')].find(tab =>
    (tab.getAttribute('aria-label') || tab.innerText || tab.textContent || '').trim() === ${JSON.stringify(name)}))()`
  await waitFor(webContents, `!!(${expression})`, `tab ${name}`)
  const clicked = await webContents.executeJavaScript(`(() => {
    const tab = ${expression}
    if (!tab) return false
    tab.click()
    return true
  })()`, true)
  if (clicked !== true) throw new Error(`Could not click tab ${name}`)
}

async function run() {
  const url = process.env.DSH_DESKTOP_STUDY_URL
  const cookie = process.env.DSH_DESKTOP_STUDY_COOKIE
  if (url === undefined || cookie === undefined) throw new Error('Desktop Host URL or authentication cookie is missing')
  const separator = cookie.indexOf('=')
  if (separator < 1) throw new Error('Desktop Host returned an invalid authentication cookie')
  const cookieName = cookie.slice(0, separator)
  const cookieValue = cookie.slice(separator + 1)
  app.disableHardwareAcceleration()
  await app.whenReady()
  await session.defaultSession.cookies.set({ url, name: cookieName, value: cookieValue, path: '/' })
  const window = new BrowserWindow({
    show: false,
    width: 1400,
    height: 1000,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true },
  })
  try {
    await window.loadURL(url)
    const { webContents } = window
    const sidebarNames = ['New session', 'Study Stage', 'Character Studio', 'Exam & Flashcards', 'Plugins']
    for (const name of sidebarNames) await waitFor(webContents, `!!(${buttonExpression(name)})`, `button ${name}`)

    const order = await waitFor(webContents, `(() => {
      const names = ['Study Stage', 'Character Studio', 'Exam & Flashcards', 'Plugins']
      const indexes = names.map(name => {
        const found = [...document.querySelectorAll('button')].find(candidate =>
          (candidate.getAttribute('aria-label') || candidate.innerText || '').trim() === name)
        const nav = found?.closest('nav')
        return nav && found ? [...nav.querySelectorAll('button[aria-label]')].indexOf(found) : -1
      })
      return indexes.every(index => index >= 0) ? indexes : null
    })()`, 'visible navigation order')
    if (!(order[0] < order[1] && order[1] < order[2] && order[2] < order[3])) {
      throw new Error(`Study navigation order is incorrect: ${JSON.stringify(order)}`)
    }

    await waitFor(webContents, `!!document.querySelector('[data-conversation-header-leading] select[aria-label="Choose tutor"]')`, 'tutor selector')
    await waitFor(webContents, `!![...document.querySelectorAll('img')].find(image => image.alt === 'Study Guide')`, 'default tutor portrait')
    await clickButton(webContents, 'Character Studio')
    await waitFor(webContents, `document.body.innerText.split('\\n').some(line => line.trim() === 'Character Studio')`, 'Character Studio panel')

    await clickButton(webContents, 'New session')
    await waitFor(webContents, `!!document.querySelector('[data-conversation-tabs]')`, 'Conversation view tabs')
    await clickButton(webContents, 'Study Stage')
    for (const name of ['Whiteboard', 'Graphing', 'Reading Desk']) await waitForTab(webContents, name)
    await clickTab(webContents, 'Reading Desk')
    await waitFor(webContents, `(() => {
      const panel = document.querySelector('#study-tools-reading-panel[role="tabpanel"]')
      return Boolean(panel && !panel.hidden)
    })()`, 'Reading Desk panel')

    await clickButton(webContents, 'Exam & Flashcards')
    await waitForTab(webContents, 'Flashcards')
    await waitForTab(webContents, 'Exams')
    console.log('DESKTOP_STUDY_UI_OK')
  } finally {
    window.destroy()
    app.quit()
  }
}

run().catch(error => {
  console.error(`DESKTOP_STUDY_UI_ERROR ${error instanceof Error ? error.stack || error.message : String(error)}`)
  app.exit(1)
})
