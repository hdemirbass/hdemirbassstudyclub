/** Turns on the official endpoint report credential failures on the model request, after the prompt is recorded. */
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@hdemirbass/cordis'
import LlmRuntime, { createUserMessage } from '@hdemirbass/dsh-llm'
import AgentRegistry from '@hdemirbass/dsh-agent'
import AgentLoop from '@hdemirbass/dsh-agent-loop'
import { type SessionId } from '@hdemirbass/dsh-session'
import SessionStore from '@hdemirbass/dsh-session-store'
import PersistedSessionDataService from '@hdemirbass/dsh-session-data-persisted'
import SessionProjectionRegistry from '@hdemirbass/dsh-session-projection'
import SystemPrompt from '@hdemirbass/dsh-system-prompt'
import ToolRuntime from '@hdemirbass/dsh-tools'
import * as NativeToolRegistry from '@hdemirbass/dsh-tool-registry-native'
import * as DeepSeek from '@hdemirbass/dsh-llm-deepseek-api-key'
import DeepSeekAuth from '@hdemirbass/dsh-deepseek-auth'
import { brandString } from '@hdemirbass/dsh-brand'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('records the prompt and fails the request when the official endpoint has a malformed key', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'invalid\nheader')
  const fetch = vi.spyOn(globalThis, 'fetch')
  const ctx = new Context()
  contexts.push(ctx)
  for (const plugin of [
    LlmRuntime, SessionStore, PersistedSessionDataService, SessionProjectionRegistry, SystemPrompt, ToolRuntime, AgentRegistry,
  ]) {
    await ctx.plugin(plugin)
  }
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(DeepSeekAuth)
  await ctx.plugin(DeepSeek, {})
  const agent = await ctx.agentLoop.create(brandString<SessionId>('malformed-official-key'), { provider: 'deepseek-official', model: 'deepseek-flash' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  const events = agent.session.snapshotEvents()
  expect(events.map(event => event.type)).toContain('user/message')
  expect(events.find(event => event.type === 'assistant/attempt')?.data).toMatchObject({
    stream: [{ chunk: { type: 'finish', reason: { kind: 'error', failure: { code: 'INVALID_CREDENTIAL' } } } }],
  })
  expect(fetch).not.toHaveBeenCalled()
})
