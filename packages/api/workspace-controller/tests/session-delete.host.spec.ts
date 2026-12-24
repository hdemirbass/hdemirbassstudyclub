import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { type SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import WorkspaceController from '../src/index.ts'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const roots: Context[] = []
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function stageDir(root: string, name: string): string {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  return path
}

async function harness() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-session-delete-')))
  tempDirs.push(root)
  const ctx = new Context()
  roots.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend())
  const storageDomain = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', storageDomain)
  ctx.provide('storageDomain', storageDomain)
  const stored = new Set<string>()
  const persistence = {
    list: () => Promise.resolve([]),
    stat: vi.fn(async (id: SessionId) => stored.has(id) ? { header: { id } } : undefined),
    delete: vi.fn(async (id: SessionId) => stored.delete(id)),
  }
  ctx.provide('sessionPersistence', persistence as never)
  const forgetSession = vi.fn(async (_id: SessionId) => {})
  ctx.provide('sessionProjectionCache', { forgetSession } as never)
  const dispose = vi.fn(async (_id: SessionId) => true)
  ctx.provide('agents', { dispose } as never)
  await ctx.plugin(WorkspaceRegistry)
  const noop = (): void => {}
  ctx.provide('typert', {
    lookups: { configure: () => noop },
    contexts: { configureHost: () => noop },
    resources: { register: vi.fn(() => noop) },
  } as never)
  new RemoteAccessService(ctx)
  const controller = new WorkspaceController(ctx, { documentsDirectory: root })
  return { controller, ctx, root, stored, persistence, forgetSession, dispose }
}

