import { fixtureLive } from './fixtures.ts'
import { MemorySessionDataService } from '@hdemirbass/dsh-agent-loop-testkit'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@hdemirbass/cordis'
import type { SessionId } from '@hdemirbass/dsh-session'
import SessionStore from '@hdemirbass/dsh-session-store'
import TypertRegistry from '@hdemirbass/dsh-typert-registry'
import { brandString } from '@hdemirbass/dsh-brand'

describe('Session Typert provider', () => {
  it('contributes live Session lookup in either service load order', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const sessionFiber = ctx.plugin(SessionStore)
    await sessionFiber
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(TypertRegistry)
    const session = (await fixtureLive(ctx, brandString<SessionId>('remote-session')))

    const lookup = ctx.typert.lookups.get('session')
    expect(lookup).toMatchObject({
      parameter: 'session',
      wire: 'sessionId',
      resource: 'session',
      hostTypeSymbol: '@hdemirbass/dsh-session#Session',
      wireTypeSymbol: '@hdemirbass/dsh-session/types#SessionId',
    })
    expect(lookup?.resolve(session.id)).toBe(session)

    await sessionFiber.dispose()
    expect(ctx.typert.lookups.get('session')).toBeUndefined()
  })
})
