import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Button, MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { avatarFor, DEFAULT_CHARACTER, readCharacterLibrary, saveCharacterLibrary, subscribeCharacterLibrary, useCharacterThumbnail } from './character-store.ts'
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
  const image = useCharacterThumbnail(avatarFor(character))
  return <button type="button" role="option" aria-selected={active} className={css.tutorOption} onClick={onSelect}>
    <img src={image} alt="" draggable={false} className={css.miniAvatar} />
    <span className={css.tutorOptionText}><strong>{label}</strong><small>{bio}</small></span>
    {active && <span aria-label={activeLabel} className={css.activeCheck}>✓</span>}
  </button>
}

/** Compact tutor chooser above the session composer; on hero (`placement === 'hero'`) runs hooks/sync only. */
export function CharacterSelector({ t, placement }: PropsLocale<'studyStage'> & { readonly placement?: 'hero' | 'session' }): ReactNode {
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
  useEffect(() => {
    let disposed = false
    let retryTimer: number | undefined
    let request: AbortController | undefined
    let attempts = 0
    const sync = (retry = false): void => {
      if (!retry) attempts = 0
      attempts++
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      retryTimer = undefined
      const current = readCharacterLibrary()
      const byId = new Map(current.characters.map(character => [character.id, character]))
      const selected = byId.get(current.selectedId) ?? current.characters[0]
      const primary = current.mode === 'dual' ? byId.get(current.dualIds[0]) ?? selected : selected
      const secondary = byId.get(current.dualIds[1])
      const metadata = current.mode === 'none' || primary === undefined
        ? { mode: 'none' as const }
        : current.mode === 'dual'
          ? { mode: 'dual' as const, primary: { name: primary.name, bio: primary.bio, personality: primary.personality }, secondary: {
            name: (secondary ?? primary).name, bio: (secondary ?? primary).bio, personality: (secondary ?? primary).personality,
          } }
          : { mode: 'single' as const, primary: { name: primary.name, bio: primary.bio, personality: primary.personality } }
      request?.abort()
      const controller = new AbortController()
      request = controller
      void fetch('/api/study-stage/active-tutor', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(metadata), signal: controller.signal,
      }).then(response => {
        if (response.ok) return
        if (response.status === 408 || response.status === 429 || response.status >= 500) throw new Error(`Tutor sync failed with HTTP ${response.status}`)
        console.warn(`Tutor sync stopped: HTTP ${response.status}`)
      }).catch(() => {
        if (!disposed && request === controller && attempts < 4) retryTimer = window.setTimeout(() => sync(true), 2_000)
      })
    }
    const restart = (): void => sync()
    const unsubscribe = subscribeCharacterLibrary(restart)
    window.addEventListener('online', restart)
    sync()
    return () => {
      disposed = true
      request?.abort()
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      window.removeEventListener('online', restart)
      unsubscribe()
    }
  }, [])
  const [studioOpen, setStudioOpen] = useState(false)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])
  const [mood, setMood] = useState<import('../characters.ts').TutorMood>('neutral')
  useEffect(() => {
    const onMood = (event: Event): void => {
      const candidate = (event as CustomEvent<{ mood?: unknown }>).detail?.mood
      if (typeof candidate === 'string' && ['neutral', 'happy', 'sad', 'surprised', 'thinking', 'angry', 'confused', 'embarrassed', 'amused', 'concerned', 'determined', 'disappointed', 'wry', 'reserved', 'smiling', 'gentle', 'joyful', 'pleased', 'teasing', 'stern', 'annoyed', 'pouting', 'exasperated', 'puzzled', 'serious', 'shy', 'flustered', 'alarmed', 'shocked'].includes(candidate)) setMood(candidate as import('../characters.ts').TutorMood)
    }
    window.addEventListener('dsh-study-stage:chat-mood', onMood)
    return () => window.removeEventListener('dsh-study-stage:chat-mood', onMood)
  }, [])
  const active = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]
  const avatar = useCharacterThumbnail(avatarFor(active ?? DEFAULT_CHARACTER))
  const reactionAvatar = useCharacterThumbnail(avatarFor(active ?? DEFAULT_CHARACTER, mood))
  // Keep every hook and the active-tutor sync effect above running on Welcome; only omit the small trigger pill there.
  if (placement === 'hero') return null
  const displayName = (name: string, id: string): string => id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(name) ? t('character.defaultName') : name
  const selectTutor = (id: string): void => {
    saveCharacterLibrary({ ...library, selectedId: id, mode: 'single' })
    document.dispatchEvent(new CustomEvent('dsh-study-stage:mode', { detail: 'single' }))
    setOpen(false)
  }
  return <>
    <div ref={rootRef} className={css.selectorRoot}>
      <button type="button" className={css.selectorTrigger} aria-label={t('character.selector')} title={active ? displayName(active.name, active.id) : t('character.none')} aria-haspopup="listbox"
        aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <img src={avatar} alt="" draggable={false} className={css.selectorAvatar} />
        <span className={css.selectorName}>{active ? displayName(active.name, active.id) : t('character.none')}</span>
        <svg className={css.selectorChevron} width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <MenuSurface className={css.tutorPopover}>
        <div className={css.tutorList} role="listbox" aria-label={t('character.selector')}>
          {library.characters.map(character => <TutorOption key={character.id} character={character} active={library.mode !== 'none' && library.mode !== 'dual' && active?.id === character.id}
            label={displayName(character.name, character.id)} bio={character.bio || character.role} activeLabel={t('character.active')}
            onSelect={() => selectTutor(character.id)} />)}
          <button type="button" role="option" aria-selected={library.mode === 'none'} className={css.tutorOption} onClick={() => {
            saveCharacterLibrary({ ...library, mode: 'none' }); setOpen(false)
          }}><span className={css.normalIcon} aria-hidden="true">○</span><span className={css.tutorOptionText}><strong>{t('character.none')}</strong><small>{t('character.normalModeHint')}</small></span></button>
        </div>
        <label className={css.dualToggle}><span>{t('mode.dual')}</span><input type="checkbox" checked={library.mode === 'dual'} disabled={library.characters.length === 0} onChange={event => {
          const mode = event.currentTarget.checked ? 'dual' : 'single'
          saveCharacterLibrary({ ...library, mode })
          document.dispatchEvent(new CustomEvent('dsh-study-stage:mode', { detail: mode }))
        }} /></label>
        <details className={css.reactionCard}>
          <summary>{t('reply.latest')}</summary>
          <div className={css.reactionBody}>
            <img draggable={false} className={css.reactionAvatar} src={reactionAvatar} alt="" />
            <span><strong>{active?.name ?? t('character.none')}</strong><small>{t(`mood.${mood}`)}</small></span>
          </div>
        </details>
        <Button size="sm" variant="outline" onClick={() => { setStudioOpen(true); setOpen(false) }}>{t('character.manage')}</Button>
      </MenuSurface>}
    </div>
    <CharacterStudio open={studioOpen} onClose={() => setStudioOpen(false)} library={library} t={t} />
  </>
}
