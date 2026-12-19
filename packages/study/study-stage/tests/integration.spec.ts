import { Context, FiberState } from '@deepseek-ai/cordis'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt, { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeRoot from '@deepseek-ai/dsh-tool-registry-native'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { describe, expect, it } from 'vitest'
import * as StudyStage from '../src/index.ts'

it('activates, prioritizes the exact API route, and assembles the synced persona', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaSuffix: 'You are an AI coding assistant named lead.' })
    await ctx.plugin(Tools)
    await ctx.plugin(NativeRoot)
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    type Peer = NonNullable<Parameters<WebRoute['handler']>[2]>
    const abort = new AbortController()
    const peer: Peer = { id: 'test' as Peer['id'], ctx, principal: { kind: 'owner' }, signal: abort.signal,
      interactions: 'none', dispose: async () => { abort.abort() } }
    ctx.on('webserver/authorize', () => ({ kind: 'allow', peer }))
    ctx.webServer.register({ kind: 'prefix', path: '/api', auth: 'required', handler: (_req, res) => { res.writeHead(405); res.end() } })
    const fiber = ctx.plugin(StudyStage)
    await fiber
    expect(fiber.state).toBe(FiberState.ACTIVE)
    const post = (body: unknown) => fetch(`${ctx.webServer.getOrigin()}/api/study-stage/active-tutor`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const response = await post({ mode: 'single', primary: { name: 'Shaula', bio: 'A tutor', personality: 'Warm and curious' } })
    expect(response.status).toBe(200)
    const prompt = renderPrompt(await ctx.systemPrompt.assemble())
    expect(prompt).not.toContain('You are an AI agent powered by DeepSeek Harness.')
    expect(prompt).toContain('"Shaula"')
    expect(prompt).toContain('Warm and curious')
    expect(prompt).toContain('[mood:TAG]')
    expect(prompt.indexOf('Roleplay strictly as "Shaula"')).toBeGreaterThan(prompt.indexOf('AI coding assistant named lead'))
    expect((await post({ mode: 'none' })).status).toBe(200)
    expect(renderPrompt(await ctx.systemPrompt.assemble())).toContain('You are an AI agent powered by DeepSeek Harness.')
  } finally {
    await ctx.fiber.dispose()
  }
})
