import { afterEach, describe, expect, it, vi } from 'vitest'
import { synthesizeRemote, transcribeWhisper } from '../src/client/adapters.ts'

afterEach(() => { vi.unstubAllGlobals() })

describe('voice tutor provider adapters', () => {
  it('uploads a Whisper-compatible transcription request with the selected model and BYOK key', async () => {
    const calls: Array<[unknown, RequestInit | undefined]> = []
    const request = vi.fn(async (input: unknown, init?: RequestInit) => {
      calls.push([input, init])
      return new Response(JSON.stringify({ text: '  hello tutor  ' }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', request)

    const text = await transcribeWhisper(new Blob(['audio']), {
      endpoint: 'https://speech.example/v1/audio/transcriptions/', apiKey: 'secret', model: 'whisper-1',
    }, new AbortController().signal)

    expect(text).toBe('hello tutor')
    expect(request).toHaveBeenCalledOnce()
    const [url, init] = calls[0]!
    expect(url).toBe('https://speech.example/v1/audio/transcriptions')
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer secret')
    expect(init?.body).toBeInstanceOf(FormData)
    expect((init?.body as FormData).get('model')).toBe('whisper-1')
  })

  it('synthesizes Fish Audio using the active persona voice id', async () => {
    const calls: Array<[unknown, RequestInit | undefined]> = []
    const request = vi.fn(async (input: unknown, init?: RequestInit) => {
      calls.push([input, init])
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
    })
    vi.stubGlobal('fetch', request)

    const audio = await synthesizeRemote('Welcome back.', {
      provider: 'fish', endpoint: 'https://api.fish.audio/v1/tts', apiKey: 'fish-key', model: '', voiceId: 'persona-lina',
    }, new AbortController().signal)

    expect(audio.size).toBe(3)
    const [, init] = calls[0]!
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'Welcome back.', reference_id: 'persona-lina', format: 'mp3' })
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fish-key')
  })

  it('uses OpenAI-compatible speech fields and refuses missing credentials before fetch', async () => {
    const calls: Array<[unknown, RequestInit | undefined]> = []
    const request = vi.fn(async (input: unknown, init?: RequestInit) => {
      calls.push([input, init])
      return new Response(new Uint8Array([7]), { status: 200 })
    })
    vi.stubGlobal('fetch', request)

    await expect(synthesizeRemote('Hello.', {
      provider: 'openai', endpoint: 'https://tts.example/v1/audio/speech', apiKey: 'openai-key', model: 'tts-1', voiceId: 'nova',
    }, new AbortController().signal)).resolves.toBeInstanceOf(Blob)
    const [, init] = calls[0]!
    expect(JSON.parse(String(init?.body))).toEqual({ model: 'tts-1', input: 'Hello.', voice: 'nova', response_format: 'mp3' })

    calls.length = 0
    await expect(transcribeWhisper(new Blob(['audio']), {
      endpoint: 'https://speech.example/v1/audio/transcriptions', apiKey: ' ', model: 'whisper-1',
    }, new AbortController().signal)).rejects.toThrow('missing-api-key')
    expect(calls).toHaveLength(0)
  })
})
