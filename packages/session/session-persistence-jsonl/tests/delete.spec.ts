import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistence } from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { sessionDir } from '../src/format.ts'
import { meta, oneTurnLog } from '../../session-persistence/tests/contract.ts'

const contexts: Context[] = []
const dirs: string[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function harness(): Promise<{ persistence: SessionPersistence; root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-jsonl-delete-'))
  dirs.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  return { persistence: ctx.sessionPersistence, root }
}

/** Create + append + close: persist one whole log through the write handle. */
async function writeLog(persistence: SessionPersistence, id: string, cwd?: string): Promise<void> {
  const handle = await persistence.create(meta(id, cwd))
  try {
    await handle.append(oneTurnLog())
  } finally {
    await handle.close()
  }
}

describe('JsonlSessionPersistence.delete', () => {
  it('removes the stored log directory and every listing of the session', async () => {
    const { persistence, root } = await harness()
    const cwd = root
    await writeLog(persistence, 'gone-s', cwd)
    await writeLog(persistence, 'kept-s', cwd)
    const goneId = brandString<SessionId>('gone-s')
    const goneDir = sessionDir(root, cwd, goneId)
    expect(existsSync(goneDir)).toBe(true)

    await expect(persistence.delete(goneId)).resolves.toBe(true)

    expect(existsSync(goneDir)).toBe(false)
    await expect(persistence.stat(goneId)).resolves.toBeUndefined()
    const listed = await persistence.list()
    expect(listed.map(entry => entry.header.id)).toEqual([brandString<SessionId>('kept-s')])
    // The surviving session is untouched and still readable.
    await expect(persistence.stat(brandString<SessionId>('kept-s'))).resolves.toBeDefined()
  })

  it('reports false for an unknown session and stays idempotent', async () => {
    const { persistence } = await harness()
    const id = brandString<SessionId>('never-s')
    await expect(persistence.delete(id)).resolves.toBe(false)
    await writeLog(persistence, 'gone-s')
    await expect(persistence.delete(brandString<SessionId>('gone-s'))).resolves.toBe(true)
    await expect(persistence.delete(brandString<SessionId>('gone-s'))).resolves.toBe(false)
  })

  it('refuses while a write handle is still open in this process', async () => {
    const { persistence } = await harness()
    const id = brandString<SessionId>('open-s')
    const handle = await persistence.create(meta('open-s'))
    try {
      await handle.append(oneTurnLog())
      await expect(persistence.delete(id)).rejects.toThrow(/write handle is still open/)
    } finally {
      await handle.close()
    }
    // Once closed, deletion proceeds.
    await expect(persistence.delete(id)).resolves.toBe(true)
  })
})
