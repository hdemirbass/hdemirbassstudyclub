// @vitest-environment jsdom
import { act, createElement } from 'react'
import type { RefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { StudyTools } from '../src/client/StudyTools.tsx'
import type { StudyWorkspaceRemote } from '../src/client/StudyTools.tsx'
import { en, type StudyStageKey } from '../src/client/locales.ts'
import type { EventStore } from '../src/client/replies.ts'

vi.mock('../src/client/StudyPdfPreview.tsx', async () => {
  const React = await import('react')
  return {
    StudyPdfPreview: ({ canvasRef }: { readonly canvasRef: RefObject<HTMLCanvasElement | null> }): React.ReactNode =>
      React.createElement('canvas', { ref: canvasRef, 'data-pdf-preview': 'true' }),
  }
})

type Translate = Parameters<typeof StudyTools>[0]['t']
const t: Translate = ((key: StudyStageKey) => en[key] ?? key) as Translate

interface DrawOp {
  readonly op: string
  readonly text?: string
  readonly stroke?: string
  readonly fill?: string
  readonly alpha: number
  readonly composite: string
}

interface FakeContext {
  globalAlpha: number
  globalCompositeOperation: string
  strokeStyle: string
  fillStyle: string
  lineWidth: number
  lineCap: string
  lineJoin: string
  font: string
  textAlign: string
  textBaseline: string
  ops: DrawOp[]
  log(op: string, extra?: Partial<DrawOp>): void
  [method: string]: unknown
}

function makeFakeContext(): FakeContext {
  const ctx: Record<string, unknown> = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    ops: [] as DrawOp[],
  }
  const record = (op: string): ((...args: unknown[]) => void) => (...args: unknown[]) => {
    (ctx.ops as DrawOp[]).push({
      op,
      alpha: ctx['globalAlpha'] as number,
      composite: ctx['globalCompositeOperation'] as string,
      stroke: typeof args[0] === 'string' ? undefined : String(ctx['strokeStyle']),
      fill: String(ctx['fillStyle']),
      ...(op === 'fillText' ? { text: String(args[0]) } : {}),
    })
  }
  for (const method of ['clearRect', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'arc', 'stroke', 'fill', 'setLineDash', 'setTransform', 'drawImage', 'fillText', 'save', 'restore']) {
    ctx[method] = record(method)
  }
  return ctx as unknown as FakeContext
}

function lastFrameOps(ctx: FakeContext): DrawOp[] {
  let index = -1
  ctx.ops.forEach((entry, i) => { if (entry.op === 'clearRect') index = i })
  return ctx.ops.slice(index + 1)
}

let host: HTMLDivElement
let root: Root
let contexts: Map<HTMLCanvasElement, FakeContext>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  contexts = new Map()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    let ctx = contexts.get(this)
    if (ctx === undefined) { ctx = makeFakeContext(); contexts.set(this, ctx) }
    return ctx
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback) {
    cb(new Blob(['image'], { type: 'image/png' }))
  })
  Object.defineProperty(HTMLCanvasElement.prototype, 'setPointerCapture', { configurable: true, writable: true, value: () => {} })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:study-file'), revokeObjectURL: vi.fn() }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  if (root !== undefined) await act(async () => { root.unmount() })
  root = undefined as unknown as Root
  host?.remove()
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'setPointerCapture')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function makeFixture(options?: { list?: StudyWorkspaceRemote['list']; readBytes?: StudyWorkspaceRemote['readBytes'] }) {
  let entries: readonly unknown[] = []
  const listeners = new Set<() => void>()
  let snapshot = { entries, revision: 0 }
  const events: EventStore = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  const workspaceFiles: StudyWorkspaceRemote = {
    list: options?.list ?? (vi.fn(async () => ({ ok: true, value: { entries: [] } })) as never),
    readBytes: options?.readBytes ?? (vi.fn(async () => ({ ok: true, value: { data: new Uint8Array([137, 80, 78, 71]) } })) as never),
  }
  const inputActions = {
    setDraft: vi.fn(),
    insertText: vi.fn(),
    addFiles: vi.fn(),
    captureInsertion: vi.fn(() => 'selection-1'),
  }
  return {
    props: {
      t,
      inputActions: inputActions as never,
      events,
      sessionId: 'session-tools-test' as SessionId,
      workspaceFiles,
    },
    inputActions,
    workspaceFiles,
    async pushToolCommand(command: Record<string, unknown>): Promise<void> {
      const next = [...entries, {
        type: 'event',
        event: {
          type: 'tool/result',
          seq: snapshot.revision + 10,
          data: { message: { content: [{ type: 'text', text: `dsh-study-tool:v1:${JSON.stringify({ sessionId: 'session-tools-test', ...command })}` }] } },
        },
      }]
      entries = next
      snapshot = { entries: next, revision: snapshot.revision + 1 }
      await act(async () => { for (const listener of listeners) listener() })
    },
  }
}

