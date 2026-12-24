import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENTS_HOME_DIR_NAME,
  DEFAULT_AGENTS_HOME_DISPLAY,
  DEFAULT_DSH_HOME_DISPLAY,
  DSH_HOME_DIR_NAME,
  HSC_HOME_DIR_NAME,
  LEGACY_DSH_HOME_DIR_NAME,
  agentsHomeDisplay,
  canonicalizeWatchPath,
  defaultAgentsHome,
  defaultDshHome,
  dshCachePath,
  dshHomeDisplay,
  dshHomePath,
  dshPath,
  expandHomePath,
  migrateLegacyHome,
  resolveAgentsHome,
  resolveDshHome,
} from '@deepseek-ai/dsh-home-paths'

// Isolate the OS home so default-home resolution is deterministic (the real
// ~/.dsh or ~/.hsc content must never leak into expectations).
let fakeHome: string | undefined
beforeEach(async () => {
  fakeHome = await mkdtemp(join(tmpdir(), 'hsc-home-paths-'))
  vi.stubEnv('HOME', fakeHome)
  vi.stubEnv('USERPROFILE', fakeHome)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  if (fakeHome !== undefined) {
    await rm(fakeHome, { recursive: true, force: true })
    fakeHome = undefined
  }
})

describe('dsh path helpers', () => {
  it('owns the shared default HSC home directory name', () => {
    expect(HSC_HOME_DIR_NAME).toBe('.hsc')
    // The historical export name is retained for importers; its value is the current home.
    expect(DSH_HOME_DIR_NAME).toBe('.hsc')
    expect(LEGACY_DSH_HOME_DIR_NAME).toBe('.dsh')
    expect(DEFAULT_DSH_HOME_DISPLAY).toBe('~/.hsc')
    expect(defaultDshHome()).toBe(join(homedir(), '.hsc'))
  })

  it('falls back to a populated legacy ~/.dsh until ~/.hsc has content', async () => {
    const legacy = join(homedir(), '.dsh')
    await mkdir(join(legacy, 'sessions'), { recursive: true })
    await writeFile(join(legacy, 'sessions', 'kept.txt'), 'user data')
    expect(defaultDshHome()).toBe(legacy)
    expect(resolveDshHome(undefined, {})).toBe(legacy)
    expect(dshHomeDisplay(legacy)).toBe('~/.dsh')

    const current = join(homedir(), '.hsc')
    await mkdir(current)
    // An existing-but-empty ~/.hsc still falls back to the populated legacy home.
    expect(defaultDshHome()).toBe(legacy)
    await writeFile(join(current, 'fresh.txt'), 'new data')
    expect(defaultDshHome()).toBe(current)
    expect(dshHomeDisplay(current)).toBe('~/.hsc')
  })

  it('prefers HSC_HOME over legacy DSH_HOME', () => {
    expect(resolveDshHome(undefined, { HSC_HOME: '~/hsc-env', DSH_HOME: '~/dsh-env' })).toBe(join(homedir(), 'hsc-env'))
    expect(resolveDshHome(undefined, { HSC_HOME: ' ', DSH_HOME: '~/dsh-env' })).toBe(join(homedir(), 'dsh-env'))
    expect(resolveDshHome('/tmp/explicit', { HSC_HOME: '~/hsc-env' })).toBe(resolve('/tmp/explicit'))
  })

  it('migrateLegacyHome copies the legacy tree, keeps it intact, and flips resolution', async () => {
    const legacy = join(homedir(), '.dsh')
    const current = join(homedir(), '.hsc')
    await mkdir(join(legacy, 'sessions', 's1'), { recursive: true })
    await writeFile(join(legacy, '.credentials.yaml'), 'secret')
    await writeFile(join(legacy, 'sessions', 's1', 'log.jsonl'), '{}')

    await expect(migrateLegacyHome({})).resolves.toBe(current)
    expect(defaultDshHome()).toBe(current)
    await expect(readFile(join(current, '.credentials.yaml'), 'utf8')).resolves.toBe('secret')
    await expect(readFile(join(current, 'sessions', 's1', 'log.jsonl'), 'utf8')).resolves.toBe('{}')
    // The legacy tree is never deleted or modified by migration.
    await expect(readFile(join(legacy, '.credentials.yaml'), 'utf8')).resolves.toBe('secret')
    // A second run is a no-op: the populated ~/.hsc wins and stays untouched.
    await writeFile(join(current, 'later.txt'), 'after')
    await expect(migrateLegacyHome({})).resolves.toBe(current)
    await expect(readFile(join(current, 'later.txt'), 'utf8')).resolves.toBe('after')
  })

  it('does nothing on a fresh home or when an explicit env home is set', async () => {
    await expect(migrateLegacyHome({})).resolves.toBe(join(homedir(), '.hsc'))
    const legacy = join(homedir(), '.dsh')
    await mkdir(legacy, { recursive: true })
    await writeFile(join(legacy, 'kept.txt'), 'user data')
    await expect(migrateLegacyHome({ DSH_HOME: '/tmp/elsewhere' })).resolves.toBe(resolve('/tmp/elsewhere'))
    await expect(migrateLegacyHome({ HSC_HOME: '/tmp/elsewhere' })).resolves.toBe(resolve('/tmp/elsewhere'))
    // Legacy data remains resolvable (and untouched) after the no-op runs.
    expect(defaultDshHome()).toBe(legacy)
    await expect(readFile(join(legacy, 'kept.txt'), 'utf8')).resolves.toBe('user data')
  })

  it('expands tilde paths without changing non-tilde paths', () => {
    expect(expandHomePath('~')).toBe(homedir())
    expect(expandHomePath('~/.dsh')).toBe(join(homedir(), '.dsh'))
    expect(expandHomePath('~\\.dsh')).toBe(join(homedir(), '.dsh'))
    expect(expandHomePath('/tmp/.dsh')).toBe('/tmp/.dsh')
    expect(expandHomePath('~other/.dsh')).toBe('~other/.dsh')
  })

  it('resolves explicit path before DSH_HOME and the default', () => {
    const envHome = join(homedir(), 'env-dsh')

    expect(resolveDshHome('/tmp/explicit-dsh', { DSH_HOME: '~/env-dsh' })).toBe(resolve('/tmp/explicit-dsh'))
    expect(resolveDshHome(undefined, { DSH_HOME: '~/env-dsh' })).toBe(envHome)
    expect(resolveDshHome(undefined, {})).toBe(defaultDshHome())
  })

  it('treats an empty or whitespace-only DSH_HOME as unset', () => {
    expect(resolveDshHome(undefined, { DSH_HOME: '' })).toBe(defaultDshHome())
    expect(resolveDshHome(undefined, { DSH_HOME: '   ' })).toBe(defaultDshHome())
  })

  it('joins child segments onto the resolved DSH_HOME', () => {
    vi.stubEnv('DSH_HOME', '~/env-dsh')
    expect(dshHomePath()).toBe(join(homedir(), 'env-dsh'))
    expect(dshHomePath('storages', 'cache')).toBe(join(homedir(), 'env-dsh', 'storages', 'cache'))
  })

  it('labels a resolved home by whether it is the default root', () => {
    expect(dshHomeDisplay(resolve(defaultDshHome()))).toBe('~/.hsc')
    expect(dshHomeDisplay('/some/other/root')).toBe('$DSH_HOME')
  })

  it('owns the shared default agents home directory name', () => {
    expect(AGENTS_HOME_DIR_NAME).toBe('.agents')
    expect(DEFAULT_AGENTS_HOME_DISPLAY).toBe('~/.agents')
    expect(defaultAgentsHome()).toBe(join(homedir(), '.agents'))
  })

  it('resolves an explicit agents home before DSH_AGENTS_HOME and the default', () => {
    const envHome = join(homedir(), 'env-agents')

    expect(resolveAgentsHome('/tmp/explicit-agents', { DSH_AGENTS_HOME: '~/env-agents' })).toBe(resolve('/tmp/explicit-agents'))
    expect(resolveAgentsHome(undefined, { DSH_AGENTS_HOME: '~/env-agents' })).toBe(envHome)
    expect(resolveAgentsHome(undefined, {})).toBe(defaultAgentsHome())
  })

  it('treats an empty or whitespace-only DSH_AGENTS_HOME as unset', () => {
    expect(resolveAgentsHome(undefined, { DSH_AGENTS_HOME: '' })).toBe(defaultAgentsHome())
    expect(resolveAgentsHome(undefined, { DSH_AGENTS_HOME: '   ' })).toBe(defaultAgentsHome())
  })

  it('labels a resolved agents home by whether it is the default root', () => {
    expect(agentsHomeDisplay(resolve(defaultAgentsHome()))).toBe('~/.agents')
    expect(agentsHomeDisplay('/some/other/root')).toBe('$DSH_AGENTS_HOME')
  })

  it.each([
    [undefined, join(homedir(), '.hsc')],
    ['', join(homedir(), '.hsc')],
    ['   ', join(homedir(), '.hsc')],
    ['~/env-dsh', join(homedir(), 'env-dsh')],
    ['./relative-dsh', resolve('./relative-dsh')],
  ] as const)('resolves cache paths with DSH_HOME=%j', (home, expectedHome) => {
    vi.stubEnv('DSH_HOME', home)
    try {
      expect(dshCachePath()).toBe(join(expectedHome, 'cache'))
      expect(dshCachePath('models', 'index.json')).toBe(join(expectedHome, 'cache', 'models', 'index.json'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('resolves configured cache homes before the environment', () => {
    vi.stubEnv('DSH_HOME', '~/env-dsh')
    try {
      expect(dshCachePath({ dshHome: '~/explicit-dsh' })).toBe(join(homedir(), 'explicit-dsh', 'cache'))
      expect(dshCachePath({ dshHome: './explicit-dsh' }, 'attachments', 'request-images'))
        .toBe(resolve('./explicit-dsh/cache/attachments/request-images'))
      expect(dshCachePath({}, 'attachments')).toBe(join(homedir(), 'env-dsh', 'cache', 'attachments'))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it.each([
    [undefined, join(homedir(), '.hsc')],
    ['', join(homedir(), '.hsc')],
    ['~/env-dsh', join(homedir(), 'env-dsh')],
    ['./relative-dsh', resolve('./relative-dsh')],
  ] as const)('resolves category paths with DSH_HOME=%j', (home, expectedHome) => {
    vi.stubEnv('DSH_HOME', home)
    for (const category of ['config', 'data', 'state', 'cache', 'backup'] as const) {
      expect(dshPath(category)).toBe(join(expectedHome, category))
      expect(dshPath(category, 'owner', 'file.json')).toBe(join(expectedHome, category, 'owner', 'file.json'))
    }
  })

  it('resolves a configured category home before the environment', () => {
    vi.stubEnv('DSH_HOME', '~/env-dsh')
    expect(dshPath({ category: 'state', dshHome: '~/explicit-dsh' }, 'logs')).toBe(join(homedir(), 'explicit-dsh', 'state', 'logs'))
    expect(dshPath({ category: 'data', dshHome: undefined })).toBe(join(homedir(), 'env-dsh', 'data'))
  })

  it('canonicalizes a watcher ancestor while preserving a missing suffix', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-watch-path-'))
    const target = join(root, 'target')
    const alias = join(root, 'alias')
    try {
      await mkdir(target)
      await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
      await expect(canonicalizeWatchPath(alias)).resolves.toBe(await realpath(target))
      await expect(canonicalizeWatchPath(join(alias, 'later', 'config.yml'))).resolves.toBe(
        join(await realpath(target), 'later', 'config.yml'),
      )
      const file = join(root, 'file')
      await writeFile(file, 'not a directory')
      await expect(canonicalizeWatchPath(join(file, 'child'))).rejects.toMatchObject({ code: 'ENOTDIR' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
