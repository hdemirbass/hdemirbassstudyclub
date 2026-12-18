/** In-app About / Open Source Licenses modal owned by the Electron shell. */
import { BrowserWindow, screen } from 'electron'
import { fileURLToPath } from 'node:url'
import { PRODUCT_NAME, type ProductLanguage } from './product.ts'

/** Sole About window; a second menu activation focuses the existing one. */
let aboutWindow: BrowserWindow | undefined

/** Localized static copy for the modal. Renderer code never evaluates remote content. */
const COPY = {
  en: {
    title: 'About / Open Source Licenses',
    subtitle: 'A focused study workspace. Bring your own model API key in Settings → Models.',
    licenses: 'Open source licenses',
    notice: 'This application is distributed under the MIT License. The original copyright and permission notice is reproduced below and remains in the LICENSE file shipped with the application.',
    thirdParty: 'Third-party components keep their own licenses; see THIRD_PARTY_NOTICES.md in the application distribution for the complete list.',
    close: 'Close',
  },
  tr: {
    title: 'Hakkında / Açık Kaynak Lisansları',
    subtitle: 'Odaklanmış bir çalışma alanı. Ayarlar → Modeller bölümüne kendi model API anahtarınızı ekleyin.',
    licenses: 'Açık kaynak lisansları',
    notice: 'Bu uygulama MIT Lisansı ile dağıtılır. Özgün telif hakkı ve izin bildirimi aşağıda yer alır ve uygulama ile birlikte gelen LICENSE dosyasında korunur.',
    thirdParty: 'Üçüncü taraf bileşenler kendi lisanslarını korur; tam liste için uygulama dağıtımındaki THIRD_PARTY_NOTICES.md dosyasına bakın.',
    close: 'Kapat',
  },
} as const

/** Renderer payload: display copy, product identity, version, and the verbatim MIT notice. */
export interface ProductAboutContent {
  readonly copy: (typeof COPY)[ProductLanguage]
  readonly language: ProductLanguage
  readonly name: string
  readonly version: string
  readonly license: string
}

/** Build the payload injected through a sandboxed query string (no preload, no Node in the renderer). */
export function productAboutContent(language: ProductLanguage, version: string, license: string): ProductAboutContent {
  return { copy: COPY[language], language, name: PRODUCT_NAME, version, license }
}

/**
 * Open (or focus) the About modal. All copy travels as JSON in the URL hash, which the
 * renderer reads with `textContent`; the window has no preload, Node access or remote content.
 * @param language - Active product language.
 * @param version - Installed application version.
 * @param license - Verbatim MIT copyright and permission notice.
 * @returns The owned modal window.
 */
export function openProductAboutWindow(language: ProductLanguage, version: string, license: string): BrowserWindow {
  if (aboutWindow !== undefined && !aboutWindow.isDestroyed()) {
    aboutWindow.focus()
    return aboutWindow
  }
  // Headless shell tests provide a partial Electron mock; stay usable there.
  const focused = typeof BrowserWindow.getFocusedWindow === 'function' ? BrowserWindow.getFocusedWindow() : null
  const parent = focused ?? undefined
  const bounds = parent?.getBounds()
  const fallbackDisplay = { workAreaSize: { width: 1024, height: 768 } }
  const display = bounds !== undefined && typeof screen?.getDisplayMatching === 'function'
    ? screen.getDisplayMatching(bounds)
    : (typeof screen?.getPrimaryDisplay === 'function' ? screen.getPrimaryDisplay() : fallbackDisplay)
  const width = Math.min(620, Math.max(420, Math.floor(display.workAreaSize.width * 0.5)))
  const height = Math.min(620, Math.max(460, Math.floor(display.workAreaSize.height * 0.7)))
  const window = new BrowserWindow({
    width,
    height,
    minWidth: 420,
    minHeight: 420,
    center: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: `${PRODUCT_NAME} — ${COPY[language].title}`,
    ...(parent === undefined ? {} : { parent }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: false,
    },
  })
  aboutWindow = window
  window.once('closed', () => { if (aboutWindow === window) aboutWindow = undefined })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  const payload = encodeURIComponent(JSON.stringify(productAboutContent(language, version, license)))
  const document = fileURLToPath(new URL('../renderer/about.html', import.meta.url))
  void window.loadFile(document, { hash: payload }).then(() => {
    if (!window.isDestroyed()) window.show()
  }).catch((error: unknown) => {
    console.error('desktop about: could not open the licenses modal', error)
    if (!window.isDestroyed()) window.destroy()
  })
  return window
}