function button(scope: ParentNode, label: string): HTMLButtonElement {
  const byLabel = scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  if (byLabel !== null) return byLabel
  const found = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim() === label)
  if (found === undefined) throw new Error(`Button not found: ${label}`)
  return found
}

function pointer(canvas: HTMLCanvasElement, type: string, clientX: number, clientY: number): void {
  canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY }))
}

describe('StudyTools whiteboard and companion tabs', () => {
  it('renders the default y = x² sketch, toolbar controls, swatches, and unclipped KaTeX preview with Explain formula', async () => {
    const fixture = makeFixture()
    await act(async () => { root.render(createElement(StudyTools, fixture.props)) })

    expect(host.textContent).toContain('Study tools')
    for (const name of ['Whiteboard', 'Graphing', 'Reading Desk']) expect(button(host, name)).toBeTruthy()

    const canvas = host.querySelector<HTMLCanvasElement>('canvas[aria-label="Interactive whiteboard"]')
    if (canvas === null) throw new Error('Whiteboard canvas not found')
    const ctx = contexts.get(canvas)!
    const starter = lastFrameOps(ctx)
    const drawnLabels = starter.filter(op => op.op === 'fillText').map(op => op.text)
    expect(drawnLabels).toEqual(expect.arrayContaining(['y', '0', 'x', 'y = x²']))
    expect(starter.some(op => op.op === 'fill')).toBe(true)
    expect(starter.some(op => op.op === 'stroke' && op.stroke === '#BDD5EC')).toBe(true)

    for (const label of ['Pen', 'Highlighter', 'Eraser', 'White', 'Blue', 'Yellow', 'Coral', 'Undo', 'Redo']) {
      expect(button(host, label)).toBeTruthy()
    }
    expect(button(host, 'Pen').getAttribute('aria-pressed')).toBe('true')
    expect(button(host, 'Undo').disabled).toBe(true)
    expect(button(host, 'Redo').disabled).toBe(true)

    // Clear board removes the sketch and enables Undo; Undo restores the sketch; Redo clears it again.
    await act(async () => { button(host, 'Clear board').click() })
    expect(lastFrameOps(ctx).some(op => op.op === 'stroke')).toBe(false)
    expect(button(host, 'Undo').disabled).toBe(false)
    await act(async () => { button(host, 'Undo').click() })
    expect(lastFrameOps(ctx).filter(op => op.op === 'fillText').map(op => op.text)).toContain('y = x²')
    await act(async () => { button(host, 'Redo').click() })
    expect(lastFrameOps(ctx).some(op => op.op === 'stroke')).toBe(false)

    const latexInput = host.querySelector<HTMLInputElement>('input[aria-label="LaTeX formula"]')!
    expect(latexInput.value).toBe('\\int_0^1 x^2\\,dx = \\frac{1}{3}')
    expect(host.querySelector('.katex')).not.toBeNull()
    expect(host.querySelector('[role="alert"]')).toBeNull()

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(latexInput, '\\frac{1}{')
      latexInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Check the LaTeX expression.')

    await act(async () => {
      setter.call(latexInput, 'x^2')
      latexInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelector('[role="alert"]')).toBeNull()

    await act(async () => { button(host, 'Explain formula').click() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(fixture.inputActions.insertText).toHaveBeenCalledTimes(1)
    expect(String(fixture.inputActions.insertText.mock.calls[0]?.[0])).toContain('Explain this formula: x^2')
  })

  it('supports pen, highlighter, and eraser strokes with color swatches plus undo/redo history', async () => {
    const fixture = makeFixture()
    await act(async () => { root.render(createElement(StudyTools, fixture.props)) })
    const canvas = host.querySelector<HTMLCanvasElement>('canvas[aria-label="Interactive whiteboard"]')!
    const ctx = contexts.get(canvas)!
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect

    // Draw a pen stroke with Coral swatch.
    await act(async () => { button(host, 'Coral').click() })
    expect(button(host, 'Coral').getAttribute('aria-pressed')).toBe('true')
    await act(async () => { pointer(canvas, 'pointerdown', 60, 30); pointer(canvas, 'pointermove', 120, 60); pointer(canvas, 'pointerup', 120, 60) })
    expect(lastFrameOps(ctx).some(op => op.op === 'stroke' && op.stroke === '#F78877')).toBe(true)
    expect(button(host, 'Undo').disabled).toBe(false)

    // Highlighter uses translucent alpha.
    await act(async () => { button(host, 'Highlighter').click() })
    expect(button(host, 'Highlighter').getAttribute('aria-pressed')).toBe('true')
    expect(canvas.getAttribute('data-tool')).toBe('highlighter')
    await act(async () => { pointer(canvas, 'pointerdown', 40, 40); pointer(canvas, 'pointermove', 80, 80); pointer(canvas, 'pointerup', 80, 80) })
    expect(lastFrameOps(ctx).some(op => op.op === 'stroke' && op.alpha < 0.5)).toBe(true)

    // Eraser draws in destination-out mode; selecting a swatch returns to pen tool.
    await act(async () => { button(host, 'Eraser').click() })
    expect(canvas.getAttribute('data-tool')).toBe('eraser')
    await act(async () => { pointer(canvas, 'pointerdown', 50, 50); pointer(canvas, 'pointermove', 90, 90); pointer(canvas, 'pointerup', 90, 90) })
    expect(lastFrameOps(ctx).some(op => op.op === 'stroke' && op.composite === 'destination-out')).toBe(true)
    expect(lastFrameOps(ctx).every(op => op.composite !== 'destination-out' || op.op !== 'fillRect')).toBe(true)

    await act(async () => { button(host, 'Blue').click() })
    expect(button(host, 'Pen').getAttribute('aria-pressed')).toBe('true')
    expect(button(host, 'Blue').getAttribute('aria-pressed')).toBe('true')
  })

  it('replays session-scoped tutor tool commands (latex, draw, graph) and preserves Graphing and Reading Desk functionality', async () => {
    const list = vi.fn(async () => ({
      ok: true,
      value: {
        entries: [
          { name: 'unit-3', path: 'unit-3', type: 'directory', size: 0 },
          { name: 'diagram.png', path: 'diagram.png', type: 'file', size: 128 },
          { name: 'notes.txt', path: 'notes.txt', type: 'file', size: 24 },
        ],
      },
    })) as unknown as StudyWorkspaceRemote['list']
    const readBytes = vi.fn(async () => ({ ok: true, value: { data: new Uint8Array([137, 80, 78, 71]), size: 4 } })) as unknown as StudyWorkspaceRemote['readBytes']
    const fixture = makeFixture({ list, readBytes })
    await act(async () => { root.render(createElement(StudyTools, fixture.props)) })

    await fixture.pushToolCommand({ kind: 'latex', value: '\\sum_{k=1}^n k = \\frac{n(n+1)}{2}' })
    expect(host.querySelector<HTMLInputElement>('input[aria-label="LaTeX formula"]')?.value).toBe('\\sum_{k=1}^n k = \\frac{n(n+1)}{2}')

    await fixture.pushToolCommand({ kind: 'graph', expression: 'square', range: 8 })
    const graphPanel = host.querySelector('#study-tools-graph-panel')!
    expect(graphPanel.hasAttribute('hidden')).toBe(false)
    expect(host.querySelector('#study-tools-whiteboard-panel')!.hasAttribute('hidden')).toBe(true)
    expect((graphPanel.querySelector('select') as HTMLSelectElement).value).toBe('square')
    expect((graphPanel.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('8')

    await fixture.pushToolCommand({ kind: 'draw', points: [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.6 }] })
    expect(host.querySelector('#study-tools-whiteboard-panel')!.hasAttribute('hidden')).toBe(false)

    await act(async () => { button(host, 'Reading Desk').click() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(host.querySelector('#study-tools-reading-panel')!.hasAttribute('hidden')).toBe(false)
    expect(list).toHaveBeenCalled()
    expect(host.textContent).toContain('diagram.png')
    expect(host.textContent).not.toContain('notes.txt')
    expect(button(host, 'unit-3/')).toBeTruthy()

    await act(async () => { button(host, 'diagram.png').click(); await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(readBytes).toHaveBeenCalledTimes(1)
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:study-file')
    expect(host.textContent).not.toContain('Standard mode')
  })
})
