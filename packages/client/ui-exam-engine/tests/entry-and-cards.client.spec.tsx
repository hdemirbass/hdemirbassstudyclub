// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply as clientApply, inject as clientInject } from '../src/client/index.ts'
import { FlashcardActionBody } from '../src/client/FlashcardActionBody.tsx'
import { PracticePanelIcon, PracticeShortcut } from '../src/client/PracticeShortcut.tsx'
import { ExamPracticeView } from '../src/client/PracticeView.tsx'
import { en, NS, tr, zh, type ExamEngineKey } from '../src/client/locales.ts'

vi.mock('../src/client/PracticeView.tsx', () => ({
  ExamPracticeView: vi.fn(() => null),
}))

vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', () => ({
  Button: ({ children, onClick, disabled }: { children?: ReactNode; onClick?: () => void; disabled?: boolean }) => (
    <button type="button" onClick={onClick} disabled={disabled}>{children}</button>
  ),
  Pill: ({ children, active }: { children?: ReactNode; active?: boolean }) => (
    <span data-active={active ? 'true' : 'false'}>{children}</span>
  ),
  IconDeliverDocRegular: ({ size }: { size?: number }) => (
    <svg data-testid="icon-deliver-doc" width={size} height={size} />
  ),
}))

type BodyProps = Parameters<typeof FlashcardActionBody>[0]
type ShortcutProps = Parameters<typeof PracticeShortcut>[0]

const tExam = (key: ExamEngineKey): string => en[key]

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('plugin entries', () => {
  it('exports the expected client inject array and locale labels', () => {
    expect(clientInject).toEqual(['actionCards', 'slots', 'locale', 'remote', 'remote.examEngine', 'layout'])
    expect(NS).toBe('examEngine')
    expect(tr['view.label']).toBe('Pratik')
    expect(zh['view.label']).toBe('练习')
  })

  it('registers locale, action card, and the three layout slots with working label/inject callbacks', async () => {
    const effect = vi.fn((fn: () => unknown) => fn())
    const localeRegister = vi.fn(() => () => {})
    const localeBind = vi.fn(() => tExam)
    const actionCardRegister = vi.fn((..._args: unknown[]) => () => {})
    const layoutSelectPanel = vi.fn()
    const registeredSlots: { options: Record<string, unknown>; component: unknown }[] = []

    const remoteExamEngine = { get: vi.fn() }
    const ctx = {
      effect,
      locale: { register: localeRegister, bind: localeBind },
      actionCards: { register: actionCardRegister },
      remote: { examEngine: remoteExamEngine },
      layout: { selectPanel: layoutSelectPanel },
      slots: {
        inject: vi.fn((_slotName: string, factory: () => unknown) => factory()),
        register: vi.fn((options: Record<string, unknown>, component: unknown) => {
          const entry = { options, component }
          registeredSlots.push(entry)
          return entry
        }),
      },
    }

    clientApply(ctx as never)

    expect(effect).toHaveBeenCalledTimes(2)
    expect(localeRegister).toHaveBeenCalledWith(NS, { en, tr, zh })
    expect(actionCardRegister).toHaveBeenCalledTimes(1)
    const cardOpts = actionCardRegister.mock.calls[0]?.[0] as Record<string, unknown> | undefined
    expect(cardOpts?.['action']).toBe('study_flashcard_save')
    expect(cardOpts?.['locale']).toBe(NS)
    expect(cardOpts?.['Body']).toBe(FlashcardActionBody)

    expect(registeredSlots).toHaveLength(3)
    const [viewSlot, sideSlot, mainSlot] = registeredSlots as [
      typeof registeredSlots[number], typeof registeredSlots[number], typeof registeredSlots[number],
    ]
    expect(viewSlot.options['id']).toBe('study-practice')
    expect(viewSlot.options['order']).toBe(2)
    expect(viewSlot.component).toBe(ExamPracticeView)
    expect((viewSlot.options['label'] as () => string)()).toBe(en['view.label'])
    const viewInjected = (viewSlot.options['inject'] as (sid: SessionId) => { remote: unknown })('s1' as SessionId)
    expect(viewInjected.remote).toBe(remoteExamEngine)

    expect(sideSlot.options['id']).toBe('exam-practice-launcher')
    expect(sideSlot.options['order']).toBe(-1)
    expect(sideSlot.component).toBe(PracticePanelIcon)
    expect((sideSlot.options['label'] as () => string)()).toBe(en['sidebar.title'])

    expect(mainSlot.options['key']).toBe('exam-practice-launcher')
    expect(mainSlot.component).toBe(PracticeShortcut)
    const mainInjected = (mainSlot.options['inject'] as () => { onOpen: () => void })()

    const eventPromise = new Promise<CustomEvent<{ view: string }>>(resolve => {
      window.addEventListener('dsh:conversation-select-view', (ev) => {
        resolve(ev as CustomEvent<{ view: string }>)
      }, { once: true })
    })
    mainInjected.onOpen()
    expect(layoutSelectPanel).toHaveBeenCalledWith('conversation')
    const fired = await eventPromise
    expect(fired.detail).toEqual({ view: 'study-practice' })
  })
})

