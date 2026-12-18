/** Session-bound voice-call drawer and native push-to-talk controls for Study Stage. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, Input, Modal, Pill, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ActionCardBodyProps } from '@deepseek-ai/dsh-client-ui-action-cards/client'
import { playAudioBlob, speakLocally, synthesizeRemote, transcribeWhisper } from './adapters.ts'
import { NS } from './locales.ts'
import { voiceCallStore, type VoiceReplySource } from './store.ts'
import css from './VoiceCall.module.css'

export interface VoiceCallTriggerInjected { readonly replies: VoiceReplySource }
type TriggerProps = PropsRuntime<'conversation.input.activity'> & PropsLocale<typeof NS> & InjectFace<VoiceCallTriggerInjected>
type OverlayProps = PropsRuntime<'shell.overlay'> & PropsLocale<typeof NS>
type PersonaId = string
type Mood = 'happy' | 'thinking' | 'explaining' | 'surprised'
type SttMode = 'whisper' | 'browser'
type TtsMode = 'fish' | 'openai' | 'browser'
type CallMode = 'hold' | 'toggle'
type VoiceKey = 'openai' | 'fish'
interface VoiceSettings {
  readonly sttMode: SttMode
  readonly ttsMode: TtsMode
  readonly sttEndpoint: string
  readonly sttModel: string
  readonly ttsEndpoint: string
  readonly ttsModel: string
  readonly personaId: PersonaId
  readonly voiceIds: Readonly<Record<string, Partial<Record<VoiceKey, string>>>>
  readonly callMode: CallMode
}
interface Capture { readonly recorder: MediaRecorder; readonly stream: MediaStream; readonly chunks: BlobPart[]; readonly insertion: TokenSpan }
interface RecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => RecognitionLike
interface LatestReply { readonly text: string; readonly mood: Mood }

interface VoiceCharacter { readonly id: string; readonly name: string; readonly avatar?: string; readonly moods?: Partial<Record<Mood, string>>; readonly voiceId?: string }
function charactersFromAppData(): readonly VoiceCharacter[] {
  try {
    const value = JSON.parse(localStorage.getItem('characters/library.v1') ?? 'null') as { characters?: VoiceCharacter[] } | null
    const characters = value?.characters?.filter(item => typeof item?.id === 'string' && typeof item.name === 'string') ?? []
    return characters.length ? characters : [{ id: 'study-guide', name: 'Study Guide' }]
  } catch { return [{ id: 'study-guide', name: 'Study Guide' }] }
}
function selectedCharacterIdFromAppData(): string {
  try {
    const value = JSON.parse(localStorage.getItem('characters/library.v1') ?? 'null') as { characters?: VoiceCharacter[]; selectedId?: string } | null
    return value?.characters?.some(character => character.id === value.selectedId) ? value.selectedId! : 'study-guide'
  } catch { return 'study-guide' }
}
const defaults: VoiceSettings = {
  sttMode: 'whisper', ttsMode: 'browser', sttEndpoint: 'https://api.openai.com/v1/audio/transcriptions', sttModel: 'whisper-1',
  ttsEndpoint: 'https://api.openai.com/v1/audio/speech', ttsModel: 'tts-1', personaId: selectedCharacterIdFromAppData(), callMode: 'hold',
  voiceIds: { 'study-guide': { openai: 'alloy', fish: '' } },
}
const settingsKey = 'dsh.voice-tutor.settings.v1'
const emptyEvents = { entries: [] as readonly unknown[] }

function loadSettings(): VoiceSettings {
  try {
    const value = JSON.parse(localStorage.getItem(settingsKey) ?? 'null') as Partial<VoiceSettings> | null
    if (!value) return defaults
    const available = charactersFromAppData()
    const personaId = available.some(character => character.id === value.personaId) ? value.personaId! : available.find(character => character.id === 'study-guide')?.id ?? available[0]?.id ?? defaults.personaId
    return {
      ...defaults, ...value, personaId,
      sttMode: value.sttMode === 'browser' ? 'browser' : 'whisper',
      ttsMode: value.ttsMode === 'fish' || value.ttsMode === 'openai' ? value.ttsMode : 'browser',
      callMode: value.callMode === 'toggle' ? 'toggle' : 'hold',
      voiceIds: { ...defaults.voiceIds, ...(value.voiceIds ?? {}) },
    }
  } catch { return defaults }
}
function latestReply(entries: readonly unknown[]): LatestReply | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as { event?: { type?: string; data?: { message?: { content?: unknown[] } } } } | undefined
    if (entry?.event?.type !== 'assistant/message') continue
    const text = entry.event.data?.message?.content?.flatMap(block => {
      if (typeof block !== 'object' || block === null) return []
      const item = block as { type?: unknown; text?: unknown }
      return item.type === 'text' && typeof item.text === 'string' ? [item.text] : []
    }).join('').trim() ?? ''
    if (!text) continue
    const moodMatch = /^\[mood:(happy|thinking|explaining|surprised)\]\s*/u.exec(text)
    return { text: moodMatch ? text.slice(moodMatch[0].length).trim() : text, mood: (moodMatch?.[1] as Mood | undefined) ?? 'happy' }
  }
  return undefined
}
function avatarUrl(id: PersonaId, mood: Mood): string {
  const character = charactersFromAppData().find(item => item.id === id)
  const portrait = character?.moods?.[mood] ?? character?.avatar
  if (portrait) return portrait
  const hue = [...id].reduce((total, character) => total + character.charCodeAt(0), 0) % 360
  const expression = mood === 'thinking' ? '…' : mood === 'surprised' ? '!' : mood === 'explaining' ? '↗' : '•'
  const label = character?.name ?? id
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><circle cx="120" cy="120" r="118" fill="hsl(${hue} 32% 48%)"/><circle cx="120" cy="89" r="46" fill="#f3d7c4"/><path d="M36 220c8-48 40-75 84-75s76 27 84 75" fill="#f4f2ed"/><text x="120" y="220" text-anchor="middle" font-family="sans-serif" font-size="23" fill="#fff">${label.slice(0, 14)} ${expression}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
function setCharacterSpeaking(id: string, mood: Mood, speaking: boolean): void {
  for (const card of document.querySelectorAll<HTMLElement>('[data-persona]')) {
    if (card.dataset.persona === id) { card.dataset.mood = mood; card.dataset.speaking = String(speaking) }
  }
  document.dispatchEvent(new CustomEvent('dsh-study-stage:voice-state', { detail: { personaId: id, mood, speaking } }))
}
function createRecognition(): RecognitionLike | undefined {
  const host = window as Window & { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  const Ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition
  return Ctor ? new Ctor() : undefined
}

/** Native composer activity button opens the root shell overlay for this Session. */
export function VoiceCallTrigger({ sessionId, inputActions, locked, onActiveChange, replies, t }: TriggerProps) {
  useEffect(() => {
    voiceCallStore.attach(sessionId, inputActions, replies)
    return () => { voiceCallStore.detach(sessionId); onActiveChange(false) }
  }, [inputActions, onActiveChange, replies, sessionId])
  return <Button size="sm" variant="outline" disabled={locked} aria-haspopup="dialog" onClick={() => voiceCallStore.open(sessionId)}>{t('open')}</Button>
}

/** Root-scoped drawer receives only session-owned Conversation actions and event snapshots. */
export function VoiceCallOverlay({ t }: OverlayProps) {
  const call = useSyncExternalStore(voiceCallStore.subscribe, voiceCallStore.getSnapshot)
  const [settings, setSettings] = useState<VoiceSettings>(loadSettings)
  useEffect(() => {
    const syncTutor = (): void => {
      const selectedId = selectedCharacterIdFromAppData()
      if (charactersFromAppData().some(character => character.id === selectedId)) setSettings(current => ({ ...current, personaId: selectedId }))
    }
    window.addEventListener('dsh-characters:changed', syncTutor)
    window.addEventListener('storage', syncTutor)
    return () => { window.removeEventListener('dsh-characters:changed', syncTutor); window.removeEventListener('storage', syncTutor) }
  }, [])
  const [sttKey, setSttKey] = useState('')
  const [ttsKey, setTtsKey] = useState('')
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState<'ready' | 'recording' | 'transcribing' | 'speaking'>('ready')
  const [muted, setMuted] = useState(false)
  const [saved, setSaved] = useState(false)
  const captureRef = useRef<Capture | undefined>(undefined)
  const recordingRequested = useRef(false)
  const discardRecognition = useRef(false)
  const recognitionRef = useRef<RecognitionLike | undefined>(undefined)
  const ttsAbort = useRef<AbortController | undefined>(undefined)
  const requestAbort = useRef<AbortController | undefined>(undefined)
  const subscribe = useCallback((listener: () => void) => call.replies?.subscribe(listener) ?? (() => {}), [call.replies])
  const getEvents = useCallback(() => call.replies?.getSnapshot() ?? emptyEvents, [call.replies])
  const events = useSyncExternalStore(subscribe, getEvents)
  const latest = useMemo(() => latestReply(events.entries), [events])
  const persona = settings.personaId
  const mood = latest?.mood ?? 'happy'
  const activeCharacter = charactersFromAppData().find(character => character.id === persona)
  const label = activeCharacter?.id === 'study-guide' && activeCharacter.name === 'Study Guide'
    ? t('personaDefault') : activeCharacter?.name ?? t('personaDefault')
  const useBrowserStt = settings.sttMode === 'browser' || sttKey.trim() === ''

  const sttTabs = useMemo<readonly [SegmentedTab<SttMode>, ...SegmentedTab<SttMode>[]]>(() => [
    { value: 'whisper', label: t('whisper'), id: 'voice-stt-whisper', panelId: 'voice-stt-fields' },
    { value: 'browser', label: t('browserSpeech'), id: 'voice-stt-browser', panelId: 'voice-stt-fields' },
  ], [t])
  const ttsTabs = useMemo<readonly [SegmentedTab<TtsMode>, ...SegmentedTab<TtsMode>[]]>(() => [
    { value: 'fish', label: t('fishAudio'), id: 'voice-tts-fish', panelId: 'voice-tts-fields' },
    { value: 'openai', label: t('openaiTts'), id: 'voice-tts-openai', panelId: 'voice-tts-fields' },
    { value: 'browser', label: t('browserTts'), id: 'voice-tts-browser', panelId: 'voice-tts-fields' },
  ], [t])
  const callTabs = useMemo<readonly [SegmentedTab<CallMode>, ...SegmentedTab<CallMode>[]]>(() => [
    { value: 'hold', label: t('holdToTalk'), id: 'voice-mode-hold', panelId: 'voice-call-controls' },
    { value: 'toggle', label: t('toggleToTalk'), id: 'voice-mode-toggle', panelId: 'voice-call-controls' },
  ], [t])

  const setErrorText = useCallback((text: string): void => { setError(text); setStatus('ready') }, [])
  const start = useCallback(async (): Promise<void> => {
    if (!call.open || !call.inputActions || muted || captureRef.current || recognitionRef.current
      || status === 'recording' || status === 'transcribing' || status === 'speaking') return
    recordingRequested.current = true
    discardRecognition.current = false
    setError(''); setInterim(''); setStatus('recording')
    const insertion = call.inputActions.captureInsertion()
    if (useBrowserStt) {
      const engine = createRecognition()
      if (!engine) { recordingRequested.current = false; setErrorText(t('speechUnavailable')); return }
      let final = ''
      engine.lang = navigator.language || 'en-US'; engine.interimResults = true; engine.continuous = true
      engine.onresult = event => {
        let completed = ''
        let partial = ''
        for (let i = 0; i < event.results.length; i++) {
          const row = event.results[i]
          if (!row) continue
          const text = row[0]?.transcript ?? ''
          if (row.isFinal) completed += `${text} `; else partial += text
        }
        final = completed
        setInterim(partial)
        if (final.trim()) setTranscript(final.trim())
      }
      engine.onerror = () => setErrorText(t('requestFailed'))
      engine.onend = () => {
        recognitionRef.current = undefined; recordingRequested.current = false; setStatus('ready')
        if (discardRecognition.current) { discardRecognition.current = false; return }
        const value = final.trim()
        if (value && !call.inputActions?.insertText(value, insertion)) setErrorText(t('requestFailed'))
        else if (!value) setErrorText(t('noTranscript'))
        else setTranscript(value)
      }
      recognitionRef.current = engine
      try { engine.start() } catch { recognitionRef.current = undefined; recordingRequested.current = false; setErrorText(t('speechUnavailable')) }
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      if (!call.open || muted || !recordingRequested.current) { stream.getTracks().forEach(track => track.stop()); setStatus('ready'); return }
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type))
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      const active: Capture = { recorder, stream, chunks: [], insertion }
      recorder.ondataavailable = event => { if (event.data.size) active.chunks.push(event.data) }
      recorder.onerror = () => { stream.getTracks().forEach(track => track.stop()); captureRef.current = undefined; setErrorText(t('requestFailed')) }
      captureRef.current = active; recorder.start(250)
    } catch { recordingRequested.current = false; setErrorText(t('micDenied')) }
  }, [call, muted, status, t, useBrowserStt, setErrorText])

  const stop = useCallback(async (): Promise<void> => {
    recordingRequested.current = false
    const recognition = recognitionRef.current
    if (recognition) { recognition.stop(); return }
    const capture = captureRef.current
    if (!capture || capture.recorder.state === 'inactive') return
    setStatus('transcribing')
    const active = capture
    const blob = await new Promise<Blob>(resolve => {
      active.recorder.onstop = () => resolve(new Blob(active.chunks, { type: active.recorder.mimeType || 'audio/webm' }))
      active.recorder.stop()
    })
    active.stream.getTracks().forEach(track => track.stop()); captureRef.current = undefined
    const controller = new AbortController(); requestAbort.current = controller
    try {
      const text = await transcribeWhisper(blob, { endpoint: settings.sttEndpoint, apiKey: sttKey, model: settings.sttModel }, controller.signal)
      if (controller.signal.aborted) return
      if (!text) { setErrorText(t('noTranscript')); return }
      setTranscript(text)
      if (!call.inputActions?.insertText(text, active.insertion)) setErrorText(t('requestFailed'))
      else setStatus('ready')
    } catch { if (!controller.signal.aborted) setErrorText(t('requestFailed')) }
    finally { if (requestAbort.current === controller) requestAbort.current = undefined }
  }, [call.inputActions, settings, sttKey, t, setErrorText])

  const speak = useCallback(async (text: string): Promise<void> => {
    if (!text.trim() || status === 'speaking') return
    ttsAbort.current?.abort()
    const controller = new AbortController(); ttsAbort.current = controller
    setError(''); setStatus('speaking'); setCharacterSpeaking(persona, mood, true)
    try {
      if (settings.ttsMode === 'browser' || !ttsKey.trim()) {
        await speakLocally(text, '', navigator.language || 'en-US', controller.signal)
      } else {
        const provider = settings.ttsMode as 'fish' | 'openai'
        const voiceId = (activeCharacter?.voiceId || settings.voiceIds[persona]?.[provider] || (provider === 'fish' ? '' : 'alloy'))
        if (provider === 'fish' && !voiceId.trim()) { setErrorText(t('voiceMissing')); return }
        const blob = await synthesizeRemote(text, { provider, endpoint: settings.ttsEndpoint, apiKey: ttsKey, model: settings.ttsModel, voiceId }, controller.signal)
        await playAudioBlob(blob, controller.signal)
      }
    } catch { if (!controller.signal.aborted) setErrorText(t('audioFailed')) }
    finally {
      if (ttsAbort.current === controller) ttsAbort.current = undefined
      setStatus('ready'); setCharacterSpeaking(persona, mood, false)
    }
  }, [activeCharacter?.voiceId, mood, persona, settings, status, t, ttsKey])

  const update = <K extends keyof VoiceSettings>(key: K, value: VoiceSettings[K]): void => {
    setSettings(current => ({ ...current, [key]: value })); setSaved(false)
  }
  const updateTtsProvider = (mode: TtsMode): void => {
    setSettings(current => ({ ...current, ttsMode: mode, ttsEndpoint: mode === 'fish'
      ? 'https://api.fish.audio/v1/tts' : 'https://api.openai.com/v1/audio/speech' }))
    setSaved(false)
  }
  const updateVoice = (value: string): void => {
    const provider: VoiceKey = settings.ttsMode === 'fish' ? 'fish' : 'openai'
    setSettings(current => ({ ...current, voiceIds: { ...current.voiceIds,
      [persona]: { ...current.voiceIds[persona], [provider]: value } } }))
    setSaved(false)
  }
  const save = (): void => {
    try {
      const { sttMode, ttsMode, sttEndpoint, sttModel, ttsEndpoint, ttsModel, personaId, voiceIds, callMode } = settings
      localStorage.setItem(settingsKey, JSON.stringify({ sttMode, ttsMode, sttEndpoint, sttModel, ttsEndpoint, ttsModel, personaId, voiceIds, callMode }))
      setSaved(true); setTimeout(() => setSaved(false), 1600)
    } catch { setErrorText(t('requestFailed')) }
  }
  const testVoice = (): void => { void speak(`${t('title')}. ${label}.`) }
  const close = useCallback((): void => {
    recordingRequested.current = false
    const capture = captureRef.current
    captureRef.current = undefined
    if (capture) { if (capture.recorder.state !== 'inactive') capture.recorder.stop(); capture.stream.getTracks().forEach(track => track.stop()) }
    discardRecognition.current = true
    recognitionRef.current?.abort(); recognitionRef.current = undefined; requestAbort.current?.abort(); ttsAbort.current?.abort(); setStatus('ready'); voiceCallStore.close()
  }, [])

  const pointerDown = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (settings.callMode !== 'hold') return
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); void start()
  }
  const pointerUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (settings.callMode !== 'hold') return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    void stop()
  }
  const clickPtt = (): void => {
    if (settings.callMode !== 'toggle') return
    if (status === 'recording') void stop(); else void start()
  }
  useEffect(() => {
    if (muted && status === 'recording') {
      recordingRequested.current = false
      const capture = captureRef.current
      captureRef.current = undefined
      if (capture) { if (capture.recorder.state !== 'inactive') capture.recorder.stop(); capture.stream.getTracks().forEach(track => track.stop()) }
      discardRecognition.current = true
      recognitionRef.current?.abort(); recognitionRef.current = undefined; setStatus('ready')
    }
  }, [muted, status])
  useEffect(() => {
    if (call.sessionId === undefined) return
    setTranscript(''); setInterim(''); setError('')
  }, [call.sessionId])
  useEffect(() => {
    if (call.open) return
    recordingRequested.current = false
    const capture = captureRef.current
    captureRef.current = undefined
    if (capture) {
      if (capture.recorder.state !== 'inactive') capture.recorder.stop()
      capture.stream.getTracks().forEach(track => track.stop())
    }
    discardRecognition.current = true
    recognitionRef.current?.abort(); recognitionRef.current = undefined
    requestAbort.current?.abort(); ttsAbort.current?.abort()
    setStatus('ready')
  }, [call.open])
  useEffect(() => () => {
    const capture = captureRef.current
    captureRef.current = undefined
    if (capture) { if (capture.recorder.state !== 'inactive') capture.recorder.stop(); capture.stream.getTracks().forEach(track => track.stop()) }
    discardRecognition.current = true
    recognitionRef.current?.abort(); recognitionRef.current = undefined; requestAbort.current?.abort(); ttsAbort.current?.abort()
  }, [])

  return <Modal open={call.open} onClose={close} title={t('title')} closeLabel={t('close')} className={css.dialog ?? ''} contentClassName={css.content ?? ''}>
    <div className={css.topbar}><div><strong>{t('subtitle')}</strong><p>{t('activeTutor')}: {label}</p></div><Pill active>{t(status === 'speaking' ? 'speaking' : 'idle')}</Pill></div>
    <div className={css.personaRow} aria-label={t('activeTutor')}>
      {charactersFromAppData().map(character => <Button key={character.id} size="sm" variant={persona === character.id ? 'primary' : 'outline'} className={css.personaButton}
        aria-pressed={persona === character.id} onClick={() => update('personaId', character.id)}>
        <img src={avatarUrl(character.id, mood)} alt="" />{character.id === 'study-guide' && character.name === 'Study Guide' ? t('personaDefault') : character.name}
      </Button>)}
    </div>
    <div className={css.character} data-persona={persona} data-mood={mood} data-speaking={status === 'speaking'}>
      <img className={css.avatar} src={avatarUrl(persona, mood)} alt={label} />
      <div className={css.status} data-speaking={status === 'speaking'}><span className={css.statusDot} aria-hidden="true" />
        <Pill>{t(`mood${mood[0]!.toUpperCase()}${mood.slice(1)}` as 'moodHappy' | 'moodThinking' | 'moodExplaining' | 'moodSurprised')}</Pill>
        <span>{t(status === 'speaking' ? 'speaking' : 'idle')}</span>
      </div>
    </div>
    <section aria-label={t('transcript')}><strong>{t('transcript')}</strong>
      <div className={css.transcript} role="log" aria-live="polite">
        {transcript && <p><strong>{t('you')}:</strong> {transcript}</p>}
        {interim && <p aria-label={t('recording')}>{interim}</p>}
        {latest?.text && <p><strong>{label}:</strong> {latest.text}</p>}
        {!transcript && !interim && !latest?.text && <p>{t('transcriptPlaceholder')}</p>}
      </div>
    </section>
    <div className={css.controls} id="voice-call-controls">
      <SegmentedTabs items={callTabs} value={settings.callMode} onChange={value => update('callMode', value)} label={t('pushToTalk')} size="sm" />
      <Button className={css.ptt} size="md" variant={status === 'recording' ? 'primary' : 'outline'} disabled={muted || status === 'transcribing' || status === 'speaking'}
        onPointerDown={pointerDown} onPointerUp={pointerUp} onPointerCancel={pointerUp} onClick={clickPtt}>
        {status === 'recording' ? t('recording') : t('pushToTalk')}
      </Button>
      <Button size="sm" variant={muted ? 'primary' : 'outline'} aria-pressed={muted} onClick={() => setMuted(value => !value)}>{t(muted ? 'unmute' : 'mute')}</Button>
      <Button size="sm" variant="outline" disabled={!latest?.text || status === 'speaking'} onClick={() => { if (latest) void speak(latest.text) }}>{t('listenReply')}</Button>
    </div>
    {error && <p className={css.error} role="alert">{error}</p>}
    <details className={css.settings}><summary>{t('settings')}</summary>
      <div className={css.settingsRow}><label>{t('sttProvider')}</label><SegmentedTabs items={sttTabs} value={settings.sttMode} onChange={value => update('sttMode', value)} label={t('sttProvider')} size="sm" /></div>
      {settings.sttMode === 'whisper' && <div className={css.settingsGrid} id="voice-stt-fields">
        <label className={css.settingsRow}>{t('endpoint')}<Input value={settings.sttEndpoint} onChange={event => update('sttEndpoint', event.currentTarget.value)} /></label>
        <label className={css.settingsRow}>{t('model')}<Input value={settings.sttModel} onChange={event => update('sttModel', event.currentTarget.value)} /></label>
        <label className={css.settingsRow}>{t('apiKey')}<Input type="password" autoComplete="off" value={sttKey} onChange={event => setSttKey(event.currentTarget.value)} /></label>
      </div>}
      <div className={css.settingsRow}><label>{t('ttsProvider')}</label><SegmentedTabs items={ttsTabs} value={settings.ttsMode} onChange={updateTtsProvider} label={t('ttsProvider')} size="sm" /></div>
      {settings.ttsMode !== 'browser' && <div className={css.settingsGrid} id="voice-tts-fields">
        <label className={css.settingsRow}>{t('endpoint')}<Input value={settings.ttsEndpoint} onChange={event => update('ttsEndpoint', event.currentTarget.value)} /></label>
        <label className={css.settingsRow}>{t('model')}<Input value={settings.ttsModel} onChange={event => update('ttsModel', event.currentTarget.value)} /></label>
        <label className={css.settingsRow}>{t('apiKey')}<Input type="password" autoComplete="off" value={ttsKey} onChange={event => setTtsKey(event.currentTarget.value)} /></label>
        <label className={css.settingsRow}>{t('voice')}<Input value={settings.voiceIds[persona]?.[settings.ttsMode === 'fish' ? 'fish' : 'openai'] ?? ''} onChange={event => updateVoice(event.currentTarget.value)} /></label>
      </div>}
      <div className={css.settingsActions}><Button size="sm" variant="outline" onClick={testVoice}>{t('testVoice')}</Button>
        <Button size="sm" variant="primary" onClick={save}>{t('save')}</Button>{saved && <Pill active>{t('settingsSaved')}</Pill>}</div>
      <p className={css.note}>{t('keyPrivacy')}{useBrowserStt ? ` ${t('browserSpeech')}` : ''}</p>
    </details>
    {status === 'transcribing' && <p className={css.status} role="status">{t('transcribing')}</p>}
  </Modal>
}

/** Action-card body opens the same user-activated local call overlay. */
export function VoiceCallActionCard({ summary, sessionId, t }: ActionCardBodyProps<'voiceTutor'>) {
  return <div><div>{summary}</div><Button size="sm" variant="primary" onClick={() => voiceCallStore.open(sessionId)}>{t('open')}</Button></div>
}
