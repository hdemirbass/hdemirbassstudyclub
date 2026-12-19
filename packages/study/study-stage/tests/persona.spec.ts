import { describe, expect, it } from 'vitest'
import { buildStudyStageSystemPrompt, parseActiveTutorProfile } from '../src/persona.ts'

describe('active tutor prompt identity', () => {
  it('includes the selected character and personality while forbidding harness identity', () => {
    const profile = parseActiveTutorProfile({
      mode: 'single', primary: { name: 'Shaula', bio: 'A patient astronomy tutor', personality: 'Warm, curious, and playful.' },
    })
    expect(profile).toEqual({
      mode: 'single', primary: { name: 'Shaula', bio: 'A patient astronomy tutor', personality: 'Warm, curious, and playful.' },
    })
    const systemPrompt = buildStudyStageSystemPrompt('Socratic tutoring baseline.', profile)
    expect(systemPrompt).toContain('Socratic tutoring baseline.')
    expect(systemPrompt).toContain('"Shaula"')
    expect(systemPrompt).toContain('"Warm, curious, and playful."')
    expect(systemPrompt).toContain("NEVER identify yourself as 'lead'")
    expect(systemPrompt).toContain("NEVER mention 'DeepSeek Harness'")
  })

  it('does not add a character override for none and rejects invalid or image-bearing payloads', () => {
    expect(buildStudyStageSystemPrompt('Base prompt.', parseActiveTutorProfile({ mode: 'none' }))).toBe('Base prompt.')
    for (const value of [null, [], { mode: 'other' }, { mode: 'single', avatar: 'image' },
      { mode: 'single', primary: { name: 3, bio: '', personality: '' } },
      { mode: 'single', primary: { name: 'x'.repeat(97), bio: '', personality: '' } },
      { mode: 'dual', primary: { name: 'A', bio: '', personality: '' } },
      { mode: 'single', primary: { name: 'Shaula', bio: '', personality: '', avatar: 'data:image/png;base64,AA==' } }]) {
      expect(parseActiveTutorProfile(value)).toBeUndefined()
    }
  })

  it('includes the active partner in dual mode and validates oversized biography and personality fields', () => {
    const dual = parseActiveTutorProfile({ mode: 'dual',
      primary: { name: 'Shaula', bio: 'First', personality: 'Curious' },
      secondary: { name: 'Mira', bio: 'Second', personality: 'Precise' },
    })
    const prompt = buildStudyStageSystemPrompt('Baseline', dual)
    expect(prompt).toContain('"Shaula"')
    expect(prompt).toContain('"Mira"')
    expect(parseActiveTutorProfile({ mode: 'single', primary: { name: 'A', bio: 'x'.repeat(501), personality: '' } })).toBeUndefined()
    expect(parseActiveTutorProfile({ mode: 'single', primary: { name: 'A', bio: '', personality: 'x'.repeat(2_001) } })).toBeUndefined()
  })
})
