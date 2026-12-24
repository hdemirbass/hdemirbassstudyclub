import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import {
  applyAiLocalShellEnvironment, AI_LOCAL_SHELL_ENV_VAR, defaultDesktopWorkspaceRoot,
  readDesktopSettings, resolveAiLocalShellEnabled,
} from '../src/settings.ts'
import { DesktopSettingsFile } from '../src/settings-file.ts'
import { STUDY_WORKSPACE_FOLDER } from '../src/product.ts'

vi.mock('node:fs/promises', async importOriginal => ({ ...await importOriginal<typeof import('node:fs/promises')>() }))

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

function fixture() {
  const userData = mkdtempSync(join(tmpdir(), 'dsh-desktop-settings-'))
  onTestFinished(() => { rmSync(userData, { recursive: true, force: true }) })
  const directory = join(userData, 'desktop')
  mkdirSync(directory)
  return { userData, path: join(directory, 'settings.json') }
}

it('creates a discoverable version 1 default file on first launch without touching other preferences', async () => {
  const { userData, path } = fixture()
  rmSync(join(userData, 'desktop'), { recursive: true })
  writeFileSync(join(userData, 'keybindings.json'), 'existing shortcuts\n')
  const workspaceRoot = join(userData, 'study-workspace')
  expect(await readDesktopSettings(userData, workspaceRoot)).toEqual({
    updates: { allowTestAuthPopupWindow: false }, workspaceRoot, aiLocalShellEnabled: false,
  })
  expect(readFileSync(path, 'utf8')).toBe(`{\n  "version": "1",\n  "updates": {\n    "allowTestAuthPopupWindow": false\n  },\n  "workspaceRoot": ${JSON.stringify(workspaceRoot)}\n}\n`)
  expect(readFileSync(join(userData, 'keybindings.json'), 'utf8')).toBe('existing shortcuts\n')
})

it('uses the Documents Study Workspace root automatically when no root is configured', async () => {
  const { userData, path } = fixture()
  rmSync(join(userData, 'desktop'), { recursive: true })
  const expected = defaultDesktopWorkspaceRoot()
  expect(expected.endsWith(STUDY_WORKSPACE_FOLDER)).toBe(true)
  expect((await readDesktopSettings(userData, expected)).workspaceRoot).toBe(expected)
  expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ workspaceRoot: expected })
  const configured = join(userData, 'chosen-workspace')
  writeFileSync(path, JSON.stringify({ version: '1', workspaceRoot: configured }))
  expect((await readDesktopSettings(userData)).workspaceRoot).toBe(configured)
})

it('migrates unversioned documents to version 1 and resets legacy nightly preferences to stable', async () => {
  const { userData, path } = fixture()
  writeFileSync(path, '{"other": 1, "updates": {"other": true, "channel": "nightly"}}')
  expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(false)
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
    version: '1',
    other: 1,
    updates: { other: true, channel: 'stable' },
  })
})

it('loads explicit opt-in and opt-out on version 1 documents without rewriting them or changing an earlier snapshot', async () => {
  const { userData, path } = fixture()
  for (const allow of [true, false]) {
    const raw = JSON.stringify({ version: '1', updates: { allowTestAuthPopupWindow: allow }, custom: 'preserve' })
    writeFileSync(path, raw)
    expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(allow)
    expect(readFileSync(path, 'utf8')).toBe(raw)
  }
  const previous = await readDesktopSettings(userData)
  writeFileSync(path, '{"version":"1","updates":{"allowTestAuthPopupWindow":true}}')
  expect(previous.updates.allowTestAuthPopupWindow).toBe(false)
  expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(true)
})

it.each([
  '', '{', 'null', '[]', '{"updates":null}', '{"updates":[]}', '{"version":"2"}', '{"version":1}',
  '{"updates":{"allowTestAuthPopupWindow":"false"}}', '{"updates":{"allowTestAuthPopupWindow":1}}',
  '{"updates":{"allowTestAuthPopupWindow":null}}',
])('reports invalid settings with their path and preserves the original: %s', async (raw) => {
  const { userData, path } = fixture()
  writeFileSync(path, raw)
  expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(false)
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(path), expect.any(Error))
  expect(readFileSync(path, 'utf8')).toBe(raw)
})

it('reports filesystem errors instead of replacing unreadable settings', async () => {
  const { userData, path } = fixture()
  mkdirSync(path)
  expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(false)
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(path), expect.any(Error))
  expect(fs.statSync(path).isDirectory()).toBe(true)
})

it.each(['mkdir', 'writeFile'] as const)('continues with disabled popups when %s fails', async (operation) => {
  const { userData, path } = fixture()
  const failure = Object.assign(new Error('settings creation denied'), { code: 'EACCES' })
  vi.spyOn(fsp, operation).mockRejectedValue(failure)
  expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(false)
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(path), expect.objectContaining({ cause: failure }))
})

it('continues with defaults even when warning output fails', async () => {
  const { userData, path } = fixture()
  writeFileSync(path, '{')
  vi.mocked(console.warn).mockImplementation(() => { throw new Error('output unavailable') })
  expect((await readDesktopSettings(userData)).updates.allowTestAuthPopupWindow).toBe(false)
  expect(readFileSync(path, 'utf8')).toBe('{')
})

it('defaults AI local shell access OFF and persists the opt-in across reads', async () => {
  const { userData, path } = fixture()
  const file = new DesktopSettingsFile(userData)
  // Absent on a fresh document: OFF, and the field is not materialized at startup.
  expect((await readDesktopSettings(userData)).aiLocalShellEnabled).toBe(false)
  await file.saveAiLocalShellEnabled(true)
  expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ aiLocalShellEnabled: true })
  expect((await readDesktopSettings(userData)).aiLocalShellEnabled).toBe(true)
  await file.saveAiLocalShellEnabled(false)
  expect((await readDesktopSettings(userData)).aiLocalShellEnabled).toBe(false)
})

it('fails closed to OFF when the persisted AI shell value is invalid', async () => {
  const { userData, path } = fixture()
  for (const raw of ['"yes"', '1', 'null']) {
    writeFileSync(path, `{"version":"1","aiLocalShellEnabled":${raw}}`)
    expect((await readDesktopSettings(userData)).aiLocalShellEnabled).toBe(false)
  }
})

it('resolves the Host opt-in env from the persisted choice or an explicit launch env only', () => {
  expect(resolveAiLocalShellEnabled(false, undefined)).toBe(false)
  expect(resolveAiLocalShellEnabled(false, '0')).toBe(false)
  expect(resolveAiLocalShellEnabled(false, 'true')).toBe(false)
  expect(resolveAiLocalShellEnabled(false, '1')).toBe(true)
  expect(resolveAiLocalShellEnabled(true, undefined)).toBe(true)
  expect(resolveAiLocalShellEnabled(true, '0')).toBe(true)
  expect(applyAiLocalShellEnvironment({}, true)[AI_LOCAL_SHELL_ENV_VAR]).toBe('1')
  expect(applyAiLocalShellEnvironment({ [AI_LOCAL_SHELL_ENV_VAR]: '1' }, false)[AI_LOCAL_SHELL_ENV_VAR]).toBeUndefined()
  expect(applyAiLocalShellEnvironment({ OTHER: 'kept' }, true)).toEqual({ OTHER: 'kept', [AI_LOCAL_SHELL_ENV_VAR]: '1', HSC_AI_LOCAL_SHELL: '1' })
})
