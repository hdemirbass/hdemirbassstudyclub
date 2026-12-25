import { executeToolFixture } from '@hdemirbass/dsh-tool-testkit'
import * as NativeToolRegistry from '@hdemirbass/dsh-tool-registry-native'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createUnpublishedSession, MemorySessionDataService, unsupportedModel, provideWorkingDirectoryFixture, unsupportedInbox } from '@hdemirbass/dsh-agent-loop-testkit'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@hdemirbass/cordis'
import Loader from '@hdemirbass/cordis-plugin-loader'
import Include from '@hdemirbass/cordis-plugin-include'
import { brandString } from '@hdemirbass/dsh-brand'
import type { ToolCallId } from '@hdemirbass/dsh-llm'
import { type SessionId } from '@hdemirbass/dsh-session'
import AgentRegistry from '@hdemirbass/dsh-agent'
import type { Agent } from '@hdemirbass/dsh-agent'
import SystemPrompt from '@hdemirbass/dsh-system-prompt'
import ToolRuntime from '@hdemirbass/dsh-tools'
import TerminalSessionService from '@hdemirbass/dsh-terminal'
import SandboxProvider from '@hdemirbass/dsh-sandbox'
import type { ConfinedArgv, SandboxPolicy } from '@hdemirbass/dsh-sandbox'
import SandboxPolicyService from '@hdemirbass/dsh-sandbox-policy'
import PersistedSessionDataService from '@hdemirbass/dsh-session-data-persisted'
import SessionProjectionRegistry from '@hdemirbass/dsh-session-projection'
import LocalSubprocessRuntime from '@hdemirbass/dsh-subprocess-local'
import * as TerminalLocal from '@hdemirbass/dsh-terminal-bash'
import * as ToolPty from '@hdemirbass/dsh-tool-terminal'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

class PassthroughSandbox extends SandboxProvider {
  async confine(argv: readonly string[], _policy: SandboxPolicy): Promise<ConfinedArgv> {
    return { argv: [...argv], enforcement: 'full', denialSignatures: [], runnerFailureRules: [] }
  }
}

async function agent(ctx: Context, fixtureCtx: Context): Promise<Agent> {
  const scope = ctx.plugin(() => {})
  const id = brandString<SessionId>('pty-loader-agent')
  const session = await createUnpublishedSession(fixtureCtx, { id })
  const value: Agent = {
    id, options: {}, session, model: unsupportedModel(),
    inbox: unsupportedInbox(),
    status: 'idle',
    ctx: scope.ctx,
    send: () => {},
    followup: () => {}, steer: () => {}, inject: () => {}, cancel() {},
    runMaintenance: job => job(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  await ctx.agents.register(value)
  return value
}

function resultText(result: { content: { type: string; text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

const suite = process.platform === 'linux' || process.platform === 'darwin' ? describe : describe.skip

suite('terminal real Loader composition through cordis.yml', () => {
  it('boots cordis.yml and preserves shell state across real tool calls', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-pty-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@hdemirbass/dsh-agent'",
      "- name: '@hdemirbass/dsh-system-prompt'",
      "- name: '@hdemirbass/dsh-tools'",
      "- name: '@hdemirbass/dsh-tool-registry-native'",
      "- name: '@hdemirbass/dsh-terminal'",
      "- name: '@deepseek-ai/dsh-test-sandbox'",
      "- name: '@hdemirbass/dsh-session-data-persisted'",
      "- name: '@hdemirbass/dsh-session-projection'",
      "- name: '@hdemirbass/dsh-sandbox-policy'",
      '  config:',
      '    mode: danger-full-access',
      `    workspaceRoot: ${JSON.stringify(root)}`,
      "- name: '@hdemirbass/dsh-subprocess-local'",
      "- name: '@hdemirbass/dsh-terminal-bash'",
      '  config:',
      '    pollIntervalMs: 10',
      '    exactProbeAfterMs: 20',
      '    idleSilenceMs: 250',
      '    handoffGraceMs: 250',
      '    timeoutMs: 2000',
      '    disposeGraceMs: 500',
      "- name: '@hdemirbass/dsh-tool-terminal'",
      '',
    ].join('\n'))

    context = new Context()

    provideWorkingDirectoryFixture(context)
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@hdemirbass/dsh-agent', AgentRegistry],
      ['@hdemirbass/dsh-system-prompt', SystemPrompt],
      ['@hdemirbass/dsh-tools', ToolRuntime],
      ['@hdemirbass/dsh-tool-registry-native', NativeToolRegistry],
      ['@hdemirbass/dsh-terminal', TerminalSessionService],
      ['@deepseek-ai/dsh-test-sandbox', PassthroughSandbox],
      ['@hdemirbass/dsh-session-data-persisted', PersistedSessionDataService],
      ['@hdemirbass/dsh-session-projection', SessionProjectionRegistry],
      ['@hdemirbass/dsh-sandbox-policy', SandboxPolicyService],
      ['@hdemirbass/dsh-subprocess-local', LocalSubprocessRuntime],
      ['@hdemirbass/dsh-terminal-bash', TerminalLocal],
      ['@hdemirbass/dsh-tool-terminal', ToolPty],
    ])
    context.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof context.loader.internal>
    await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
    await context.loader.await()

    const fixtureCtx = context.isolate('sessionData')
    await fixtureCtx.plugin(MemorySessionDataService)
    const owner = await agent(context, fixtureCtx)
    const signal = new AbortController().signal
    const spawn = await executeToolFixture(context, {
      signal, callId: brandString<ToolCallId>('spawn'), name: 'terminal_open', arguments: { type: 'shell', name: 'main', cwd: root }, agent: owner,
    })
    expect(resultText(spawn)).toContain('started terminal session pty-1 (main)')

    await executeToolFixture(context, {
      signal, callId: brandString<ToolCallId>('state'), name: 'terminal_send', arguments: { sessionId: 'pty-1', text: 'export KEEP=loader; cd /' }, agent: owner,
    })
    const read = await executeToolFixture(context, {
      signal, callId: brandString<ToolCallId>('read'), name: 'terminal_send', arguments: { sessionId: 'pty-1', text: 'printf "cwd=%s keep=%s\\n" "$PWD" "$KEEP"' }, agent: owner,
    })
    expect(resultText(read)).toContain('cwd=/ keep=loader')
    expect(context.terminals.list(owner)).toHaveLength(1)
  }, 15_000)
})
