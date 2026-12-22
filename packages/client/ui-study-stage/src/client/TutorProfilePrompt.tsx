import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { readCharacterLibrary } from './character-store.ts'
import css from './StudyStage.module.css'

/** Adds the selected local tutor profile to the next learner message without replacing its draft. */
export function TutorProfilePrompt({ inputActions, useInput, t }: PropsRuntime<'conversation.input.left'> & PropsLocale<'studyStage'>): ReactNode {
  const draft = useInput(state => state.draft)
  return <Button size="sm" variant="outline" className={css.profilePrompt} onClick={() => {
    const library = readCharacterLibrary()
    const selected = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]
    if (selected === undefined) return
    const profiles = library.dualIds.map(id => library.characters.find(character => character.id === id) ?? selected)
    const active = profiles.map(character => `Tutor profile for ${character.name}: role: ${character.role}. Personality and style: ${character.personality}.`)
    inputActions.setDraft(`${draft.trim()}${draft.trim() ? '\n\n' : ''}${active.join('\n')}\nKeep tutoring Socratic: guide with a concise hint or question before giving a complete answer.`)
  }}>{t('character.addProfile')}</Button>
}
