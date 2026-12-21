/** Persistent whiteboard, graphing calculator, and local-file Reading Desk for Study Stage. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { DragEvent, PointerEvent, ReactNode } from 'react'
import katex from 'katex'
import { strFromU8, unzipSync } from 'fflate'
import 'katex/dist/katex.min.css'
import { SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { WorkspaceDirectoryEntry } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { StudyStageTranslate } from './StudyStageView.tsx'
import { StudyPdfPreview } from './StudyPdfPreview.tsx'
import { studyBoardCommands, type StudyGraphFunction } from './study-tool-events.ts'
import { consumeStudyToolTab, STUDY_TOOL_TAB_EVENT, type StudyToolTabId } from './tool-navigation.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EventStore } from './replies.ts'
import css from './StudyTools.module.css'

type ToolTab = StudyToolTabId
type GraphFunction = StudyGraphFunction
type PenTool = 'pen' | 'highlighter' | 'eraser'
type BoardItemKind = PenTool | 'area' | 'glyphs'
export type StudyWorkspaceRemote = Pick<ClientRemote['workspaceFiles'], 'list' | 'readBytes'>
interface StudyWorkspaceFile {
  readonly path: string
  readonly name: string
  readonly data: Uint8Array
  readonly mediaType: string
}
interface BoardPoint { readonly x: number; readonly y: number }
interface BoardItem {
  readonly kind: BoardItemKind
  readonly points: readonly BoardPoint[]
  readonly color: string
  readonly size: number
  readonly dash: readonly number[]
  readonly glyphs: string
  readonly italic: boolean
}

const BOARD_BG = '#1C1C1E'
const MAX_UNDO = 60
const MAX_BOARD_ITEMS = 900
const MAX_STROKE_POINTS = 1600
const INK_SWATCHES = [
  { value: '#F5F5F7', labelKey: 'tools.colorWhite' },
  { value: '#0A84FF', labelKey: 'tools.colorBlue' },
  { value: '#F7CF6D', labelKey: 'tools.colorYellow' },
  { value: '#F78877', labelKey: 'tools.colorCoral' },
] as const

function makeItem(kind: BoardItemKind, color: string, size: number, points: readonly BoardPoint[], dash: readonly number[] = []): BoardItem {
  return { kind, points, color, size, dash, glyphs: '', italic: false }
}

/** Reference frame of the starter parabola sketch mapped onto normalized board coordinates. */
function refPoint(x: number, y: number): BoardPoint {
  return { x: (x - 636.5) / 555, y: (y - 248.5) / 253 }
}

/** Curve traced from the reference frame, normalized on draw so strokes scale cleanly with the canvas. */
const STARTER_CURVE_PX: readonly (readonly [number, number])[] = [
  [846, 430], [851, 429.5], [856, 429], [862, 427.5], [866, 426.5], [870, 425.5], [874, 423.5], [878, 422],
  [882, 420], [886, 417], [890, 415], [894, 412], [898, 408], [902, 405], [906, 401], [910, 396.5],
  [914, 391.5], [918, 386.5], [922, 381], [926, 375], [930, 368], [934, 361], [938, 352.5], [943, 341.5],
  [946, 334], [950, 322.5], [954, 312],
]

/** Initial y = x² worked example drawn as real board items so Erase, Undo, and Clear operate on it. */
function starterBoardItems(): BoardItem[] {
  const underCurve = STARTER_CURVE_PX.filter(([x]) => x <= 943)
  const areaPoints = [...underCurve.map(([x, y]) => refPoint(x, y)), refPoint(943, 430.5)]
  const curvePoints = STARTER_CURVE_PX.map(([x, y]) => refPoint(x, y))
  const glyph = (value: string, x: number, y: number, size: number, italic: boolean): BoardItem => ({
    kind: 'glyphs', points: [refPoint(x, y)], color: '#F5F5F7', size, dash: [], glyphs: value, italic,
  })
  return [
    { kind: 'area', points: areaPoints, color: 'rgba(130, 195, 255, 0.17)', size: 0, dash: [], glyphs: '', italic: false },
    makeItem('pen', 'rgba(230, 235, 245, 0.34)', 1.2, [refPoint(846, 342), refPoint(943, 342)], [4, 4]),
    makeItem('pen', 'rgba(230, 235, 245, 0.22)', 1.1, [refPoint(943, 342), refPoint(943, 430.5)], [3, 4]),
    makeItem('pen', '#E6E6EB', 1.6, [refPoint(805, 430.5), refPoint(1008, 430.5)]),
    makeItem('pen', '#E6E6EB', 1.6, [refPoint(1000, 424.5), refPoint(1008, 430.5), refPoint(1000, 436.5)]),
    makeItem('pen', '#E6E6EB', 1.6, [refPoint(846, 462), refPoint(846, 297)]),
    makeItem('pen', '#E6E6EB', 1.6, [refPoint(840, 305), refPoint(846, 297), refPoint(852, 305)]),
    makeItem('pen', '#E6E6EB', 1.4, [refPoint(841, 342), refPoint(851, 342)]),
    makeItem('pen', '#BDD5EC', 2.8, curvePoints),
    glyph('y', 831, 300, 20, true),
    glyph('1', 830.5, 343, 17, false),
    glyph('0', 836, 443, 17, false),
    glyph('1', 943.5, 448, 17, false),
    glyph('x', 1019, 440, 20, true),
    glyph('y = x²', 989, 321, 20, true),
  ]
}

