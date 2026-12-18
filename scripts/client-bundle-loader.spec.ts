import { describe, expect, it } from 'vitest'
import { inspectClientBundles } from './client-bundle-loader.ts'

describe('built client bundle module-table smoke test', () => {
  it('keeps study-stage, exam-engine, and voice-tutor requires resolvable in the injected graph', () => {
    const inspected = inspectClientBundles()
    expect(inspected.map(bundle => bundle.id)).toEqual([
      '@deepseek-ai/dsh-client-ui-study-stage',
      '@deepseek-ai/dsh-client-ui-exam-engine',
      '@deepseek-ai/dsh-voice-tutor',
    ])
    expect(inspected.every(bundle => bundle.requires > 0)).toBe(true)
  })
})
