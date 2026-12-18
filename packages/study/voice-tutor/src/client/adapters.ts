/** Browser-owned adapters for OpenAI-compatible Whisper/TTS, Fish Audio, and local speech synthesis. */
export interface WhisperOptions {
  readonly endpoint: string
  readonly apiKey: string
  readonly model: string
}
export interface TtsOptions {
  readonly provider: 'fish' | 'openai'
  readonly endpoint: string
  readonly apiKey: string
  readonly model: string
  readonly voiceId: string
}

/** Upload one complete MediaRecorder clip to an OpenAI-compatible transcription endpoint. */
export async function transcribeWhisper(audio: Blob, options: WhisperOptions, signal: AbortSignal): Promise<string> {
  if (!options.apiKey.trim()) throw new Error('missing-api-key')
  const endpoint = options.endpoint.trim().replace(/\/+$/u, '')
  if (!/^https?:\/\//iu.test(endpoint)) throw new Error('invalid-endpoint')
  const form = new FormData()
  const extension = audio.type.includes('mp4') ? 'm4a' : audio.type.includes('ogg') ? 'ogg' : 'webm'
  form.set('file', audio, `voice-call.${extension}`)
  form.set('model', options.model.trim() || 'whisper-1')
  form.set('response_format', 'json')
  const response = await fetch(endpoint, {
    method: 'POST', signal,
    headers: { authorization: `Bearer ${options.apiKey.trim()}` }, body: form,
  })
  if (!response.ok) throw new Error(`transcription-http-${response.status}`)
  const result: unknown = await response.json()
  if (typeof result !== 'object' || result === null || !('text' in result) || typeof result.text !== 'string') {
    throw new Error('invalid-transcription-response')
  }
  return result.text.trim()
}

/** Synthesize one response with Fish Audio or an OpenAI-compatible speech endpoint. */
export async function synthesizeRemote(text: string, options: TtsOptions, signal: AbortSignal): Promise<Blob> {
  if (!options.apiKey.trim()) throw new Error('missing-api-key')
  const endpoint = options.endpoint.trim().replace(/\/+$/u, '')
  if (!/^https?:\/\//iu.test(endpoint)) throw new Error('invalid-endpoint')
  const fish = options.provider === 'fish'
  const body = fish
    ? { text, reference_id: options.voiceId, format: 'mp3' }
    : { model: options.model.trim() || 'tts-1', input: text, voice: options.voiceId || 'alloy', response_format: 'mp3' }
  const response = await fetch(endpoint, {
    method: 'POST', signal,
    headers: { authorization: `Bearer ${options.apiKey.trim()}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`synthesis-http-${response.status}`)
  const audio = await response.blob()
  if (audio.size === 0 || audio.size > 32 * 1024 * 1024) throw new Error('invalid-synthesis-audio')
  return audio
}

/** Play a local or remote audio Blob and always release its temporary URL. */
export async function playAudioBlob(blob: Blob, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)
  const cleanup = (): void => { audio.pause(); audio.removeAttribute('src'); URL.revokeObjectURL(url) }
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = (): void => { cleanup(); reject(signal.reason ?? new DOMException('Playback cancelled', 'AbortError')) }
      signal.addEventListener('abort', abort, { once: true })
      audio.onended = () => { signal.removeEventListener('abort', abort); resolve() }
      audio.onerror = () => { signal.removeEventListener('abort', abort); reject(new Error('audio-playback-failed')) }
      void audio.play().catch(error => { signal.removeEventListener('abort', abort); reject(error) })
    })
  } finally {
    cleanup()
  }
}

/** Speak locally with the platform's installed voices; nothing is fetched or persisted. */
export function speakLocally(text: string, voiceName: string, lang: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') {
    return Promise.reject(new Error('local-speech-unavailable'))
  }
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = lang
    if (voiceName) utterance.voice = speechSynthesis.getVoices().find(voice => voice.name === voiceName) ?? null
    const abort = (): void => {
      speechSynthesis.cancel()
      reject(signal.reason ?? new DOMException('Speech cancelled', 'AbortError'))
    }
    signal.addEventListener('abort', abort, { once: true })
    utterance.onend = () => { signal.removeEventListener('abort', abort); resolve() }
    utterance.onerror = event => { signal.removeEventListener('abort', abort); reject(new Error(`local-speech-${event.error}`)) }
    speechSynthesis.speak(utterance)
  })
}
