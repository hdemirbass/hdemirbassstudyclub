/** Native split-screen character stage with Single and Dual-Tutor modes. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react'
import { SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  resolveCharacterSprite, TUTOR_MOODS,
  type CharacterPersona, type TutorMood,
} from '../characters.ts'
import { CHARACTER_FALLBACK_SPRITES } from './character-assets.ts'
import type { StudyStageKey } from './locales.ts'
import { parseAssistantReplies, type EventStore, type LocaleStore } from './replies.ts'
import { StudyTools, type StudyWorkspaceRemote } from './StudyTools.tsx'
import css from './StudyStage.module.css'
import { CharacterStudio } from './CharacterStudio.tsx'
import { avatarFor, readCharacterLibrary, saveCharacterLibrary, subscribeCharacterLibrary, useCharacterImage } from './character-store.ts'

/** Business face injected by the client plugin for one Session. */
export interface StudyStageViewInjected {
  readonly replies: EventStore
  readonly locale: LocaleStore
  readonly workspaceFiles: StudyWorkspaceRemote
}

type StudyMode = 'single' | 'dual'
type ProductLanguage = 'en' | 'tr' | 'zh'
interface VoiceStageState { readonly personaId: string; readonly mood: TutorMood; readonly speaking: boolean }
type VoiceStageEvent = CustomEvent<VoiceStageState>
export type StudyStageTranslate = PropsLocale<'studyStage'>['t']

function UsersIcon(): ReactNode {
  return (
    <svg width={13} height={13} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="5.5" cy="5" r="2.2" />
      <path d="M1.8 13.2c0-2.2 1.6-3.7 3.7-3.7s3.7 1.5 3.7 3.7" />
      <path d="M10.2 2.9a2.2 2.2 0 0 1 0 4.2M11.4 9.6c1.7.3 2.8 1.7 2.8 3.6" />
    </svg>
  )
}

/** Ambient portrait frame with a non-draggable crisp foreground image and mood badge. */
function CharacterPortrait({ persona, mood, speaking, language, t, onSpriteError }: {
  readonly persona: CharacterPersona
  readonly mood: TutorMood
  readonly speaking: boolean
  readonly language: ProductLanguage
  readonly t: StudyStageTranslate
  readonly onSpriteError: (event: SyntheticEvent<HTMLImageElement>, fallbackUrl: string) => void
}): ReactNode {
  const sprite = resolveCharacterSprite(persona, mood, CHARACTER_FALLBACK_SPRITES)
  const image = useCharacterImage(sprite.url)
  const fallbackImage = useCharacterImage(sprite.fallbackUrl)
  const src = image ?? fallbackImage
  const moodKey = `mood.${mood}` as StudyStageKey
  return (
    <div className={css.portraitFrame} data-persona={persona.id} data-mood={mood} data-speaking={speaking}>
      {src !== undefined && (
        <img
          className={css.portraitBackdrop}
          src={src}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={event => { if (fallbackImage !== undefined) onSpriteError(event, fallbackImage) }}
        />
      )}
      {src !== undefined && (
        <img
          className={css.sprite}
          src={src}
          alt={persona.name[language]}
          draggable={false}
          data-fallback={sprite.isFallback ? 'true' : 'false'}
          onError={event => { if (fallbackImage !== undefined) onSpriteError(event, fallbackImage) }}
        />
      )}
      <span className={css.moodBadge}>{t(moodKey)}</span>
    </div>
  )
}

function PersonaMeta({ persona, language }: {
  readonly persona: CharacterPersona
  readonly language: ProductLanguage
}): ReactNode {
  return (
    <div className={css.personaMeta}>
      <strong className={css.personaName}>{persona.name[language]}</strong>
      {persona.description[language] !== '' && <p className={css.personaBio}>{persona.description[language]}</p>}
      <div className={css.badges}>
        <span className={css.roleBadge}>{persona.role[language]}</span>
      </div>
    </div>
  )
}

