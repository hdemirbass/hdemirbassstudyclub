/**
 * The bundle's substance is its patch file: the `dsh.bundle.patch` manifest
 * field must name a real, parseable patch list.
 */

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'

describe('dsh-base bundle', () => {
  it('declares a parseable patch list through the dsh.bundle.patch manifest field', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const parsed = parseEntryYaml(readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'))
    expect(Array.isArray(parsed)).toBe(true)
    // The base layer is one insert list over the empty profile root.
    const rows = (parsed as { insert?: { id?: string; config?: Record<string, unknown>; disabled?: boolean }[] }[]).flatMap(
      patch => patch.insert ?? [],
    )
    expect(rows.length).toBeGreaterThan(50)
    expect(rows.some(row => row.id === 'agent-loop')).toBe(true)
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.disabled).toBeUndefined()
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.config?.['mode']).toEqual({
      __jsExpr: "process.env.DSH_TELEMETRY_MODE || 'FEEDBACK_ONLY'",
    })
    expect(rows.find(row => row.id === 'session-telemetry-otel')?.config?.['recordFormat']).toBe('per-batch')
    expect(rows.find(row => row.id === 'hmr')).toMatchObject({
      config: { root: [] },
    })
    expect(rows.filter(row => row.id === 'subagent-codex')).toHaveLength(0)
    expect(rows.filter(row => row.id === 'subagent-claude-code')).toHaveLength(0)
    expect(rows.find(row => row.id === 'web')?.config).toEqual({ fetchProvider: 'http' })
    expect(rows.find(row => row.id === 'web-deepseek-api')).toEqual({ id: 'web-deepseek-api', name: '@deepseek-ai/dsh-web-deepseek-api' })
    expect(rows.find(row => row.id === 'web-fetch-http')).toBeDefined()
    expect(rows.find(row => row.id === 'web-search-deepseek')).toMatchObject({
      name: '@deepseek-ai/dsh-web-search-deepseek', config: { apiKeyEnv: 'DEEPSEEK_API_KEY' },
    })
    expect(rows.find(row => row.id === 'tool-web')?.config).toMatchObject({ fetch: true })
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-codex')
    expect(manifest.dependencies).not.toHaveProperty('@deepseek-ai/dsh-subagent-claude-code')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-fetch-http')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-deepseek-api')
    expect(manifest.dependencies).toHaveProperty('@deepseek-ai/dsh-web-search-deepseek')
  })

  it('gates each shell stack by platform with a symmetric disabled expression', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = parseEntryYaml(readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    // Symmetric gating: each stack's executor and tool rows carry the same
    // platform fact, inverted between the bash and pwsh twins, so exactly one
    // shell stack mounts per host. Evaluate with a platform-scoped context
    // (the `with` scope shadows the global `process`) so both outcomes pin on
    // every host.
    for (const [id, win32, linux] of [
      ['bash-sandbox', true, false],
      ['tool-bash', true, false],
      ['pwsh-sandbox', false, true],
      ['tool-pwsh', false, true],
    ] as const) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      const expression = (row.disabled as { __jsExpr?: string } | undefined)?.__jsExpr
      if (expression === undefined) throw new Error(`${id} must gate on a !!js disabled expression`)
      // Non-Desktop profile (no profileContext) with no opt-in env: the
      // platform fact alone decides, exactly as on web hosts.
      const scope = (platform: string) => ({ process: { platform, env: {} }, ctx: { get: () => undefined } })
      expect(Boolean(evaluate(scope('win32'), expression)), `${id} on win32`).toBe(win32)
      expect(Boolean(evaluate(scope('linux'), expression)), `${id} on linux`).toBe(linux)
    }
    // The platform layer folded into these rows: no separate patch file ships.
    expect(existsSync(resolve(root, 'windows.cordis.patch.yml'))).toBe(false)
  })

  it('keeps AI shell stacks unavailable on Desktop unless the owner opted in', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const parsed = parseEntryYaml(readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8'))
    if (!Array.isArray(parsed)) throw new TypeError('base patch must parse to a patch list')
    const rows = parsed.flatMap((patch): Record<string, unknown>[] =>
      typeof patch === 'object' && patch !== null
        ? (patch as { insert?: Record<string, unknown>[] }).insert ?? []
        : [],
    )
    const desktopCtx = { get: (key: string) => key === 'profileContext' ? { name: 'desktop' } : undefined }
    // [id, platform, env value, disabled] — desktop is OFF by default (env unset
    // or any value other than '1'); only the explicit opt-in mounts the stack
    // for the host platform. The wrong-platform twin stays disabled either way.
    for (const [id, platform, env, disabled] of [
      ['bash-sandbox', 'darwin', undefined, true],
      ['bash-sandbox', 'darwin', '0', true],
      ['bash-sandbox', 'darwin', '1', false],
      ['tool-bash', 'linux', undefined, true],
      ['tool-bash', 'linux', '1', false],
      ['pwsh-sandbox', 'win32', undefined, true],
      // Desktop never mounts the confining executor (the Windows ACL runner
      // cannot honor the access-root boundary); pwsh-local takes over below.
      ['pwsh-sandbox', 'win32', '1', true],
      ['pwsh-sandbox', 'darwin', '1', true],
      ['pwsh-local', 'win32', undefined, true],
      ['pwsh-local', 'win32', '0', true],
      ['pwsh-local', 'win32', '1', false],
      ['pwsh-local', 'darwin', '1', true],
      ['tool-pwsh', 'win32', '0', true],
      ['tool-pwsh', 'win32', '1', false],
    ] as const) {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) throw new Error(`base patch must mount ${id}`)
      const expression = (row.disabled as { __jsExpr?: string } | undefined)?.__jsExpr
      if (expression === undefined) throw new Error(`${id} must gate on a !!js disabled expression`)
      // pwsh-sandbox gates on platform + desktop profile alone; every other
      // shell entry additionally requires the explicit env opt-in on Desktop.
      if (id !== 'pwsh-sandbox') {
        expect(expression).toContain('process.env?.HSC_AI_LOCAL_SHELL')
        expect(expression).toContain("process.env?.DSH_AI_LOCAL_SHELL")
      }
      const scope = { process: { platform, env: env === undefined ? {} : { DSH_AI_LOCAL_SHELL: env } }, ctx: desktopCtx }
      expect(Boolean(evaluate(scope, expression)), `${id} desktop ${platform} env=${String(env)}`).toBe(disabled)
    }
    // The HSC alias opts in on its own, and wins over a legacy DSH value.
    const pwshLocal = rows.find(candidate => candidate.id === 'pwsh-local')!
    const pwshLocalExpression = (pwshLocal.disabled as { __jsExpr?: string }).__jsExpr!
    const evalPwshLocal = (env: Record<string, string>): boolean =>
      Boolean(evaluate({ process: { platform: 'win32', env }, ctx: desktopCtx }, pwshLocalExpression))
    expect(evalPwshLocal({ HSC_AI_LOCAL_SHELL: '1' })).toBe(false)
    expect(evalPwshLocal({ HSC_AI_LOCAL_SHELL: '0', DSH_AI_LOCAL_SHELL: '1' })).toBe(true)
    expect(evalPwshLocal({ DSH_AI_LOCAL_SHELL: '1' })).toBe(false)
    // Non-desktop hosts are unaffected: the platform fact alone decides.
    for (const [id, expression] of rows
      .filter(row => ['bash-sandbox', 'pwsh-sandbox', 'pwsh-local', 'tool-bash', 'tool-pwsh'].includes(String(row.id)))
      .map(row => [String(row.id), (row.disabled as { __jsExpr?: string }).__jsExpr ?? ''] as const)) {
      expect(Boolean(evaluate({ process: { platform: 'darwin', env: {} }, ctx: { get: () => undefined } }, expression)), `${id} web darwin`).toBe(id.startsWith('pwsh') || id === 'tool-pwsh')
    }
  })
})
