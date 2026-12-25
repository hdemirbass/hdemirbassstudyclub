/** Community plugins written against the legacy `@deepseek-ai/*` scope still resolve to the renamed `@hdemirbass/*` packages. */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ModuleLoader } from '@hdemirbass/cordis-plugin-loader'
import { afterEach, describe, expect, it } from 'vitest'
import { installRuntimeInterception, legacyScopeAlias, type RuntimeInterception } from '../src/profile-resolution/resolver.ts'
import { createRuntimeResolution, type Profile, type RuntimeResolution } from '../src/profile.ts'

const roots: string[] = []
const registrations: RuntimeInterception[] = []

afterEach(() => {
  for (const registration of registrations.splice(0).reverse()) registration.dispose()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function file(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** Write a dual-format package whose exports carry `marker`, and return its manifest path. */
function pkg(dir: string, name: string, marker: number, manifest: Record<string, unknown> = {}): string {
  file(join(dir, 'package.json'), JSON.stringify({
    name, version: `${String(marker)}.0.0`, type: 'module',
    exports: { '.': { import: './index.js', require: './index.cjs' }, './feature': './feature.js' },
    ...manifest,
  }))
  file(join(dir, 'index.js'), `export const marker = ${String(marker)}\n`)
  file(join(dir, 'index.cjs'), `module.exports = { marker: ${String(marker)} }\n`)
  file(join(dir, 'feature.js'), `export const feature = ${String(marker)}\n`)
  return join(dir, 'package.json')
}

/** An installation whose renamed `@hdemirbass/cordis` is a dependency, and an empty profile named `web`. */
function world() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-legacy-scope-')))
  roots.push(root)
  const installDir = join(root, 'install')
  const installAnchor = pkg(installDir, '@hdemirbass/dsh', 0, { dependencies: { '@hdemirbass/cordis': '*' } })
  pkg(join(installDir, 'node_modules', '@hdemirbass', 'cordis'), '@hdemirbass/cordis', 7)
  const profileDir = join(root, 'profiles', 'web')
  file(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-profile-web', private: true }))
  const profile: Profile = {
    name: 'web', dir: profileDir, layers: [], skippedBundles: [],
    patchPath: join(profileDir, 'cordis.patch.yml'), patches: [],
  }
  return {
    root, profileDir, profile, installAnchor,
    /** The URL the root config tree requests its rows from. */
    tree: pathToFileURL(profileDir).href + '/',
  }
}

async function resolution(w: ReturnType<typeof world>): Promise<RuntimeResolution> {
  return await createRuntimeResolution({ installAnchor: w.installAnchor, home: w.root, profile: w.profile })
}

function install(value: RuntimeResolution): RuntimeInterception {
  const registration = installRuntimeInterception(value)
  registrations.push(registration)
  return registration
}

/** Resolve an ESM request the way the Loader resolves a plugin row. */
function resolveFrom(specifier: string, parentURL: string): string {
  const loader = ModuleLoader.fromInternal()
  if (loader === undefined) throw new Error('the test needs the Node module loader')
  return loader.version === 'v2'
    ? loader.resolveSync(parentURL, { specifier, attributes: {} }).url
    : loader.resolveSync(specifier, parentURL, {}).url
}

describe('legacy scope alias', () => {
  it('maps legacy specifiers to their renamed namesakes', () => {
    expect(legacyScopeAlias('@deepseek-ai/cordis')).toBe('@hdemirbass/cordis')
    expect(legacyScopeAlias('@deepseek-ai/dsh-app-boot/profile.js')).toBe('@hdemirbass/dsh-app-boot/profile.js')
    expect(legacyScopeAlias('@hdemirbass/cordis')).toBe('@hdemirbass/cordis')
    expect(legacyScopeAlias('cordis')).toBe('cordis')
    expect(legacyScopeAlias('./local.js')).toBe('./local.js')
  })

  it('resolves a legacy plugin import to the renamed package (ESM and CJS)', async () => {
    const w = world()
    install(await resolution(w))
    const url = fileURLToPath(resolveFrom('@deepseek-ai/cordis', w.tree)).split(sep).join('/')
    expect(url.endsWith('@hdemirbass/cordis/index.js')).toBe(true)
    const feature = fileURLToPath(resolveFrom('@deepseek-ai/cordis/feature', w.tree)).split(sep).join('/')
    expect(feature.endsWith('@hdemirbass/cordis/feature.js')).toBe(true)
    const required = createRequire(join(w.profileDir, 'entry.cjs'))('@deepseek-ai/cordis') as { marker: number }
    expect(required.marker).toBe(7)
  })

  it('still reports a miss for a legacy name with no renamed package', async () => {
    const w = world()
    install(await resolution(w))
    expect(() => resolveFrom('@deepseek-ai/libreoffice-kit', w.tree)).toThrow()
  })
})