/** Render the study stage as one Conversation View tab. */
export function StudyStageView({ replies, locale, workspaceFiles, sessionId, inputActions, t }: ConvViewProps
  & InjectFace<StudyStageViewInjected>
  & PropsLocale<'studyStage'>): ReactNode {
  const [focus, setFocus] = useState('')
  const [studioOpen, setStudioOpen] = useState(false)
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
  const [mode, setMode] = useState<StudyMode>(library.mode === 'dual' ? 'dual' : 'single')
  useEffect(() => { setMode(library.mode === 'dual' ? 'dual' : 'single') }, [library.mode])
  const [voiceState, setVoiceState] = useState<VoiceStageState | undefined>()
  useEffect(() => {
    const onVoiceState = (event: Event): void => {
      const detail = (event as VoiceStageEvent).detail
      if (detail && typeof detail.personaId === 'string' && typeof detail.mood === 'string'
        && TUTOR_MOODS.includes(detail.mood as TutorMood) && typeof detail.speaking === 'boolean') setVoiceState(detail)
    }
    const onMode = (event: Event): void => {
      const mode = (event as CustomEvent<unknown>).detail
      if (mode === 'single' || mode === 'dual') setMode(mode)
    }
    document.addEventListener('dsh-study-stage:voice-state', onVoiceState)
    document.addEventListener('dsh-study-stage:mode', onMode)
    return () => {
      document.removeEventListener('dsh-study-stage:voice-state', onVoiceState)
      document.removeEventListener('dsh-study-stage:mode', onMode)
    }
  }, [])

  const subscribeReplies = useCallback((listener: () => void) => replies.subscribe(listener), [replies])
  const getReplies = useCallback(() => replies.getSnapshot(), [replies])
  const eventWindow = useSyncExternalStore(subscribeReplies, getReplies)
  const parsedReplies = useMemo(() => parseAssistantReplies(eventWindow.entries), [eventWindow])

  const subscribeLocale = useCallback((listener: () => void) => locale.subscribe(listener), [locale])
  const getLocale = useCallback(() => locale.getSnapshot(), [locale])
  const localeSnapshot = useSyncExternalStore(subscribeLocale, getLocale)
  const activeLocale = localeSnapshot.active.toLowerCase()
  const language: ProductLanguage = activeLocale.startsWith('tr') ? 'tr' : activeLocale.startsWith('zh') ? 'zh' : 'en'

  const toPersona = (character: (typeof library.characters)[number]): CharacterPersona => ({
    id: character.id,
    name: {
      en: character.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(character.name) ? 'Study Guide' : character.name,
      tr: character.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(character.name) ? 'Çalışma Rehberi' : character.name,
      zh: character.id === 'study-guide' && ['Study Guide', '学习伙伴'].includes(character.name) ? '学习伙伴' : character.name,
    },
    role: { en: character.role || 'Socratic study tutor', tr: character.role || 'Sokratik çalışma rehberi', zh: character.role || '苏格拉底式学习导师' },
    description: { en: character.bio, tr: character.bio, zh: character.bio },
    accent: '#73809b', fallbackSvg: avatarFor(character), sprites: character.moods,
  })
  const selectedCharacter = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]
  const singlePersona = selectedCharacter !== undefined ? toPersona(selectedCharacter) : undefined
  const dualPersonas = selectedCharacter !== undefined
    ? library.dualIds.map(id => library.characters.find(character => character.id === id) ?? selectedCharacter).map(toPersona)
    : []
  const stagePersonas: CharacterPersona[] = []
  if (mode === 'dual') stagePersonas.push(...dualPersonas)
  else if (singlePersona !== undefined) stagePersonas.push(singlePersona)
  const latestReply = parsedReplies.at(-1)
  const mood: TutorMood = latestReply?.mood ?? 'neutral'
  useEffect(() => {
    if (latestReply?.mood !== undefined) {
      window.dispatchEvent(new CustomEvent('dsh-study-stage:chat-mood', { detail: { mood: latestReply.mood } }))
    }
  }, [latestReply?.id, latestReply?.mood])
  const stageMood = (persona: CharacterPersona): TutorMood => voiceState?.personaId === persona.id ? voiceState.mood : mood

  const modeItems = useMemo<readonly [SegmentedTab<StudyMode>, ...SegmentedTab<StudyMode>[]]>(() => [
    { value: 'single', label: t('mode.single'), id: 'study-stage-single', panelId: 'study-stage-single-panel' },
    { value: 'dual', label: t('mode.dual'), id: 'study-stage-dual', panelId: 'study-stage-dual-panel' },
  ], [t])

  const onModeChange = useCallback((value: StudyMode): void => {
    setMode(value)
    saveCharacterLibrary({ ...library, mode: value })
  }, [library])

  const onSpriteError = useCallback((event: SyntheticEvent<HTMLImageElement>, fallbackUrl: string): void => {
    const image = event.currentTarget
    if (image.dataset.fallback === 'true') return
    image.dataset.fallback = 'true'
    image.src = fallbackUrl
  }, [])

  const applyFocus = useCallback((): void => {
    const profiles: (typeof library.characters)[number][] = []
    if (selectedCharacter !== undefined) {
      if (mode === 'dual') profiles.push(...library.dualIds.map(id => library.characters.find(character => character.id === id) ?? selectedCharacter))
      else profiles.push(selectedCharacter)
    }
    const guidance = profiles.map(character => `Tutor profile for ${character.name}: ${character.role}. ${character.personality}`.trim()).join('\n')
    inputActions.setDraft(`${t(mode === 'dual' ? 'dual.prompt' : 'single.prompt')}\n${guidance}\n${focus}`.trim())
  }, [focus, inputActions, library, mode, selectedCharacter, t])

  const onFocusKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      applyFocus()
    }
  }, [applyFocus])

  return (
    <section className={css.root} aria-label={t('stage.title')}>
      <div className={css.stageContent}>
        <header className={css.header}>
          <div className={css.headerCopy}>
            <h1 className={css.stageTitle}>{t('stage.title')}</h1>
            <p className={css.stageSubtitle}>{t('stage.subtitle')}</p>
          </div>
          <div className={css.headerActions}>
            <button type="button" className={css.manageButton} onClick={() => setStudioOpen(true)}>
              <UsersIcon />
              <span>{t('character.manage')}</span>
            </button>
            <SegmentedTabs
              className={css.modeTabs}
              items={modeItems}
              value={mode}
              onChange={onModeChange}
              label={t('mode.label')}
              size="sm"
            />
          </div>
        </header>
        <div className={css.mainGrid}>
          <section className={css.personaCard}>
            <div
              className={mode === 'dual' ? css.portraitGridDual : css.portraitGrid}
              id={mode === 'dual' ? 'study-stage-dual-panel' : 'study-stage-single-panel'}
              role="tabpanel"
              aria-labelledby={mode === 'dual' ? 'study-stage-dual' : 'study-stage-single'}
            >
              {stagePersonas.map((persona, index) => (
                <CharacterPortrait
                  key={`${persona.id}:${index}`}
                  persona={persona}
                  mood={stageMood(persona)}
                  speaking={voiceState?.personaId === persona.id && voiceState.speaking}
                  language={language}
                  t={t}
                  onSpriteError={onSpriteError}
                />
              ))}
            </div>
            {mode === 'dual'
              ? (
                <div className={css.dualMeta}>
                  {stagePersonas.map((persona, index) => (
                    <PersonaMeta key={`${persona.id}:${index}`} persona={persona} language={language} />
                  ))}
                </div>
              )
              : singlePersona !== undefined
                ? <PersonaMeta persona={singlePersona} language={language} />
                : <p className={css.replyText}>{t('character.none')}</p>}
            <div className={css.divider} />
            <div className={css.noteSection}>
              <span className={css.sectionLabel}>{t('reply.latest')}</span>
              <p className={css.replyText}>{latestReply?.text ?? t('reply.empty')}</p>
            </div>
            <div className={css.focusBlock}>
              <label className={css.sectionLabel} htmlFor="study-focus-question">{t('notes.label')}</label>
              <div className={css.inputRow}>
                <input
                  id="study-focus-question"
                  type="text"
                  className={css.input}
                  value={focus}
                  onChange={event => setFocus(event.currentTarget.value)}
                  onKeyDown={onFocusKeyDown}
                  placeholder={t('notes.placeholder')}
                />
                <button type="button" className={css.actionButton} onClick={applyFocus}>{t('notes.apply')}</button>
              </div>
            </div>
          </section>
          <StudyTools t={t} inputActions={inputActions} events={replies} sessionId={sessionId} workspaceFiles={workspaceFiles} />
        </div>
        <details className={css.details}>
          <summary>{t('details.title')}</summary>
          <p>{t('details.body')}</p>
        </details>
      </div>
      <CharacterStudio open={studioOpen} onClose={() => setStudioOpen(false)} library={library} t={t} />
    </section>
  )
}