describe('WorkspaceController.deleteSession', () => {
  it('stops, forgets, disposes, deletes the log, and drops every registry reference', async () => {
    const { controller, ctx, root, stored, persistence, forgetSession, dispose } = await harness()
    const created = await controller.create({ path: stageDir(root, 'delete-home') })
    const workspaceId = created.workspace.workspaceId
    const workspace = ctx.workspaceRegistry.get(workspaceId)!
    const gone = brandString<SessionId>('gone')
    const kept = brandString<SessionId>('kept')
    for (const id of [gone, kept]) {
      await createLiveSession(ctx, { id, meta: { cwd: created.workspace.path } })
      await workspace.attachSession(id)
      stored.add(id)
    }
    await controller.pinSession({ sessionId: gone })
    const stops: string[] = []
    const stopListening = ctx.on('workspace/session-stop', ({ sessionId }) => { stops.push(String(sessionId)) })

    await expect(controller.deleteSession({ sessionId: gone })).resolves.toEqual({ deleted: true })
    stopListening()

    expect(stops).toEqual(['gone'])
    expect(forgetSession).toHaveBeenCalledWith(gone)
    expect(dispose).toHaveBeenCalledWith(gone)
    // The checkpoint is forgotten before detachment can flush it back.
    expect(forgetSession.mock.invocationCallOrder[0]!)
      .toBeLessThan(dispose.mock.invocationCallOrder[0]!)
    expect(persistence.delete).toHaveBeenCalledWith(gone)
    expect(stored.has('gone')).toBe(false)
    // Registry references are gone; the other session is untouched.
    expect(ctx.workspaceRegistry.get(workspaceId)!.sessionIds).toEqual(['kept'])
    expect(ctx.workspaceRegistry.pinnedSessionIds).not.toContain('gone')
    expect(ctx.workspaceRegistry.archivedSessionIds).not.toContain('gone')
    expect(stored.has('kept')).toBe(true)
  })

  it('keeps the archived state when the persistence delete fails', async () => {
    const { controller, ctx, root, stored, persistence } = await harness()
    const created = await controller.create({ path: stageDir(root, 'delete-fails') })
    const id = brandString<SessionId>('locked-one')
    await createLiveSession(ctx, { id, meta: { cwd: created.workspace.path } })
    stored.add(id)
    await controller.archiveSession({ sessionId: id })
    expect(ctx.workspaceRegistry.archivedSessionIds).toContain('locked-one')

    // The stored log refuses to vanish (residual Windows locks can do this):
    // the failure must surface AND the registry references stay untouched, so
    // the session remains archived instead of resurfacing under Ungrouped.
    persistence.delete = vi.fn(async (_id: SessionId) => { throw new Error('EBUSY: resource busy') })
    await expect(controller.deleteSession({ sessionId: id })).rejects.toThrowError('EBUSY')
    expect(ctx.workspaceRegistry.archivedSessionIds).toContain('locked-one')
    expect(stored.has('locked-one')).toBe(true)

    // Once the backend stops failing, a retry deletes completely.
    persistence.delete = vi.fn(async (target: SessionId) => stored.delete(target))
    await expect(controller.deleteSession({ sessionId: id })).resolves.toEqual({ deleted: true })
    expect(ctx.workspaceRegistry.archivedSessionIds).toEqual([])
    expect(stored.has('locked-one')).toBe(false)
  })

  it('deletes even when stat cannot prove the session exists', async () => {
    const { controller, ctx, root, stored, persistence } = await harness()
    const created = await controller.create({ path: stageDir(root, 'delete-stat-fails') })
    // stat refuses (e.g. duplicate artifacts across storage buckets): the
    // backend delete itself is the authority and must still run — the id is
    // attached, so it is known even though stat cannot prove it.
    const id = brandString<SessionId>('dupes-one')
    await createLiveSession(ctx, { id, meta: { cwd: created.workspace.path } })
    await ctx.workspaceRegistry.get(created.workspace.workspaceId)!.attachSession(id)
    stored.add(id)
    persistence.stat = vi.fn(async (_id: SessionId) => { throw new Error('duplicate session artifacts') })

    await expect(controller.deleteSession({ sessionId: id }))
      .resolves.toEqual({ deleted: true })
    expect(stored.has('dupes-one')).toBe(false)
    expect(ctx.workspaceRegistry.get(created.workspace.workspaceId)!.sessionIds).not.toContain('dupes-one')
  })

  it('deletes an archived session too', async () => {
    const { controller, ctx, root, stored, persistence } = await harness()
    const created = await controller.create({ path: stageDir(root, 'delete-archived') })
    const id = brandString<SessionId>('archived-one')
    await createLiveSession(ctx, { id, meta: { cwd: created.workspace.path } })
    stored.add(id)
    await controller.archiveSession({ sessionId: id })
    expect(ctx.workspaceRegistry.archivedSessionIds).toContain('archived-one')

    await expect(controller.deleteSession({ sessionId: id })).resolves.toEqual({ deleted: true })
    expect(persistence.delete).toHaveBeenCalledWith(id)
    expect(ctx.workspaceRegistry.archivedSessionIds).toEqual([])
  })

  it('deletes a stored-only session that nothing references any more', async () => {
    const { controller, root, stored, persistence } = await harness()
    await controller.create({ path: stageDir(root, 'delete-stored') })
    stored.add('stored-only')

    await expect(controller.deleteSession({ sessionId: brandString<SessionId>('stored-only') }))
      .resolves.toEqual({ deleted: true })
    expect(persistence.delete).toHaveBeenCalledWith(brandString<SessionId>('stored-only'))
    expect(stored.has('stored-only')).toBe(false)
  })

  it('refuses traversal-shaped and unknown ids without touching storage', async () => {
    const { controller, root, persistence, forgetSession, dispose } = await harness()
    await controller.create({ path: stageDir(root, 'delete-refused') })

    for (const bad of ['../evil', 'a/b', 'a\\b', '..', '']) {
      await expect(controller.deleteSession({ sessionId: brandString<SessionId>(bad) }))
        .rejects.toMatchObject({ code: 'gateway/bad-request' })
    }
    await expect(controller.deleteSession({ sessionId: brandString<SessionId>('ghost') }))
      .rejects.toMatchObject({ code: 'session/not-found' })

    expect(persistence.delete).not.toHaveBeenCalled()
    expect(forgetSession).not.toHaveBeenCalled()
    expect(dispose).not.toHaveBeenCalled()
  })
})
