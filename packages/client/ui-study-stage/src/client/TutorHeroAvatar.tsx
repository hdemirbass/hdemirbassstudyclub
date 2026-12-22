import type { ReactNode } from 'react'
import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useSyncExternalStore } from 'react'
import { avatarFor, DEFAULT_CHARACTER, readCharacterLibrary, subscribeCharacterLibrary, useCharacterImage } from './character-store.ts'
import css from './StudyStage.module.css'

/** Welcome-home active tutor portrait, using the same avatar as the session selector. */
export function TutorHeroAvatar({ size }: HeroBrandMarkOwnerProps): ReactNode {
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
  const active = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]
  const avatar = useCharacterImage(avatarFor(active ?? DEFAULT_CHARACTER))
  return <img draggable={false} className={css.heroAvatar} width={size} height={size} src={avatar} alt={active?.name ?? ''} />
}
