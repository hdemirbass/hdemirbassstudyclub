/** Persistent whiteboard, graphing calculator, and local-file Reading Desk for Study Stage. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type PointerEvent, type ReactNode } from 'react'
import katex from 'katex'
import { strFromU8, unzipSync } from 'fflate'
import 'katex/dist/katex.min.css'
import { Button, Input, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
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
export type StudyWorkspaceRemote = Pick<ClientRemote['workspaceFiles'], 'list' | 'readBytes'>
interface StudyWorkspaceFile {
  readonly path: string
  readonly name: string
  readonly data: Uint8Array
  readonly mediaType: string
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
    if (/^ppt\/slides\/slide\d+\.xml$/i.test(name)) {
      if (size === 0xffffffff || size > 4 * 1024 * 1024 || ++slides > 200) throw new Error('Slide deck is too large')
      expandedBytes += size
      if (expandedBytes > 24 * 1024 * 1024) throw new Error('Slide deck is too large')
    }
    offset = nameStart + nameLength + extraLength + commentLength
  }
  if (slides === 0) throw new Error('No slides found')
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
  const [latex, setLatex] = useState('\\int_0^1 x^2\\,dx = \\frac{1}{3}')
  const [graph, setGraph] = useState<GraphFunction>('sin')
  const [range, setRange] = useState(10)
  const [file, setFile] = useState<StudyWorkspaceFile>()
  const [fileUrl, setFileUrl] = useState('')
  const [page, setPage] = useState(1)
  const [pageCount, setPageCount] = useState(1)
  const [slides, setSlides] = useState<readonly string[]>([])
  const [directoryPath, setDirectoryPath] = useState('')
  const [directoryEntries, setDirectoryEntries] = useState<readonly WorkspaceDirectoryEntry[]>([])
  const [directoryLoading, setDirectoryLoading] = useState(false)
  const [directoryError, setDirectoryError] = useState('')
  const [selection, setSelection] = useState<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }>()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const selectionStart = useRef<{ x: number; y: number } | undefined>(undefined)
  const drawing = useRef(false)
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

  useEffect(() => {
    if (!file) { setFileUrl(''); setSlides([]); return }
    const url = URL.createObjectURL(new Blob([Uint8Array.from(file.data)], { type: file.mediaType }))
    setFileUrl(url)
    let current = true
    if (/\.pptx$/i.test(file.name) && file.data.byteLength <= 60 * 1024 * 1024) {
      void Promise.resolve().then(() => {
        assertPptxBounds(file.data)
        const archive = unzipSync(file.data, { filter: entry => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name) })
        const entries = Object.entries(archive)
          .map(([name, bytes]) => ({ name, bytes, match: /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name) }))
          .filter((entry): entry is typeof entry & { match: RegExpExecArray } => entry.match !== null)
          .sort((left, right) => Number(left.match[1]) - Number(right.match[1]))
        const text = entries.slice(0, 200).map(entry => {
          const xml = new DOMParser().parseFromString(strFromU8(entry.bytes), 'application/xml')
          return [...xml.getElementsByTagName('a:t')].map(node => node.textContent ?? '').join(' ')
        })
        if (current) setSlides(text)
      }).catch(() => { if (current) setSlides([]) })
    } else setSlides([])
    return () => { current = false; URL.revokeObjectURL(url) }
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
    for (const { seq, command } of commands) {
      if (seq <= lastToolSeq.current) continue
      lastToolSeq.current = seq
      if (command.kind === 'latex') { setLatex(command.value); setTab('whiteboard') }
      else if (command.kind === 'graph') { setGraph(command.expression); setRange(command.range); setTab('graph') }
      else {
        const canvas = canvasRef.current
        const context = canvas?.getContext('2d')
        if (canvas && context) {
          context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--dsw-alias-label-primary').trim() || '#222'
          context.lineWidth = 4
          context.lineCap = 'round'
          context.beginPath()
          command.points.forEach((point, index) => {
            const x = point.x * canvas.width
            const y = point.y * canvas.height
            if (index === 0) context.moveTo(x, y); else context.lineTo(x, y)
          })
          context.stroke()
        }
        setTab('whiteboard')
      }
    }
  }, [commands])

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
    const source = kind === 'formula' ? canvasRef.current : imageRef.current ?? canvasRef.current ?? videoRef.current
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
  const drawPoint = useCallback((event: PointerEvent<HTMLCanvasElement>): void => {
    if (!drawing.current) return
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    const context = canvas.getContext('2d')
    if (!context) return
    const x = (event.clientX - rect.left) * (canvas.width / rect.width)
    const y = (event.clientY - rect.top) * (canvas.height / rect.height)
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--dsw-alias-label-primary').trim() || '#222'
    context.beginPath()
    context.arc(x, y, 2.5 * (canvas.width / rect.width), 0, Math.PI * 2)
    context.fill()
  }, [])

  const clearBoard = useCallback((): void => {
    const canvas = canvasRef.current
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
  }, [])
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
  return (
    <section className={css.tools} aria-label={t('tools.title')}>
      <header className={css.toolsHeader}><div><strong>{t('tools.title')}</strong><p>{t('tools.subtitle')}</p></div>
        <SegmentedTabs items={tabs} value={tab} onChange={setTab} label={t('tools.tabs')} size="sm" />
      </header>
      <div id="study-tools-whiteboard-panel" role="tabpanel" aria-labelledby="study-tools-whiteboard" hidden={tab !== 'whiteboard'} className={css.panel}>
        <div className={css.actions}><Button variant="outline" size="sm" onClick={clearBoard}>{t('tools.clear')}</Button></div>
        <canvas ref={canvasRef} className={css.canvas} width={1200} height={500} aria-label={t('tools.canvas')}
          onPointerDown={event => { drawing.current = true; event.currentTarget.setPointerCapture(event.pointerId); drawPoint(event) }}
          onPointerMove={drawPoint} onPointerUp={() => { drawing.current = false }} onPointerCancel={() => { drawing.current = false }} />
        <div className={css.formulaRow}><Input value={latex} onChange={event => setLatex(event.currentTarget.value)} aria-label={t('tools.latex')} />
          <Button variant="outline" size="sm" onClick={() => explain('formula')}>{t('tools.explainFormulaButton')}</Button></div>
        <div className={css.formula} aria-live="polite">{rendered ? <span dangerouslySetInnerHTML={{ __html: rendered }} /> : <span role="alert">{t('tools.invalidLatex')}</span>}</div>
      </div>
      <div id="study-tools-graph-panel" role="tabpanel" aria-labelledby="study-tools-graph" hidden={tab !== 'graph'} className={css.panel}>
        <div className={css.actions}><label>{t('tools.function')} <select value={graph} onChange={event => setGraph(event.currentTarget.value as GraphFunction)}>
          <option value="sin">{t('tools.functionSin')}</option><option value="cos">{t('tools.functionCos')}</option><option value="square">{t('tools.functionSquare')}</option><option value="linear">{t('tools.functionLinear')}</option>
        </select></label><label>{t('tools.range')} <Input type="number" min={2} max={20} value={range} onChange={event => setRange(Math.max(2, Math.min(20, Number(event.currentTarget.value) || 2)))} /></label></div>
        <svg className={css.plot} viewBox="0 0 1000 200" role="img" aria-label={t('tools.graphAlt')}><path d="M0 100H1000 M500 0V200" className={css.axis} /><path d={plot} className={css.curve} /></svg>
        <p className={css.hint}>{t('tools.graphHint')}</p>
      </div>
      <div id="study-tools-reading-panel" role="tabpanel" aria-labelledby="study-tools-reading" hidden={tab !== 'reading'} className={css.panel}>
        <section className={css.workspaceExplorer} aria-label={t('tools.workspace')}>
          <div className={css.pageNav}><span>{directoryPath || '/'}</span>
            <Button variant="outline" size="sm" disabled={!directoryPath} onClick={() => setDirectoryPath(path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')}>{t('tools.parentFolder')}</Button>
          </div>
          {directoryLoading && <p role="status" className={css.hint}>{t('tools.workspaceLoading')}</p>}
          {directoryError && <p role="alert" className={css.hint}>{directoryError}</p>}
          <div className={css.workspaceEntries}>
            {directoryEntries.filter(entry => entry.type === 'directory' || isSupportedWorkspaceFile(entry.name)).map(entry => {
              const path = directoryPath ? `${directoryPath}/${entry.name}` : entry.name
              return <Button key={path} variant="ghost" size="sm" draggable={entry.type === 'file'}
                onDragStart={event => event.dataTransfer.setData('application/x-dsh-study-workspace-path', path)}
                onClick={() => chooseEntry(entry)}>{entry.type === 'directory' ? `${entry.name}/` : entry.name}</Button>
            })}
            {!directoryLoading && directoryEntries.length === 0 && <span className={css.hint}>{t('tools.workspaceEmpty')}</span>}
          </div>
          <p className={css.hint}>{t('tools.workspaceDropHint')}</p>
        </section>
        <div className={css.actions}>
          <Button variant="outline" size="sm" disabled={!file} onClick={() => { void explain('page') }}>{t('tools.explainPage')}</Button>
          <Button variant="outline" size="sm" disabled={!selection} onClick={() => setSelection(undefined)}>{t('tools.clearSelection')}</Button>
        </div>
        <div className={css.reading} onDragOver={event => event.preventDefault()} onDrop={handleWorkspaceDrop}>
          {file && <div className={css.pageNav}><span>{file.name}</span>
            {(/\.pdf$/i.test(file.name) || /\.pptx$/i.test(file.name)) && <div className={css.pageControls}>
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => { setPage(value => Math.max(1, value - 1)); setSelection(undefined) }}>{t('tools.previousPage')}</Button>
              <label>{t('tools.page')} <Input type="number" min={1} max={/\.pptx$/i.test(file.name) ? Math.max(1, slides.length) : undefined} value={page} onChange={event => { setPage(Math.max(1, Number(event.currentTarget.value) || 1)); setSelection(undefined) }} /></label>
              <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => { setPage(value => value + 1); setSelection(undefined) }}>{t('tools.nextPage')}</Button>
            </div>}</div>}
          {!file && <p className={css.empty}>{t('tools.readingEmpty')}</p>}
          {file && <div className={css.cropSurface} onPointerDown={startSelection} onPointerMove={updateSelection} onPointerUp={endSelection} onPointerCancel={() => { selectionStart.current = undefined }}>
            {file.mediaType.startsWith('image/') && <img ref={imageRef} className={css.cropImage} src={fileUrl} alt={file.name} draggable={false} />}
            {file.mediaType.startsWith('video/') && <video ref={videoRef} className={css.cropImage} src={fileUrl} controls />}
            {/\.pdf$/i.test(file.name) && <StudyPdfPreview bytes={file.data} page={page} canvasRef={canvasRef} t={t} onPageCount={setPageCount} />}
            {/\.pptx$/i.test(file.name) && <article className={css.slide}><strong>{t('tools.slide', { page })}</strong><p>{slides[page - 1] || t('tools.slideEmpty')}</p></article>}
            {selection && (file.mediaType.startsWith('image/') || file.mediaType.startsWith('video/') || /\.pdf$/i.test(file.name)) &&
              <span className={css.selection} style={{ left: `${selection.x * 100}%`, top: `${selection.y * 100}%`, width: `${selection.width * 100}%`, height: `${selection.height * 100}%` }} aria-hidden="true" />}
          </div>}
        </div>
      </div>
    </section>
  )
}