describe('FlashcardActionBody', () => {
  const makeProps = (overrides: Record<string, unknown> = {}): BodyProps => ({
    proposal: {
      cardId: 'card-1', turn: 1, action: 'study_flashcard_save', title: 'Card',
      brief: 'Save a card', details: { front: 'Bonjour', back: 'Merhaba' },
    },
    decision: undefined,
    sessionId: 'session-1' as SessionId,
    summary: <div>SUMMARY NODE</div>,
    fallback: <div>FALLBACK NODE</div>,
    Folded: () => <div />,
    act: vi.fn(async () => ({ status: 'settled', decision: { cardId: 'card-1', action: 'study_flashcard_save', phase: 'saved' } })),
    t: tExam,
    ...overrides,
  } as never as BodyProps)

  it('renders fallback when front or back is missing or not a string', () => {
    const { rerender } = render(<FlashcardActionBody {...makeProps({
      proposal: { cardId: 'c', turn: 1, action: 'a', title: 't', brief: 'b', details: {} },
    })} />)
    expect(screen.getByText('FALLBACK NODE')).toBeTruthy()
    expect(screen.queryByText('SUMMARY NODE')).toBeNull()

    rerender(<FlashcardActionBody {...makeProps({
      proposal: { cardId: 'c', turn: 1, action: 'a', title: 't', brief: 'b', details: { front: 'Only front' } },
    })} />)
    expect(screen.getByText('FALLBACK NODE')).toBeTruthy()

    rerender(<FlashcardActionBody {...makeProps({
      proposal: { cardId: 'c', turn: 1, action: 'a', title: 't', brief: 'b', details: { front: 123, back: 'ok' } },
    })} />)
    expect(screen.getByText('FALLBACK NODE')).toBeTruthy()

    rerender(<FlashcardActionBody {...makeProps({
      proposal: { cardId: 'c', turn: 1, action: 'a', title: 't', brief: 'b', details: { front: 'ok', back: 123 } },
    })} />)
    expect(screen.getByText('FALLBACK NODE')).toBeTruthy()
  })

  it('renders card preview, disables while pending, and saves without error on settled result', async () => {
    let release!: (value: { status: 'accepted' }) => void
    const pendingResult = new Promise<{ status: 'accepted' }>(resolve => { release = resolve })
    const actSpy = vi.fn(() => pendingResult)
    render(<FlashcardActionBody {...makeProps({
      decision: { cardId: 'c1', action: 'study_flashcard_save', phase: 'proposed' },
      act: actSpy,
    })} />)

    expect(screen.getByText('SUMMARY NODE')).toBeTruthy()
    expect(screen.getByText('Bonjour')).toBeTruthy()
    expect(screen.getByText('Merhaba')).toBeTruthy()
    expect(screen.getByText(en.front)).toBeTruthy()
    expect(screen.getByText(en.back)).toBeTruthy()

    const button = screen.getByRole('button') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(actSpy).toHaveBeenCalledWith('save')
    expect(screen.getByRole('button')).toHaveProperty('disabled', true)

    await act(async () => {
      release({ status: 'accepted' })
      await pendingResult
    })
    expect(screen.getByRole('button')).toHaveProperty('disabled', false)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows error alert for undefined, refused, unconfirmed results and thrown errors, then clears on retry', async () => {
    const actMock = vi.fn()
    render(<FlashcardActionBody {...makeProps({ act: actMock })} />)
    const click = async (): Promise<void> => {
      await act(async () => { fireEvent.click(screen.getByRole('button')) })
    }

    actMock.mockResolvedValueOnce(undefined)
    await click()
    expect(screen.getByRole('alert').textContent).toBe(en['tutor.card.saveError'])

    actMock.mockResolvedValueOnce({ status: 'refused', reason: 'nope' })
    await click()
    expect(screen.getByRole('alert')).toBeTruthy()

    actMock.mockResolvedValueOnce({ status: 'unconfirmed', reason: 'lost' })
    await click()
    expect(screen.getByRole('alert')).toBeTruthy()

    actMock.mockRejectedValueOnce(new Error('network down'))
    await click()
    expect(screen.getByRole('alert')).toBeTruthy()

    actMock.mockResolvedValueOnce({ status: 'accepted' })
    await click()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('renders saved status message instead of save button when decision phase is saved', () => {
    render(<FlashcardActionBody {...makeProps({
      decision: { cardId: 'c1', action: 'study_flashcard_save', phase: 'saved' },
    })} />)
    expect(screen.getByRole('status').textContent).toBe(en['tutor.card.saved'])
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('PracticeShortcut and PracticePanelIcon', () => {
  it('renders shortcut copy, calls onOpen on mount and button click', () => {
    const onOpen = vi.fn()
    render(<PracticeShortcut {...({ onOpen, t: tExam } as never as ShortcutProps)} />)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('region', { name: en['sidebar.title'] })).toBeTruthy()
    expect(screen.getByRole('heading', { name: en['sidebar.title'] })).toBeTruthy()
    expect(screen.getByText(en['sidebar.description'])).toBeTruthy()

    fireEvent.click(screen.getByRole('button'))
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('renders the deliver-doc icon with the requested size', () => {
    const icon = PracticePanelIcon({ size: 32, active: true } as never)
    const { container } = render(<>{icon}</>)
    const svg = container.querySelector('svg') as SVGElement | null
    expect(svg?.getAttribute('width')).toBe('32')
  })
})
