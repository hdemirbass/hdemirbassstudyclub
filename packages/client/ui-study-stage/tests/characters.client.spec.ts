import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CHARACTER_PACK, loadCharacterPack, resolveCharacterSprite,
} from '../src/characters.ts'
import { parseMoodTags } from '../src/mood.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('character pack loader', () => {
  it('ships one neutral Study Guide with optional expression slots', () => {
    expect(DEFAULT_CHARACTER_PACK.personas).toHaveLength(1)
    expect(DEFAULT_CHARACTER_PACK.defaultSingle).toBe('study-guide')
    expect(DEFAULT_CHARACTER_PACK.personas[0]?.name).toEqual({ en: 'Study Guide', tr: 'Çalışma Rehberi', zh: '学习伙伴' })
    expect(DEFAULT_CHARACTER_PACK.moods).toHaveLength(29)
    expect(DEFAULT_CHARACTER_PACK.moods).toContain('disappointed')
    expect(DEFAULT_CHARACTER_PACK.personas[0]?.sprites).toEqual({})
    expect(DEFAULT_CHARACTER_PACK.personas[0]?.fallbackSvg).toMatch(/\.svg$/u)
  })

  it('rejects a malformed pack', () => {
    expect(() => loadCharacterPack({ personas: [] })).toThrow('invalid character pack')
  })

  it('uses the PNG slot when present and the SVG fallback when it is absent', () => {
    const persona = DEFAULT_CHARACTER_PACK.personas[0]!
    const uploaded = { ...persona, sprites: { happy: 'portrait.jpg' } }
    const withPng = resolveCharacterSprite(uploaded, 'happy', {
      [persona.id]: { happy: 'fallback.svg' },
    })
    expect(withPng.url).toBe('portrait.jpg')
    expect(withPng.isFallback).toBe(false)

    const withoutPng = resolveCharacterSprite({ ...persona, sprites: {} }, 'happy', {
      [persona.id]: { happy: 'fallback.svg' },
    })
    expect(withoutPng.url).toBe('fallback.svg')
    expect(withoutPng.fallbackUrl).toBe('fallback.svg')
    expect(withoutPng.isFallback).toBe(true)
  })
})

describe('assistant mood tags', () => {
  it('strips every tag and keeps the last valid mood', () => {
    const parsed = parseMoodTags('[mood:happy] Start here. [mood:thinking] What would you try next?')
    expect(parsed.text).toBe('Start here. What would you try next?')
    expect(parsed.mood).toBe('thinking')
  })

  it('normalizes legacy spellings and maps explaining to neutral', () => {
    expect(parseMoodTags('[mood:explaining] An explanation.').mood).toBe('neutral')
    expect(parseMoodTags('[mood:embrassed] A typo from an older prompt.').mood).toBe('embarrassed')
  })

  it('ignores unknown moods while still stripping the tag', () => {
    const parsed = parseMoodTags('[mood:unknown] Keep this hint.')
    expect(parsed.text).toBe('Keep this hint.')
    expect(parsed.mood).toBeUndefined()
  })
})

describe('native card styling', () => {
  it('keeps the customizable JSON pack and the bundled asset copy identical', () => {
    const rootPack = readFileSync(join(root, 'characters/characters.json'), 'utf8')
    const assetPack = readFileSync(join(root, 'src/client/assets/characters/characters.json'), 'utf8')
    expect(assetPack).toBe(rootPack)
  })

  it('clones the shipped action-card frame verbatim', () => {
    const study = readFileSync(join(root, 'src/client/StudyStage.module.css'), 'utf8')
    const shipped = readFileSync(join(root, '../ui-action-cards/src/client/Card.module.css'), 'utf8')
    const shippedLines = shipped.split('\n').filter(line => line.startsWith('.'))
    const studyLines = study.split('\n').filter(line => line.startsWith('.'))
    expect(studyLines.slice(0, shippedLines.length)).toEqual(shippedLines)
  })
})
