import { useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { avatarFor, readCharacterLibrary, saveCharacterLibrary, subscribeCharacterLibrary, useCharacterImage } from './character-store.ts'
import { CharacterStudio } from './CharacterStudio.tsx'
import css from './StudyStage.module.css'

function TutorOption({ character, active, label, bio, onSelect, activeLabel }: {
  character: ReturnType<typeof readCharacterLibrary>['characters'][number]
  active: boolean
  label: string
  bio: string
  onSelect: () => void
  activeLabel: string
}): ReactNode {
  const image = useCharacterImage(avatarFor(character))
  return <button type="button" role="option" aria-selected={active} className={css.tutorOption} onClick={onSelect}>
    <img src={image} alt="" draggable={false} className={css.miniAvatar} />
    <span className={css.tutorOptionText}><strong>{label}</strong><small>{bio}</small></span>
    {active && <span aria-label={activeLabel} className={css.activeCheck}>✓</span>}
  </button>
}

/** Compact tutor chooser shown in the conversation header. */
export function CharacterSelector({ t }: PropsLocale<'studyStage'>): ReactNode {
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
  const [studioOpen, setStudioOpen] = useState(false)
  const [open, setOpen] = useState(false)
  const active = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]!
  const avatar = useCharacterImage(avatarFor(active))
  const displayName = (name: string, id: string): string => id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(name) ? t('character.defaultName') : name
  return <>
    <div className={css.selectorRoot}>
      <button type="button" className={css.selectorTrigger} aria-label={t('character.selector')} aria-haspopup="listbox"
        aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <img src={avatar} alt="" draggable={false} className={css.selectorAvatar} />
        <span className={css.selectorDetails}><strong>{displayName(active.name, active.id)}</strong></span>
        <span aria-hidden="true" className={css.selectorChevron}>▾</span>
      </button>
      {open && <div className={css.tutorPopover}>
        <div className={css.tutorList} role="listbox" aria-label={t('character.selector')}>
          {library.characters.map(character => <TutorOption key={character.id} character={character} active={active.id === character.id}
            label={displayName(character.name, character.id)} bio={character.bio || character.role} activeLabel={t('character.active')}
            onSelect={() => { saveCharacterLibrary({ ...library, selectedId: character.id }); setOpen(false) }} />)}
          <button type="button" className={css.tutorOption} onClick={() => {
            const normal = library.characters.find(character => character.id === 'study-guide')
            if (normal) saveCharacterLibrary({ ...library, selectedId: normal.id })
            setOpen(false)
          }}><span className={css.normalIcon} aria-hidden="true">○</span><span className={css.tutorOptionText}><strong>{t('character.normalMode')}</strong><small>{t('character.normalModeHint')}</small></span></button>
        </div>
        <label className={css.dualToggle}><span>{t('mode.dual')}</span><input type="checkbox" onChange={event => window.dispatchEvent(new CustomEvent('dsh-study-stage:mode', { detail: event.currentTarget.checked ? 'dual' : 'single' }))} /></label>
        <Button size="sm" variant="outline" onClick={() => { setStudioOpen(true); setOpen(false) }}>{t('character.manage')}</Button>
      </div>}
    </div>
    <CharacterStudio open={studioOpen} onClose={() => setStudioOpen(false)} library={library} t={t} />
  </>
}
