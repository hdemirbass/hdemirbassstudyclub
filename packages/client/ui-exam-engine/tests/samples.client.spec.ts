import { afterEach, describe, expect, it, vi } from 'vitest'

describe('bundled sample exam packs', () => {
  afterEach(() => {
    vi.doUnmock('../src/client/validation.ts')
    vi.resetModules()
  })

  it('bundles the valid TYT and IELTS packs through schema validation', async () => {
    const { samplePacks } = await import('../src/client/samples.ts')
    expect(samplePacks).toHaveLength(2)
    expect(samplePacks.map(pack => pack.language).sort()).toEqual(['en', 'tr'])
    for (const pack of samplePacks) {
      expect(pack.questions.length).toBeGreaterThan(0)
      expect(pack.title.length).toBeGreaterThan(0)
    }
  })

  it('throws an explicit error when a bundled sample fails schema validation', async () => {
    vi.resetModules()
    vi.doMock('../src/client/validation.ts', () => ({
      parseExamPack: () => undefined,
    }))
    await expect(import('../src/client/samples.ts')).rejects.toThrow('Bundled exam sample tyt-mini.json does not match')
  })
})
