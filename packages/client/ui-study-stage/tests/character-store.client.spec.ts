// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_CHARACTER, readCharacterLibrary, removeCharacterFromLibrary, saveCharacterLibrary, subscribeCharacterLibrary,
} from '../src/client/character-store.ts'
import type { CharacterLibrary } from '../src/client/character-store.ts'

afterEach(() => {
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
})

describe('offline character library', () => {
  it('starts with a neutral Study Guide and no placeholder personas', () => {
    expect(DEFAULT_CHARACTER.id).toBe('study-guide')
    expect(readCharacterLibrary()).toMatchObject({ selectedId: 'study-guide', characters: [DEFAULT_CHARACTER] })
  })

  it('returns one referentially stable snapshot until storage changes', () => {
    const first = readCharacterLibrary()
    expect(readCharacterLibrary()).toBe(first)
    const custom = { ...DEFAULT_CHARACTER, id: 'character-cache', name: 'Cached guide' }
    saveCharacterLibrary({ characters: [DEFAULT_CHARACTER, custom], selectedId: custom.id, dualIds: [custom.id, custom.id], mode: 'single' })
    const next = readCharacterLibrary()
    expect(next).not.toBe(first)
    expect(readCharacterLibrary()).toBe(next)
  })

  it('stores custom characters and the active Single/Dual choices under characters/', () => {
    const custom = { ...DEFAULT_CHARACTER, id: 'character-test', name: 'Curious guide', bio: 'A gentle questioner.' }
    const library: CharacterLibrary = {
      characters: [DEFAULT_CHARACTER, custom], selectedId: custom.id,
      dualIds: [DEFAULT_CHARACTER.id, custom.id], mode: 'single',
    }
    saveCharacterLibrary(library)
    expect(localStorage.getItem('characters/library.v1')).toBeTruthy()
    expect(readCharacterLibrary()).toEqual(library)
  })

  it('notifies header, stage, and voice surfaces after changes', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeCharacterLibrary(listener)
    saveCharacterLibrary(readCharacterLibrary())
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
  })

  it('falls back safely when app data is malformed', () => {
    localStorage.setItem('characters/library.v1', '{broken')
    expect(readCharacterLibrary().selectedId).toBe('study-guide')
  })

  it('repairs selection state when a character is removed', () => {
    const custom = { ...DEFAULT_CHARACTER, id: 'character-two', name: 'Second guide' }
    const library: CharacterLibrary = {
      characters: [DEFAULT_CHARACTER, custom], selectedId: custom.id,
      dualIds: [custom.id, DEFAULT_CHARACTER.id], mode: 'dual',
    }
    expect(removeCharacterFromLibrary(library, custom.id)).toEqual({
      characters: [DEFAULT_CHARACTER], selectedId: DEFAULT_CHARACTER.id,
      dualIds: [DEFAULT_CHARACTER.id, DEFAULT_CHARACTER.id], mode: 'dual',
    })
    expect(removeCharacterFromLibrary(library, DEFAULT_CHARACTER.id)).toEqual({
      characters: [custom], selectedId: custom.id, dualIds: [custom.id, custom.id], mode: 'dual',
    })
  })

  it('does not resurrect the default character after the owner deletes it', () => {
    const seeded = readCharacterLibrary()
    expect(seeded.characters).toEqual([DEFAULT_CHARACTER])
    saveCharacterLibrary(removeCharacterFromLibrary(seeded, DEFAULT_CHARACTER.id))
    // Simulate a reload: drop the cached snapshot and re-read storage.
    window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
    const reloaded = readCharacterLibrary()
    expect(reloaded.characters).toEqual([])
    expect(reloaded.selectedId).toBe('')
    expect(reloaded.dualIds).toEqual(['', ''])
    expect(reloaded.mode).toBe('none')
  })

  it('persists an explicitly emptied library without re-injecting the default', () => {
    saveCharacterLibrary({ characters: [], selectedId: '', dualIds: ['', ''], mode: 'none' })
    window.dispatchEvent(new StorageEvent('storage', { key: 'characters/library.v1' }))
    expect(readCharacterLibrary()).toEqual({ characters: [], selectedId: '', dualIds: ['', ''], mode: 'none' })
  })
})
