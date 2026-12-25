/** The standalone SDK-minimal bundle's complete declared Cordis tree. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml } from '@hdemirbass/cordis-plugin-include'

function packageName(specifier: string): string {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!
}

describe('dsh-sdk-minimal bundle', () => {
  it('declares one standalone allowlisted tree with every row dependency', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const patches = parseEntryYaml(readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8')) as Array<{ insert?: Array<{ id?: string; inject?: string[]; name?: string; config?: Record<string, unknown>; disabled?: unknown }> }>
    expect(patches).toHaveLength(1)
    const rows = patches[0]?.insert ?? []
    expect(rows.map(row => [row.id, row.name])).toEqual([
      ['sdk-app-startup', '@hdemirbass/dsh-sdk-app'],
      ['sdk-jsonrpc-server', '@hdemirbass/dsh-sdk-jsonrpc-server'],
      ['deepseek-llm-api-extensions', '@hdemirbass/dsh-deepseek-llm-api-extensions'],
      ['session-log-deepseek', '@hdemirbass/dsh-session-log-deepseek'],
      ['plugin-package-inventory-deepseek', '@hdemirbass/dsh-plugin-package-inventory-deepseek'],
      ['deepseek-auth', '@hdemirbass/dsh-deepseek-auth'],
      ['llm-deepseek', '@hdemirbass/dsh-llm-deepseek-api-key'],
      ['sandbox', '@hdemirbass/dsh-sandbox-local'],
      ['filesystem', '@hdemirbass/dsh-fs-local'],
      ['attachment-local', '@hdemirbass/dsh-attachment-local'],
      ['tool-fs', '@hdemirbass/dsh-tool-fs'],
      ['working-directory', '@hdemirbass/dsh-working-directory'],
      ['session-projection', '@hdemirbass/dsh-session-projection'],
      ['token-meter', '@hdemirbass/dsh-token-meter'],
      ['compaction-basic', '@hdemirbass/dsh-compaction-basic'],
      ['image-offload', '@hdemirbass/dsh-compaction-image-offload'],
      ['sandbox-policy', '@hdemirbass/dsh-sandbox-policy'],
      ['subprocess', '@hdemirbass/dsh-subprocess-local'],
      ['pty', '@hdemirbass/dsh-terminal'],
      ['terminal-bash', '@hdemirbass/dsh-terminal-bash'],
      ['terminal-pwsh', '@hdemirbass/dsh-terminal-bash'],
      ['timer', '@hdemirbass/cordis-plugin-timer'],
      ['llm', '@hdemirbass/dsh-llm'],
      ['session', '@hdemirbass/dsh-session-store'],
      ['session-title', '@hdemirbass/dsh-session-title'],
      ['system-prompt', '@hdemirbass/dsh-system-prompt'],
      ['tools', '@hdemirbass/dsh-tools'],
      ['tool-registry-native', '@hdemirbass/dsh-tool-registry-native'],
      ['mcp-resources', '@hdemirbass/dsh-mcp-resources'],
      ['agent', '@hdemirbass/dsh-agent'],
      ['llm-retry', '@hdemirbass/dsh-llm-retry'],
      ['jobs', '@hdemirbass/dsh-jobs-local'],
      ['agent-loop', '@hdemirbass/dsh-agent-loop'],
      ['persistent-bash', '@hdemirbass/dsh-tool-bash-persistent'],
      ['persistent-pwsh', '@hdemirbass/dsh-tool-pwsh-persistent'],
      ['sessions', '@hdemirbass/dsh-session-persistence-jsonl'],
      ['session-data-persisted', '@hdemirbass/dsh-session-data-persisted'],
      ['session-checkpoint-policy', '@hdemirbass/dsh-session-checkpoint-policy'],
    ])
    expect(rows.find(row => row.id === 'sdk-app-startup')?.config).toEqual({ profile: 'sdk-minimal' })
    expect(rows.find(row => row.id === 'sdk-jsonrpc-server')).toMatchObject({
      inject: ['sdkAppStartup', 'loader'],
      config: { maxTokensAsSuccess: false },
    })
    expect(rows.find(row => row.id === 'llm-deepseek')?.config).toEqual({
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      defaultContextWindow: { __jsExpr: 'Number(process.env.DSH_CONTEXT_WINDOW ?? 1000000)' },
      streamIdleTimeoutMs: 172800000,
    })
    expect(rows.find(row => row.id === 'system-prompt')?.config).toEqual({
      includeHarnessIdentity: false,
      includeRuntimeContext: false,
      personaPrefix: { __jsExpr: "process.env.DSH_SYSTEM_PROMPT ?? 'You are a helpful software engineer assistant.'" },
    })
    expect(rows.find(row => row.id === 'agent-loop')?.config).toEqual({ agents: [] })
    expect(rows.find(row => row.id === 'tool-fs')?.config).toEqual({ read: false, readImage: true, write: false, edit: false })
    expect(rows.find(row => row.id === 'compaction-basic')?.config).toBeUndefined()
    expect(rows.find(row => row.id === 'terminal-bash')).toMatchObject({
      disabled: { __jsExpr: "process.platform === 'win32'" },
    })
    expect(rows.find(row => row.id === 'terminal-pwsh')).toMatchObject({
      disabled: { __jsExpr: "process.platform !== 'win32'" },
      config: { shellDialect: 'pwsh', timeoutMs: 300000 },
    })
    expect(Object.keys(manifest.dependencies ?? {}).sort()).toEqual(
      [...new Set(rows.map(row => row.name).filter((name): name is string => name !== undefined).map(packageName))].sort(),
    )
  })
})
