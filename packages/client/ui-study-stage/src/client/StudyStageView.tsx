/** Native split-screen character stage with Single and Dual-Tutor modes. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { Button, Input, Pill, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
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
import { avatarFor, readCharacterLibrary, subscribeCharacterLibrary, useCharacterImage } from './character-store.ts'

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

/** One persona card; its PNG slot falls back to the bundled SVG placeholder. */
function CharacterCard({ persona, mood, speaking, language, t, onSpriteError }: {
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
  const moodKey = `mood.${mood}` as StudyStageKey
  return (
    <section className={css.card} data-persona={persona.id} data-mood={mood} data-speaking={speaking}>
      <div className={css.body}>
        <img
          className={css.sprite}
          src={image ?? fallbackImage}
          alt={persona.name[language]}
          data-fallback={sprite.isFallback ? 'true' : 'false'}
          onError={event => { if (fallbackImage !== undefined) onSpriteError(event, fallbackImage) }}
        />
        <strong className={css.personaName}>{persona.name[language]}</strong>
        <p className={css.text}>{persona.description[language]}</p>
        <div className={css.badges}>
          <Pill active>{persona.role[language]}</Pill>
          <Pill>{t(moodKey)}</Pill>
          {sprite.isFallback && <Pill>{t('character.fallback')}</Pill>}
        </div>
      </div>
    </section>
  )
}

/** Render the study stage as one Conversation View tab. */
export function StudyStageView({ replies, locale, workspaceFiles, sessionId, inputActions, t }: ConvViewProps
  & InjectFace<StudyStageViewInjected>
  & PropsLocale<'studyStage'>): ReactNode {
  const [mode, setMode] = useState<StudyMode>('single')
  const [focus, setFocus] = useState('')
  const [studioOpen, setStudioOpen] = useState(false)
  const library = useSyncExternalStore(subscribeCharacterLibrary, readCharacterLibrary, readCharacterLibrary)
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
  const selectedCharacter = library.characters.find(character => character.id === library.selectedId) ?? library.characters[0]!
  const singlePersona = toPersona(selectedCharacter)
  const dualPersonas = library.dualIds.map(id => library.characters.find(character => character.id === id) ?? selectedCharacter).map(toPersona)
  const stagePersonas = mode === 'dual' ? dualPersonas : [singlePersona]
  const latestReply = parsedReplies.at(-1)
  const mood: TutorMood = latestReply?.mood ?? 'neutral'
  const stageMood = (persona: CharacterPersona, index: number): TutorMood => {
    if (voiceState?.personaId === persona.id) return voiceState.mood
    return mode === 'dual' && index === 1 ? 'thinking' : mood
  }

  const modeItems = useMemo<readonly [SegmentedTab<StudyMode>, ...SegmentedTab<StudyMode>[]]>(() => [
    { value: 'single', label: t('mode.single'), id: 'study-stage-single', panelId: 'study-stage-single-panel' },
    { value: 'dual', label: t('mode.dual'), id: 'study-stage-dual', panelId: 'study-stage-dual-panel' },
  ], [t])

  const onModeChange = useCallback((value: StudyMode): void => {
    setMode(value)
    const profiles = value === 'dual' ? library.dualIds.map(id => library.characters.find(character => character.id === id) ?? selectedCharacter) : [selectedCharacter]
    const guidance = profiles.map(character => `Tutor profile for ${character.name}: ${character.role}. ${character.personality}`.trim()).join('\n')
    inputActions.setDraft(`${t(value === 'dual' ? 'dual.prompt' : 'single.prompt')}\n${guidance}\nKeep the tutoring Socratic: give a concise hint or question before a complete solution.`)
  }, [inputActions, library, selectedCharacter, t])

  const onSpriteError = useCallback((event: SyntheticEvent<HTMLImageElement>, fallbackUrl: string): void => {
    const image = event.currentTarget
    if (image.dataset.fallback === 'true') return
    image.dataset.fallback = 'true'
    image.src = fallbackUrl
  }, [])

  const applyFocus = useCallback((): void => {
    const profiles = mode === 'dual' ? library.dualIds.map(id => library.characters.find(character => character.id === id) ?? selectedCharacter) : [selectedCharacter]
    const guidance = profiles.map(character => `Tutor profile for ${character.name}: ${character.role}. ${character.personality}`.trim()).join('\n')
    inputActions.setDraft(`${t(mode === 'dual' ? 'dual.prompt' : 'single.prompt')}\n${guidance}\n${focus}`.trim())
  }, [focus, inputActions, library, mode, selectedCharacter, t])

  return (
    <section className={css.root} aria-label={t('stage.title')}>
      <div className={css.column}>
        <header className={css.header}>
          <div>
            <strong className={css.title}>{t('stage.title')}</strong>
            <p className={css.text}>{t('stage.subtitle')}</p>
          </div>
          <div className={css.headerActions}>
            <Button size="sm" variant="outline" onClick={() => setStudioOpen(true)}>{t('character.manage')}</Button>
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
        <div className={css.spriteRow} id={mode === 'dual' ? 'study-stage-dual-panel' : 'study-stage-single-panel'}>
          {stagePersonas.map((persona, index) => (
            <CharacterCard
              key={persona.id}
              persona={persona}
              mood={stageMood(persona, index)}
              speaking={voiceState?.personaId === persona.id && voiceState.speaking}
              language={language}
              t={t}
              onSpriteError={onSpriteError}
            />
          ))}
        </div>
      </div>

      <aside className={css.column}>
        <StudyTools t={t} inputActions={inputActions} events={replies} sessionId={sessionId} workspaceFiles={workspaceFiles} />
        <section className={css.card}>
          <div className={css.body}>
            <strong className={css.title}>{t('notes.label')}</strong>
            <div className={css.inputRow}>
              <Input
                className={css.input ?? ''}
                value={focus}
                onChange={event => setFocus(event.currentTarget.value)}
                placeholder={t('notes.placeholder')}
                aria-label={t('notes.label')}
              />
              <Button variant="outline" size="sm" onClick={applyFocus}>{t('notes.apply')}</Button>
            </div>
            <p className={css.status}>{t('reply.latest')}</p>
            <p className={css.text}>{latestReply?.text ?? t('reply.empty')}</p>
          </div>
        </section>

        <details className={css.details}>
          <summary>{t('details.title')}</summary>
          <p>{t('details.body')}</p>
        </details>
      </aside>
      <CharacterStudio open={studioOpen} onClose={() => setStudioOpen(false)} library={library} t={t} />
    </section>
  )
}
