import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Rolldown, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const require = createRequire(import.meta.url)
const workerSpecifier = 'pdfjs-dist/build/pdf.worker.min.mjs?raw'
const workerModule = '\0dsh-study-pdf-worker.mjs'
const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  clientBanner: fileName => fileName.endsWith('client.js') ? pdfLicenseBanner() : undefined,
})

/** Keep every PDF.js license visible in the published browser artifact. */
function pdfLicenseBanner(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const files = ['LICENSE', ...['cmaps', 'standard_fonts', 'wasm'].flatMap(directory =>
    readdirSync(join(root, directory)).filter(name => name.startsWith('LICENSE')).sort().map(name => `${directory}/${name}`))]
  const text = files.map(name => `${name}\n\n${readFileSync(join(root, name), 'utf8').trimEnd()}`).join('\n\n')
  return ['//! Bundled PDF.js license notices', ...text.split('\n').map(line => `// ${line}`)].join('\n')
}

/** Inline all binary resources requested by the local PDF.js worker. */
function pdfAssets(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  return JSON.stringify(Object.fromEntries([
    ['cMapUrl', 'cmaps'], ['standardFontDataUrl', 'standard_fonts'], ['wasmUrl', 'wasm'],
  ].map(([kind, directory]) => [kind, Object.fromEntries(
    readdirSync(join(root, directory!)).filter(name => !name.startsWith('LICENSE')).sort()
      .map(name => [name, readFileSync(join(root, directory!, name)).toString('base64')]),
  )])))
}

/**
 * PDF.js ships Node branches in its generic browser build. Electron exposes a
 * process shim in the renderer, and CommonJS conversion otherwise hoists the
 * `module`/`url` built-ins from those dead branches into the client factory.
 * The UI always supplies a browser Worker and browser byte adapter, so force
 * PDF.js's own environment discriminator to browser-only before tree shaking.
 */
const pdfBrowserOnly: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-study-pdf-browser-only',
  transform(code, id) {
    if (!id.includes('/pdfjs-dist/build/pdf.mjs')) return null
    const nodeEnvironment = /const isNodeJS = typeof process === "object" && process \+ "" === "\[object process\]" && !process\.versions\.nw && !\(process\.versions\.electron && process\.type && process\.type !== "browser"\);/
    const match = nodeEnvironment.exec(code)
    if (match?.index === undefined) throw new Error(`Study Stage: PDF.js Node environment guard was not recognized in ${id}`)
    const browserCode = new Rolldown.RolldownMagicString(code)
    browserCode.overwrite(match.index, match.index + match[0].length, 'const isNodeJS = false;')
    const map = JSON.parse(JSON.stringify(browserCode.generateMap({ hires: true })))
    return { code: browserCode.toString(), map }
  },
}]

/** fflate's generic root resolves its Node entry under Node-oriented export conditions. */
const fflateBrowser: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-study-fflate-browser-entry',
  resolveId(source, importer) {
    return source === 'fflate' && importer !== undefined
      ? this.resolve('fflate/browser', importer, { skipSelf: true })
      : null
  },
}]

const nodeUrlStubId = '\0dsh-study-node-url-stub'
const nodeUrlStubSource = `
  export const URL = globalThis.URL;
  export const URLSearchParams = globalThis.URLSearchParams;
  export const pathToFileURL = () => { throw new Error('Node URL APIs are unavailable in the browser bundle') };
  export const fileURLToPath = () => { throw new Error('Node URL APIs are unavailable in the browser bundle') };
  export default { URL, URLSearchParams, pathToFileURL, fileURLToPath };
`
const nodeUrlRequireStub = `({ URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams, pathToFileURL: () => { throw new Error("Node URL APIs are unavailable in the browser bundle") }, fileURLToPath: () => { throw new Error("Node URL APIs are unavailable in the browser bundle") } })`
const nodeUrlBrowserStub: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-study-node-url-browser-stub',
  resolveId(source) {
    return source === 'url' || source === 'node:url' ? nodeUrlStubId : null
  },
  load(id) {
    return id === nodeUrlStubId ? nodeUrlStubSource : null
  },
  renderChunk(code) {
    // PDF.js uses process.getBuiltinModule('url') in a Node-only fallback; the
    // browser resolver cannot see that computed builtin request, so replace its
    // generated factory require with the same explicit, fail-closed shim.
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

/** Embed the exact matching worker source into the module, rather than resolving a runtime URL/CDN. */
const pdfWorker: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-study-pdf-worker-source',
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
    plugins: [config.plugins, fflateBrowser, pdfBrowserOnly, nodeUrlBrowserStub, pdfWorker],
    define: { ...config.define, __DSH_STUDY_PDFJS_ASSETS__: pdfAssets() },
  } : config,
)
