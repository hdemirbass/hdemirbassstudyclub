import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { Rolldown, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const require = createRequire(import.meta.url)
const workerSpecifier = 'pdfjs-dist/build/pdf.worker.min.mjs?raw'
const workerModule = '\0dsh-exam-pdf-worker.mjs'

/** Bundle PDF.js and its matching worker locally; no CDN or runtime URL fetch is involved. */
const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  hostPhase: true,
  clientBanner: fileName => fileName.endsWith('client.js') ? pdfLicenseBanner() : undefined,
})

/** Keep PDF.js license and bundled resource notices visible in the built client artifact. */
function pdfLicenseBanner(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const files = ['LICENSE', ...['cmaps', 'standard_fonts', 'wasm'].flatMap(directory =>
    readdirSync(`${root}/${directory}`).filter(name => name.startsWith('LICENSE')).sort().map(name => `${directory}/${name}`))]
  const text = files.map(name => `${name}\n\n${readFileSync(`${root}/${name}`, 'utf8').trimEnd()}`).join('\n\n')
  return ['//! Bundled PDF.js license notices', ...text.split('\n').map(line => `// ${line}`)].join('\n')
}

/** Inline CMaps, standard fonts, and WASM decoders served locally by our BinaryDataFactory. */
function pdfAssets(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const assetDirs = [['cMapUrl', 'cmaps'], ['standardFontDataUrl', 'standard_fonts'], ['wasmUrl', 'wasm']] as const
  return JSON.stringify(Object.fromEntries(assetDirs.map(([kind, directory]) => [kind, Object.fromEntries(
    readdirSync(`${root}/${directory}`).filter(name => !name.startsWith('LICENSE')).sort()
      .map(name => [name, readFileSync(`${root}/${directory}/${name}`).toString('base64')]),
  )])))
}

/** Force PDF.js's generic build into its browser-only path so Electron shims never pull node built-ins. */
const pdfBrowserOnly: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-exam-pdf-browser-only',
  transform(code, id) {
    if (!id.includes('/pdfjs-dist/build/pdf.mjs')) return null
    const nodeEnvironment = /const isNodeJS = typeof process === "object" && process \+ "" === "\[object process\]" && !process\.versions\.nw && !\(process\.versions\.electron && process\.type && process\.type !== "browser"\);/
    const match = nodeEnvironment.exec(code)
    if (match?.index === undefined) throw new Error(`ui-exam-engine: PDF.js Node environment guard was not recognized in ${id}`)
    const browserCode = new Rolldown.RolldownMagicString(code)
    browserCode.overwrite(match.index, match.index + match[0].length, 'const isNodeJS = false;')
    const map = JSON.parse(JSON.stringify(browserCode.generateMap({ hires: true })))
    return { code: browserCode.toString(), map }
  },
}]

const nodeUrlStubId = '\0dsh-exam-pdf-node-url-stub'
const nodeUrlStubSource = `
  export const URL = globalThis.URL;
  export const URLSearchParams = globalThis.URLSearchParams;
  export const pathToFileURL = () => { throw new Error('Node URL APIs are unavailable in the browser bundle') };
  export const fileURLToPath = () => { throw new Error('Node URL APIs are unavailable in the browser bundle') };
  export default { URL, URLSearchParams, pathToFileURL, fileURLToPath };
`
const nodeUrlRequireStub = `({ URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams, pathToFileURL: () => { throw new Error("Node URL APIs are unavailable in the browser bundle") }, fileURLToPath: () => { throw new Error("Node URL APIs are unavailable in the browser bundle") } })`

/** Stub PDF.js's Node-only `url` fallbacks so `require("url")` never appears in lib/client.js. */
const nodeUrlBrowserStub: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-exam-pdf-node-url-browser-stub',
  resolveId(source) {
    return source === 'url' || source === 'node:url' ? nodeUrlStubId : null
  },
  load(id) {
    return id === nodeUrlStubId ? nodeUrlStubSource : null
  },
  renderChunk(code) {
    const output = new Rolldown.RolldownMagicString(code)
    const builtinRequire = /\brequire\((['"])(?:node:)?url\1\)/gu
    let changed = false
    for (const match of code.matchAll(builtinRequire)) {
      if (match.index === undefined) continue
      output.overwrite(match.index, match.index + match[0].length, nodeUrlRequireStub)
      changed = true
    }
    return changed ? output : null
  },
}]

/** Embed the matching worker module as source text for our local Blob worker. */
const pdfWorker: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-exam-pdf-worker-source',
  resolveId(source) { return source === workerSpecifier ? workerModule : null },
  load(id) {
    if (id !== workerModule) return null
    const path = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs')
    this.addWatchFile(path)
    return `export default ${JSON.stringify(readFileSync(path, 'utf8'))};`
  },
}]

export default (options: Parameters<typeof bundle>[0]): UserConfig[] => bundle(options).map(config =>
  config.name?.endsWith('/client') === true ? {
    ...config,
    inputOptions: {
      ...config.inputOptions,
      resolve: { ...config.inputOptions?.resolve, mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
    },
    plugins: [config.plugins, pdfBrowserOnly, nodeUrlBrowserStub, pdfWorker],
    define: { ...config.define, __DSH_PDFJS_ASSETS__: pdfAssets() },
  } : config,
)
