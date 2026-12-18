import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { avatarFor, readCharacterLibrary, saveCharacterLibrary, subscribeCharacterLibrary, useCharacterImage } from './character-store.ts'
import { CharacterStudio } from './CharacterStudio.tsx'
import css from './StudyStage.module.css'

/** Compact global tutor selector and creator shown in the resident conversation header. */
export function CharacterSelector({ t }: PropsLocale<'studyStage'>): ReactNode {
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
  const [studioOpen, setStudioOpen] = useState(false)
  const [mood, setMood] = useState<import('../characters.ts').TutorMood>('neutral')
  useEffect(() => {
    const onMood = (event: Event): void => {
      const candidate = (event as CustomEvent<{ mood?: unknown }>).detail?.mood
      if (typeof candidate === 'string' && ['neutral', 'happy', 'sad', 'surprised', 'thinking', 'angry', 'confused', 'embarrassed', 'amused', 'concerned', 'determined', 'disappointed', 'wry', 'reserved', 'smiling', 'gentle', 'joyful', 'pleased', 'teasing', 'stern', 'annoyed', 'pouting', 'exasperated', 'puzzled', 'serious', 'shy', 'flustered', 'alarmed', 'shocked'].includes(candidate)) setMood(candidate as import('../characters.ts').TutorMood)
    }
    window.addEventListener('dsh-study-stage:chat-mood', onMood)
    return () => window.removeEventListener('dsh-study-stage:chat-mood', onMood)
  }, [])
  const active = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]!
  const avatar = useCharacterImage(avatarFor(active))
  const reactionAvatar = useCharacterImage(avatarFor(active, mood))
  return <>
    <div className={css.selector} aria-label={t('character.selector')}>
      <img draggable={false} src={avatar} alt="" className={css.selectorAvatar} />
      <div className={css.selectorDetails}><strong>{active.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(active.name) ? t('character.defaultName') : active.name}</strong><span>{active.bio || active.role}</span></div>
      <label className={css.selectorSelect}><span className={css.visuallyHidden}>{t('character.selector')}</span>
        <select value={library.selectedId} onChange={event => saveCharacterLibrary({ ...library, selectedId: event.currentTarget.value })}>
{library.characters.map(character => <option key={character.id} value={character.id}>{character.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(character.name) ? t('character.defaultName') : character.name}</option>)}
        </select>
      </label>
      <Button size="sm" variant="outline" onClick={() => setStudioOpen(true)}>{t('character.manage')}</Button>
      <details className={css.dualPicker}><summary>{t('mode.dual')}</summary><div>
        {[0, 1].map(index => <label key={index}>{index === 0 ? t('character.tutorOne') : t('character.tutorTwo')}<select value={library.dualIds[index]} onChange={event => {
          const dualIds = [...library.dualIds] as [string, string]; dualIds[index] = event.currentTarget.value
          saveCharacterLibrary({ ...library, dualIds })
        }}>{library.characters.map(character => <option key={character.id} value={character.id}>{character.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(character.name) ? t('character.defaultName') : character.name}</option>)}</select></label>)}
      </div></details>
      <details className={css.reactionCard}>
        <summary>{t('reply.latest')}</summary>
        <div className={css.reactionBody}>
          <img draggable={false} className={css.reactionAvatar} src={reactionAvatar} alt="" />
          <span><strong>{active.name}</strong><small>{t(`mood.${mood}`)}</small></span>
        </div>
      </details>
    </div>
    <CharacterStudio open={studioOpen} onClose={() => setStudioOpen(false)} library={library} t={t} />
  </>
}