function drawBoardItem(context: CanvasRenderingContext2D, item: BoardItem, width: number, height: number): void {
  context.globalCompositeOperation = 'source-over'
  context.globalAlpha = 1
  context.setLineDash([])
  context.lineCap = 'round'
  context.lineJoin = 'round'

  if (item.kind === 'glyphs') {
    const anchor = item.points[0]
    if (anchor === undefined) return
    context.font = `${item.italic ? 'italic ' : ''}${item.size}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
    context.fillStyle = item.color
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(item.glyphs, anchor.x * width, anchor.y * height)
    return
  }

  if (item.kind === 'area') {
    const first = item.points[0]
    if (first === undefined || item.points.length < 3) return
    context.beginPath()
    item.points.forEach((point, index) => {
      if (index === 0) context.moveTo(point.x * width, point.y * height)
      else context.lineTo(point.x * width, point.y * height)
    })
    context.closePath()
    context.fillStyle = item.color
    context.fill()
    return
  }

  const first = item.points[0]
  if (first === undefined) return
  if (item.kind === 'eraser') {
    context.globalCompositeOperation = 'destination-out'
    context.strokeStyle = '#000000'
    context.fillStyle = '#000000'
  } else {
    context.strokeStyle = item.color
    context.fillStyle = item.color
    if (item.kind === 'highlighter') context.globalAlpha = 0.34
  }
  context.lineWidth = item.size
  context.setLineDash([...item.dash])

  if (item.points.length === 1) {
    context.beginPath()
    context.arc(first.x * width, first.y * height, item.size / 2, 0, Math.PI * 2)
    context.fill()
    context.setLineDash([])
    context.globalCompositeOperation = 'source-over'
    context.globalAlpha = 1
    return
  }

  context.beginPath()
  item.points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x * width, point.y * height)
    else context.lineTo(point.x * width, point.y * height)
  })
  context.stroke()
  context.setLineDash([])
  context.globalCompositeOperation = 'source-over'
  context.globalAlpha = 1
}

function canvasPoint(event: PointerEvent<HTMLCanvasElement>): BoardPoint | undefined {
  const rect = event.currentTarget.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return undefined
  return {
    x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  }
}

function mediaTypeFor(name: string): string {
  const suffix = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return ({ pdf: 'application/pdf', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v' } as Record<string, string>)[suffix] ?? 'application/octet-stream'
}

function isSupportedWorkspaceFile(name: string): boolean { return mediaTypeFor(name) !== 'application/octet-stream' }

/** Reject malformed or oversized slide XML before any ZIP entry is decompressed. */
function assertPptxBounds(data: Uint8Array): void {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const searchStart = Math.max(0, data.byteLength - 65_557)
  let end = -1
  for (let offset = data.byteLength - 22; offset >= searchStart; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) { end = offset; break }
  }
  if (end < 0) throw new Error('Invalid slide deck')
  const count = view.getUint16(end + 10, true)
  const directory = view.getUint32(end + 16, true)
  if (count === 0xffff || directory === 0xffffffff || count > 10_000) throw new Error('Unsupported slide deck')
  const decoder = new TextDecoder()
  let offset = directory
  let slides = 0
  let expandedBytes = 0
  for (let index = 0; index < count; index++) {
    if (offset + 46 > data.byteLength || view.getUint32(offset, true) !== 0x02014b50) throw new Error('Invalid slide deck directory')
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const size = view.getUint32(offset + 24, true)
    const nameStart = offset + 46
    if (nameStart + nameLength + extraLength + commentLength > data.byteLength) throw new Error('Invalid slide deck entry')
    const name = decoder.decode(data.subarray(nameStart, nameStart + nameLength))
    if (/^ppt\/slides\/slide\d+\.xml$/iu.test(name)) {
      if (size === 0xffffffff || size > 4 * 1024 * 1024 || ++slides > 200) throw new Error('Slide deck is too large')
      expandedBytes += size
      if (expandedBytes > 24 * 1024 * 1024) throw new Error('Slide deck is too large')
    }
    offset = nameStart + nameLength + extraLength + commentLength
  }
  if (slides === 0) throw new Error('No slides found')
}

function PenIcon(): ReactNode {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 11.9 10.9 4c0.6-0.6 1.5-0.6 2.1 0 0.6 0.6 0.6 1.5 0 2.1L5.1 14l-3.1 0.7z" />
      <path d="M8.9 4.2 12 7.3" />
    </svg>
  )
}

function HighlighterIcon(): ReactNode {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.1 11.9l7.6-7.6 2 2-7.6 7.6z" />
      <path d="M4.1 11.9 3 14.4l2.5-1.1M11.7 4.3l1.3-1.3 1.4 1.4-1.3 1.3" />
    </svg>
  )
}

function EraserIcon(): ReactNode {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.65 7.31 10.11 2.26 12.95 5.89 6.49 10.94Z" />
      <path d="M6.41 5.16 9.24 8.78M3.8 13.5H12.8" />
    </svg>
  )
}

function UndoIcon(): ReactNode {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.1 3.4 3.3 6.2l2.8 2.8" />
      <path d="M3.3 6.2h5.9c2.3 0 3.7 1.3 3.7 3.2c0 1.9-1.4 3.2-3.7 3.2H6.6" />
    </svg>
  )
}

function RedoIcon(): ReactNode {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.9 3.4l2.8 2.8-2.8 2.8" />
      <path d="M12.7 6.2H6.8C4.5 6.2 3.1 7.5 3.1 9.4c0 1.9 1.4 3.2 3.7 3.2h2.6" />
    </svg>
  )
}

function TrashIcon(): ReactNode {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.6 4h10.8M6 4V2.4h4V4M4.2 4l.6 9.6h6.4l.6-9.6M6.8 6.8v4.2M9.2 6.8v4.2" />
    </svg>
  )
}

/** Interactive native tools live in the Stage view and retain mounted state while switching tabs. */
export function StudyTools({ t, inputActions, events, sessionId, workspaceFiles }: { readonly t: StudyStageTranslate; readonly inputActions: InputActions; readonly events: EventStore; readonly sessionId: SessionId; readonly workspaceFiles: StudyWorkspaceRemote }): ReactNode {
  const [tab, setTab] = useState<ToolTab>(() => consumeStudyToolTab() ?? 'whiteboard')
  useEffect(() => {
    const onSelectTool = (event: Event): void => {
      const next = (event as CustomEvent<{ tab?: unknown }>).detail?.tab
      if (next === 'whiteboard' || next === 'graph' || next === 'reading') {
        consumeStudyToolTab()
        setTab(next)
      }
    }
    window.addEventListener(STUDY_TOOL_TAB_EVENT, onSelectTool)
    return () => { window.removeEventListener(STUDY_TOOL_TAB_EVENT, onSelectTool) }
  }, [])
  const [penTool, setPenTool] = useState<PenTool>('pen')
  const [inkColor, setInkColor] = useState<string>('#0A84FF')
  const [latex, setLatex] = useState('\\int_0^1 x^2\\,dx = \\frac{1}{3}')
  const [graph, setGraph] = useState<GraphFunction>('sin')
  const [range, setRange] = useState(10)
  const [file, setFile] = useState<StudyWorkspaceFile>()
  const [page, setPage] = useState(1)
  const [pageCount, setPageCount] = useState(1)
  const [slides, setSlides] = useState<readonly string[]>([])
  const [directoryPath, setDirectoryPath] = useState('')
  const [directoryEntries, setDirectoryEntries] = useState<readonly WorkspaceDirectoryEntry[]>([])
  const [directoryLoading, setDirectoryLoading] = useState(false)
  const [directoryError, setDirectoryError] = useState('')
  const [selection, setSelection] = useState<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }>()
  const [items, setItems] = useState<readonly BoardItem[]>(() => starterBoardItems())
  const itemsRef = useRef<readonly BoardItem[]>(items)
  const undoRef = useRef<readonly (readonly BoardItem[])[]>([])
  const redoRef = useRef<readonly (readonly BoardItem[])[]>([])
  const [, setHistoryTick] = useState(0)
  const [draftStroke, setDraftStroke] = useState<BoardItem | null>(null)
  const draftRef = useRef<BoardItem | null>(null)
  const boardCanvasRef = useRef<HTMLCanvasElement>(null)
  const boardFrameRef = useRef<HTMLDivElement>(null)
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const selectionStart = useRef<{ x: number; y: number } | undefined>(undefined)
  const lastToolSeq = useRef(-1)
  const subscribeEvents = useCallback((listener: () => void) => events.subscribe(listener), [events])
  const getEvents = useCallback(() => events.getSnapshot(), [events])
  const eventWindow = useSyncExternalStore(subscribeEvents, getEvents)
  const commands = useMemo(() => studyBoardCommands(eventWindow.entries, sessionId), [eventWindow, sessionId])
  const tabs = useMemo<readonly [SegmentedTab<ToolTab>, ...SegmentedTab<ToolTab>[]]>(() => [
    { value: 'whiteboard', label: t('tools.whiteboard'), id: 'study-tools-whiteboard', panelId: 'study-tools-whiteboard-panel' },
    { value: 'graph', label: t('tools.graph'), id: 'study-tools-graph', panelId: 'study-tools-graph-panel' },
    { value: 'reading', label: t('tools.reading'), id: 'study-tools-reading', panelId: 'study-tools-reading-panel' },
  ], [t])

  const commitItems = useCallback((next: readonly BoardItem[] | ((previous: readonly BoardItem[]) => readonly BoardItem[])): void => {
    const previous = itemsRef.current
    const value = typeof next === 'function' ? next(previous) : next
    undoRef.current = [...undoRef.current.slice(-(MAX_UNDO - 1)), previous]
    redoRef.current = []
    itemsRef.current = value
    setItems(value)
    setHistoryTick(tick => tick + 1)
  }, [])

  const undo = useCallback((): void => {
    const stack = undoRef.current
    const previous = stack[stack.length - 1]
    if (previous === undefined) return
    undoRef.current = stack.slice(0, -1)
    redoRef.current = [...redoRef.current.slice(-(MAX_UNDO - 1)), itemsRef.current]
    itemsRef.current = previous
    setItems(previous)
    setHistoryTick(tick => tick + 1)
  }, [])

  const redo = useCallback((): void => {
    const stack = redoRef.current
    const next = stack[stack.length - 1]
    if (next === undefined) return
    redoRef.current = stack.slice(0, -1)
    undoRef.current = [...undoRef.current.slice(-(MAX_UNDO - 1)), itemsRef.current]
    itemsRef.current = next
    setItems(next)
    setHistoryTick(tick => tick + 1)
  }, [])

  const clearBoard = useCallback((): void => {
    if (itemsRef.current.length === 0) return
    commitItems([])
  }, [commitItems])

  const drawBoard = useCallback((): void => {
    const canvas = boardCanvasRef.current
    if (canvas === null) return
    const rect = canvas.getBoundingClientRect()
    const cssWidth = rect.width >= 1 ? rect.width : (canvas.width || 1200)
    const cssHeight = rect.height >= 1 ? rect.height : (canvas.height || 540)
    if (rect.width >= 1 && rect.height >= 1) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      const targetWidth = Math.max(1, Math.round(rect.width * ratio))
      const targetHeight = Math.max(1, Math.round(rect.height * ratio))
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth
        canvas.height = targetHeight
      }
    }
    const context = canvas.getContext('2d')
    if (context === null) return
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.setTransform(canvas.width / cssWidth, 0, 0, canvas.height / cssHeight, 0, 0)
    for (const item of itemsRef.current) drawBoardItem(context, item, cssWidth, cssHeight)
    if (draftRef.current !== null) drawBoardItem(context, draftRef.current, cssWidth, cssHeight)
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = BOARD_BG
    context.fillRect(0, 0, cssWidth, cssHeight)
    context.globalCompositeOperation = 'source-over'
  }, [])

  useEffect(() => { drawBoard() }, [items, draftStroke, tab, drawBoard])
  useEffect(() => {
    const frame = boardFrameRef.current
    if (frame === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => drawBoard())
    observer.observe(frame)
    return () => observer.disconnect()
  }, [drawBoard])

  const handleBoardPointerDown = useCallback((event: PointerEvent<HTMLCanvasElement>): void => {
    if (event.button !== 0) return
    const point = canvasPoint(event)
    if (point === undefined) return
    const kind: PenTool = penTool
    const size = kind === 'highlighter' ? 16 : kind === 'eraser' ? 22 : 2.8
    const draft = makeItem(kind, kind === 'eraser' ? '#000000' : inkColor, size, [point])
    draftRef.current = draft
    setDraftStroke(draft)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Synthetic events may not own an active pointer. */ }
  }, [inkColor, penTool])

  const handleBoardPointerMove = useCallback((event: PointerEvent<HTMLCanvasElement>): void => {
    const active = draftRef.current
    if (active === null || active.points.length >= MAX_STROKE_POINTS) return
    const point = canvasPoint(event)
    if (point === undefined) return
    const last = active.points[active.points.length - 1]
    if (last !== undefined && last.x === point.x && last.y === point.y) return
    const next: BoardItem = { ...active, points: [...active.points, point] }
    draftRef.current = next
    setDraftStroke(next)
  }, [])

  const handleBoardPointerEnd = useCallback((): void => {
    const active = draftRef.current
    if (active === null) return
    draftRef.current = null
    setDraftStroke(null)
    commitItems(previous => [...previous.slice(-(MAX_BOARD_ITEMS - 1)), active])
  }, [commitItems])

  const fileUrl = useMemo(() => file === undefined ? ''
    : URL.createObjectURL(new Blob([Uint8Array.from(file.data)], { type: file.mediaType })), [file])
  useEffect(() => () => { if (fileUrl !== '') URL.revokeObjectURL(fileUrl) }, [fileUrl])

  useEffect(() => {
    setSlides([])
    if (!file || !/\.pptx$/iu.test(file.name) || file.data.byteLength > 60 * 1024 * 1024) return
    let current = true
    void Promise.resolve().then(() => {
      assertPptxBounds(file.data)
      const archive = unzipSync(file.data, { filter: entry => /^ppt\/slides\/slide\d+\.xml$/iu.test(entry.name) })
      const entries = Object.entries(archive)
        .map(([name, bytes]) => ({ name, bytes, match: /^ppt\/slides\/slide(\d+)\.xml$/iu.exec(name) }))
        .filter((entry): entry is typeof entry & { match: RegExpExecArray } => entry.match !== null)
        .sort((left, right) => Number(left.match[1]) - Number(right.match[1]))
      const text = entries.slice(0, 200).map(entry => {
        const xml = new DOMParser().parseFromString(strFromU8(entry.bytes), 'application/xml')
        return [...xml.getElementsByTagName('a:t')].map(node => node.textContent ?? '').join(' ')
      })
      if (current) setSlides(text)
    }).catch(() => { if (current) setSlides([]) })
    return () => { current = false }
  }, [file])

  useEffect(() => {
    if (tab !== 'reading') return
    const controller = new AbortController()
    setDirectoryLoading(true)
    setDirectoryError('')
    void workspaceFiles.list(sessionId, directoryPath, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (!result.ok) { setDirectoryEntries([]); setDirectoryError(t('tools.workspaceError')); return }
      setDirectoryEntries(result.value.entries)
    }).catch(() => { if (!controller.signal.aborted) { setDirectoryEntries([]); setDirectoryError(t('tools.workspaceError')) } })
      .finally(() => { if (!controller.signal.aborted) setDirectoryLoading(false) })
    return () => controller.abort()
  }, [directoryPath, sessionId, tab, t, workspaceFiles])

  useEffect(() => {
    const drawn: BoardItem[] = []
    for (const { seq, command } of commands) {
      if (seq <= lastToolSeq.current) continue
      lastToolSeq.current = seq
      if (command.kind === 'latex') { setLatex(command.value); setTab('whiteboard') }
      else if (command.kind === 'graph') { setGraph(command.expression); setRange(command.range); setTab('graph') }
      else {
        drawn.push(makeItem('pen', '#F5F5F7', 3.2, command.points.map(point => ({ x: point.x, y: point.y }))))
        setTab('whiteboard')
      }
    }
    if (drawn.length > 0) commitItems(previous => [...previous.slice(-(MAX_BOARD_ITEMS - drawn.length)), ...drawn])
  }, [commands, commitItems])

  const visiblePaths = useMemo(() => new Set(directoryEntries.filter(entry => entry.type === 'file')
    .map(entry => directoryPath ? `${directoryPath}/${entry.name}` : entry.name)), [directoryEntries, directoryPath])
  const openWorkspaceFile = useCallback(async (path: string): Promise<void> => {
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (!isSupportedWorkspaceFile(name)) return
    const controller = new AbortController()
    setDirectoryError('')
    try {
      const result = await workspaceFiles.readBytes(sessionId, path, {}, controller.signal)
      if (!result.ok) { setDirectoryError(t('tools.workspaceError')); return }
      setFile({ path, name, data: result.value.data, mediaType: mediaTypeFor(name) })
      setPage(1)
      setSelection(undefined)
    } catch { setDirectoryError(t('tools.workspaceError')) }
  }, [sessionId, t, workspaceFiles])
  const chooseEntry = useCallback((entry: WorkspaceDirectoryEntry): void => {
    const path = directoryPath ? `${directoryPath}/${entry.name}` : entry.name
    if (entry.type === 'directory') setDirectoryPath(path)
    else if (entry.type === 'file') void openWorkspaceFile(path)
  }, [directoryPath, openWorkspaceFile])
  const handleWorkspaceDrop = useCallback((event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const path = event.dataTransfer.getData('application/x-dsh-study-workspace-path')
    if (path && visiblePaths.has(path)) void openWorkspaceFile(path)
  }, [openWorkspaceFile, visiblePaths])
  const selectionPoint = (event: PointerEvent<HTMLDivElement>): { x: number; y: number } => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) }
  }
  const startSelection = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const point = selectionPoint(event)
    selectionStart.current = point
    setSelection({ x: point.x, y: point.y, width: 0, height: 0 })
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const updateSelection = (event: PointerEvent<HTMLDivElement>): void => {
    const start = selectionStart.current
    if (!start) return
    const point = selectionPoint(event)
    setSelection({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y) })
  }
  const endSelection = (event: PointerEvent<HTMLDivElement>): void => {
    updateSelection(event)
    selectionStart.current = undefined
  }
  const captureCrop = useCallback(async (kind: 'page' | 'formula'): Promise<File | undefined> => {
    const source = kind === 'formula' ? boardCanvasRef.current : imageRef.current ?? pdfCanvasRef.current ?? videoRef.current
    if (!source) return undefined
    const sourceWidth = source instanceof HTMLImageElement ? source.naturalWidth
      : source instanceof HTMLVideoElement ? source.videoWidth : source.width
    const sourceHeight = source instanceof HTMLImageElement ? source.naturalHeight
      : source instanceof HTMLVideoElement ? source.videoHeight : source.height
    if (sourceWidth < 1 || sourceHeight < 1) return undefined
    const crop = kind === 'formula' ? undefined : selection
    const x = crop?.x ?? 0; const y = crop?.y ?? 0
    const width = crop?.width && crop.height ? crop.width : 1
    const height = crop?.width && crop.height ? crop.height : 1
    const output = document.createElement('canvas')
    output.width = Math.max(1, Math.min(4096, Math.round(sourceWidth * width)))
    output.height = Math.max(1, Math.min(4096, Math.round(sourceHeight * height)))
    const context = output.getContext('2d')
    if (!context) return undefined
    context.drawImage(source, Math.round(sourceWidth * x), Math.round(sourceHeight * y), output.width, output.height, 0, 0, output.width, output.height)
    const blob = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/png'))
    output.width = 0; output.height = 0
    if (!blob) return undefined
    const basename = file?.name.replace(/\.[^.]+$/u, '') ?? 'study-page'
    return new File([blob], `${basename}-crop.png`, { type: 'image/png' })
  }, [file, selection])
  const explain = useCallback(async (kind: 'page' | 'formula'): Promise<void> => {
    const insertion = inputActions.captureInsertion()
    const image = await captureCrop(kind)
    if (image) inputActions.addFiles?.([image])
    const prompt = kind === 'page'
      ? `${t('tools.explainPage')}${file ? `: ${file.name}, ${t('tools.page')} ${page}` : ''}${slides[page - 1] ? `\n${slides[page - 1]}` : ''}`
      : `${t('tools.explainFormula')}: ${latex}`
    inputActions.insertText(prompt, insertion)
  }, [captureCrop, file, inputActions, latex, page, slides, t])

  const rendered = useMemo(() => {
    try { return katex.renderToString(latex, { throwOnError: true, displayMode: true }) }
    catch { return '' }
  }, [latex])
  const plot = useMemo(() => {
    const points = Array.from({ length: 161 }, (_, index) => {
      const x = -range + 2 * range * index / 160
      const y = graph === 'sin' ? Math.sin(x) : graph === 'cos' ? Math.cos(x)
        : graph === 'square' ? x * x : x
      return `${index === 0 ? 'M' : 'L'}${(index / 160 * 1000).toFixed(2)},${(100 - (Math.max(-range, Math.min(range, y)) + range) / (2 * range) * 180).toFixed(2)}`
    }).join(' ')
    return points
  }, [graph, range])
  const canUndo = undoRef.current.length > 0
  const canRedo = redoRef.current.length > 0

  return (
    <section className={css.tools} aria-label={t('tools.title')}>
      <header className={css.toolsHeader}>
        <strong className={css.toolsTitle}>{t('tools.title')}</strong>
        <SegmentedTabs className={css.toolsTabs} items={tabs} value={tab} onChange={setTab} label={t('tools.tabs')} size="sm" />
      </header>
      <div id="study-tools-whiteboard-panel" role="tabpanel" aria-labelledby="study-tools-whiteboard" hidden={tab !== 'whiteboard'} className={css.panel}>
        <div className={css.toolbar}>
          <div className={css.toolCluster} role="group" aria-label={t('tools.drawingTools')}>
            <button type="button" data-tool="pen" className={penTool === 'pen' ? css.toolButtonActive : css.iconButton} onClick={() => setPenTool('pen')} aria-label={t('tools.pen')} title={t('tools.pen')} aria-pressed={penTool === 'pen'}>
              <PenIcon />
            </button>
            <button type="button" data-tool="highlighter" className={penTool === 'highlighter' ? css.toolButtonActive : css.iconButton} onClick={() => setPenTool('highlighter')} aria-label={t('tools.highlighter')} title={t('tools.highlighter')} aria-pressed={penTool === 'highlighter'}>
              <HighlighterIcon />
            </button>
            <button type="button" data-tool="eraser" className={penTool === 'eraser' ? css.toolButtonActive : css.iconButton} onClick={() => setPenTool('eraser')} aria-label={t('tools.eraser')} title={t('tools.eraser')} aria-pressed={penTool === 'eraser'}>
              <EraserIcon />
            </button>
          </div>
          <span className={css.toolDivider} aria-hidden="true" />
          <div className={css.swatches} role="group" aria-label={t('tools.colors')}>
            {INK_SWATCHES.map(option => (
              <button
                key={option.labelKey}
                type="button"
                className={css.swatch}
                style={{ backgroundColor: option.value }}
                aria-label={t(option.labelKey)}
                title={t(option.labelKey)}
                aria-pressed={inkColor === option.value}
                onClick={() => { setInkColor(option.value); if (penTool === 'eraser') setPenTool('pen') }}
              />
            ))}
          </div>
          <div className={css.historyActions}>
            <button type="button" className={css.iconButton} onClick={undo} disabled={!canUndo} aria-label={t('tools.undo')} title={t('tools.undo')}>
              <UndoIcon />
            </button>
            <button type="button" className={css.iconButton} onClick={redo} disabled={!canRedo} aria-label={t('tools.redo')} title={t('tools.redo')}>
              <RedoIcon />
            </button>
            <button type="button" className={css.clearButton} onClick={clearBoard} disabled={items.length === 0} title={t('tools.clear')}>
              <TrashIcon />
              <span>{t('tools.clear')}</span>
            </button>
          </div>
        </div>
        <div className={css.panelInner}>
          <div ref={boardFrameRef} className={css.boardFrame}>
            <canvas
              ref={boardCanvasRef}
              className={css.canvas}
              width={1200}
              height={540}
              aria-label={t('tools.canvas')}
              data-tool={penTool}
              onPointerDown={handleBoardPointerDown}
              onPointerMove={handleBoardPointerMove}
              onPointerUp={handleBoardPointerEnd}
              onPointerCancel={handleBoardPointerEnd}
            />
          </div>
          <div className={css.formulaRow}>
            <input type="text" className={css.latexInput} value={latex} onChange={event => setLatex(event.currentTarget.value)} aria-label={t('tools.latex')} />
            <button type="button" className={css.secondaryButton} onClick={() => { void explain('formula') }}>{t('tools.explainFormulaButton')}</button>
          </div>
          <div className={css.formula} aria-live="polite">
            {rendered ? <span className={css.formulaContent} dangerouslySetInnerHTML={{ __html: rendered }} /> : <span role="alert" className={css.formulaError}>{t('tools.invalidLatex')}</span>}
          </div>
        </div>
      </div>
      <div id="study-tools-graph-panel" role="tabpanel" aria-labelledby="study-tools-graph" hidden={tab !== 'graph'} className={css.panel}>
        <div className={css.panelInner}>
          <div className={css.graphControls}>
            <label className={css.fieldLabel}>{t('tools.function')}
              <select className={css.selectInput} value={graph} onChange={event => setGraph(event.currentTarget.value as GraphFunction)}>
                <option value="sin">{t('tools.functionSin')}</option><option value="cos">{t('tools.functionCos')}</option><option value="square">{t('tools.functionSquare')}</option><option value="linear">{t('tools.functionLinear')}</option>
              </select>
            </label>
            <label className={css.fieldLabel}>{t('tools.range')}
              <input type="number" className={css.numberInput} min={2} max={20} value={range} onChange={event => setRange(Math.max(2, Math.min(20, Number(event.currentTarget.value) || 2)))} />
            </label>
          </div>
          <svg className={css.plot} viewBox="0 0 1000 200" role="img" aria-label={t('tools.graphAlt')}><path d="M0 100H1000 M500 0V200" className={css.axis} /><path d={plot} className={css.curve} /></svg>
          <p className={css.hint}>{t('tools.graphHint')}</p>
        </div>
      </div>
      <div id="study-tools-reading-panel" role="tabpanel" aria-labelledby="study-tools-reading" hidden={tab !== 'reading'} className={css.panel}>
        <div className={css.panelInner}>
          <section className={css.workspaceExplorer} aria-label={t('tools.workspace')}>
            <div className={css.pageNav}><span>{directoryPath || '/'}</span>
              <button type="button" className={css.smallButton} disabled={!directoryPath} onClick={() => setDirectoryPath(path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')}>{t('tools.parentFolder')}</button>
            </div>
            {directoryLoading && <p role="status" className={css.hint}>{t('tools.workspaceLoading')}</p>}
            {directoryError && <p role="alert" className={css.hint}>{directoryError}</p>}
            <div className={css.workspaceEntries}>
              {directoryEntries.filter(entry => entry.type === 'directory' || isSupportedWorkspaceFile(entry.name)).map(entry => {
                const path = directoryPath ? `${directoryPath}/${entry.name}` : entry.name
                return <button key={path} type="button" className={css.entryButton} draggable={entry.type === 'file'}
                  onDragStart={event => event.dataTransfer.setData('application/x-dsh-study-workspace-path', path)}
                  onClick={() => chooseEntry(entry)}>{entry.type === 'directory' ? `${entry.name}/` : entry.name}</button>
              })}
              {!directoryLoading && directoryEntries.length === 0 && <span className={css.hint}>{t('tools.workspaceEmpty')}</span>}
            </div>
            <p className={css.hint}>{t('tools.workspaceDropHint')}</p>
          </section>
          <div className={css.actionBar}>
            <button type="button" className={css.secondaryButton} disabled={!file} onClick={() => { void explain('page') }}>{t('tools.explainPage')}</button>
            <button type="button" className={css.secondaryButton} disabled={!selection} onClick={() => setSelection(undefined)}>{t('tools.clearSelection')}</button>
          </div>
          <div className={css.reading} onDragOver={event => event.preventDefault()} onDrop={handleWorkspaceDrop}>
            {file && <div className={css.pageNav}><span>{file.name}</span>
              {(/\.pdf$/iu.test(file.name) || /\.pptx$/iu.test(file.name)) && <div className={css.pageControls}>
                <button type="button" className={css.smallButton} disabled={page <= 1} onClick={() => { setPage(value => Math.max(1, value - 1)); setSelection(undefined) }}>{t('tools.previousPage')}</button>
                <label className={css.fieldLabel}>{t('tools.page')} <input type="number" className={css.numberInput} min={1} max={/\.pptx$/iu.test(file.name) ? Math.max(1, slides.length) : undefined} value={page} onChange={event => { setPage(Math.max(1, Number(event.currentTarget.value) || 1)); setSelection(undefined) }} /></label>
                <button type="button" className={css.smallButton} disabled={page >= pageCount} onClick={() => { setPage(value => value + 1); setSelection(undefined) }}>{t('tools.nextPage')}</button>
              </div>}</div>}
            {!file && <p className={css.empty}>{t('tools.readingEmpty')}</p>}
            {file && <div className={css.cropSurface} onPointerDown={startSelection} onPointerMove={updateSelection} onPointerUp={endSelection} onPointerCancel={() => { selectionStart.current = undefined }}>
              {file.mediaType.startsWith('image/') && fileUrl !== '' && <img ref={imageRef} className={css.cropImage} src={fileUrl} alt={file.name} draggable={false} />}
              {file.mediaType.startsWith('video/') && fileUrl !== '' && <video ref={videoRef} className={css.cropImage} src={fileUrl} controls />}
              {/\.pdf$/iu.test(file.name) && <StudyPdfPreview bytes={file.data} page={page} canvasRef={pdfCanvasRef} t={t} onPageCount={setPageCount} />}
              {/\.pptx$/iu.test(file.name) && <article className={css.slide}><strong>{t('tools.slide', { page })}</strong><p>{slides[page - 1] || t('tools.slideEmpty')}</p></article>}
              {selection && (file.mediaType.startsWith('image/') || file.mediaType.startsWith('video/') || /\.pdf$/iu.test(file.name)) &&
                <span className={css.selection} style={{ left: `${selection.x * 100}%`, top: `${selection.y * 100}%`, width: `${selection.width * 100}%`, height: `${selection.height * 100}%` }} aria-hidden="true" />}
            </div>}
          </div>
        </div>
      </div>
    </section>
  )
}
