/** Real Desktop Host + Electron Chromium regression: legacy profile disable flags cannot hide study UI. */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DesktopHostProcess } from '../src/host-process.ts'
import { builtHost, prepareDesktopHome } from './harness.ts'

const require = createRequire(import.meta.url)
const ELECTRON_FIXTURE = fileURLToPath(new URL('./fixtures/desktop-study-runtime.mjs', import.meta.url))
const FRONTEND = fileURLToPath(new URL('../../web/dist/index.html', import.meta.url))
const electronExecutable = loadElectronExecutable()
const canRun = typeof electronExecutable === 'string' && existsSync(builtHost) && existsSync(FRONTEND)
const hasDisplay = process.platform !== 'linux' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
afterEach(() => { vi.unstubAllEnvs() })

/** Resolve Electron when the Desktop workspace installed it for browser-level coverage. */
function loadElectronExecutable(): unknown {
  try {
    return require('electron')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND') return undefined
    throw error
  }
}

/** Run the Electron Chromium fixture and retain its diagnostics for Vitest. */
function runElectronFixture(url: string, cookie: string): Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null; readonly stdout: string; readonly stderr: string }> {
  if (typeof electronExecutable !== 'string') throw new Error('Electron executable is unavailable')
  return new Promise((resolve, reject) => {
    const child = spawn(electronExecutable, [ELECTRON_FIXTURE], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: undefined,
        DSH_DESKTOP_STUDY_URL: url,
        DSH_DESKTOP_STUDY_COOKIE: cookie,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout?.on('data', (message: Buffer) => { stdout += message.toString() })
    child.stderr?.on('data', (message: Buffer) => { stderr += message.toString() })
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill()
    }, 110_000)
    child.once('error', (error: Error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('close', (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timeout)
      if (timedOut) stderr += '\nElectron UI fixture exceeded its 110-second deadline.'
      resolve({ code, signal, stdout, stderr })
    })
  })
}

describe('Desktop study runtime integration', () => {
  it('boots all study plugins over legacy disables and mounts their UI when Chromium is available', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-study-integration-'))
    let host: DesktopHostProcess | undefined
    try {
      const { project, paths } = await prepareDesktopHome(root)
      // Model an existing %APPDATA% profile that had explicitly disabled these rows.
      writeFileSync(join(paths.profile, 'cordis.patch.yml'), [
        'study-stage', 'ui-study-stage', 'voice-tutor', 'exam-engine', 'ui-exam-engine',
        'action-cards', 'client-ui-action-cards',
      ].map(id => `- id: ${id}\n  disabled: true`).join('\n') + '\n')
      host = new DesktopHostProcess(process.execPath, project, paths.profile)
      const ready = await host.start()
      const inventoryResponse = await fetch(new URL('/api/pluginManager/listPlugins', ready.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: ready.authenticationCookie },
        body: JSON.stringify({ type: 'client-request', rpcId: 'desktop-study-inventory',
          method: 'pluginManager/listPlugins', payload: { args: {} } }),
      })
      expect(inventoryResponse.ok).toBe(true)
      const inventoryEnvelope = await inventoryResponse.json() as {
        result: { ok: true; value: readonly { moduleName: string; enabled: boolean; fiberPhase: string | null }[] }
          | { ok: false; error: { code: string; message: string } }
      }
      if (!inventoryEnvelope.result.ok) {
        throw new Error(`Desktop Host plugin inventory failed: ${inventoryEnvelope.result.error.code}: ${inventoryEnvelope.result.error.message}`)
      }
      for (const moduleName of [
        '@deepseek-ai/dsh-study-stage', '@deepseek-ai/dsh-client-ui-study-stage', '@deepseek-ai/dsh-voice-tutor',
        '@deepseek-ai/dsh-exam-engine', '@deepseek-ai/dsh-client-ui-exam-engine',
        '@deepseek-ai/dsh-action-cards', '@deepseek-ai/dsh-client-ui-action-cards',
      ]) {
        expect(inventoryEnvelope.result.value.find(row => row.moduleName === moduleName)).toMatchObject({
          enabled: true, fiberPhase: 'active',
        })
      }
      const tutorResponse = await fetch(new URL('/api/study-stage/active-tutor', ready.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: ready.authenticationCookie },
        body: JSON.stringify({ mode: 'single', primary: { name: 'Shaula', bio: 'Tutor', personality: 'Warm' } }),
      })
      expect(tutorResponse.status).toBe(200)
      expect(await tutorResponse.json()).toEqual({ ok: true })
      const graphInjection = ready.injections?.find((row): row is {
        kind: 'global'; name: '__DSH_BOOT__'; value: unknown
      } => typeof row === 'object' && row !== null && 'kind' in row && row.kind === 'global'
        && 'name' in row && row.name === '__DSH_BOOT__' && 'value' in row)
      if (graphInjection === undefined) throw new Error('Desktop Host did not publish the client boot graph')
      const clientIds = (graphInjection.value as { entries: readonly { id: string }[] }).entries.map(row => row.id)
      for (const packageName of [
        '@deepseek-ai/dsh-client-ui-study-stage', '@deepseek-ai/dsh-client-ui-exam-engine',
        '@deepseek-ai/dsh-voice-tutor',
      ]) expect(clientIds).toContain(packageName)

      if (canRun && hasDisplay) {
        const browser = await runElectronFixture(ready.url, ready.authenticationCookie)
        expect(browser.signal, browser.stderr).toBeNull()
        expect(browser.code, browser.stderr).toBe(0)
        expect(browser.stdout).toContain('DESKTOP_STUDY_UI_OK')
      }
    } finally {
      await host?.stop()
      rmSync(root, { recursive: true, force: true })
    }
  }, 120_000)
})
