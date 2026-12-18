/** Structured, session-local actions emitted into tool/result for the Study Stage UI to consume. */
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { InferArgs, ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'

type WhiteboardPoint = { readonly x: number; readonly y: number }
type StudyCommand =
  | { readonly kind: 'latex'; readonly value: string }
  | { readonly kind: 'draw'; readonly points: readonly WhiteboardPoint[] }
  | { readonly kind: 'graph'; readonly expression: 'sin' | 'cos' | 'square' | 'linear'; readonly range: number }

const marker = 'dsh-study-tool:v1:'

/** Return a normalized, bounded coordinate or reject malformed tool input. */
function normalized(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Coordinates must be finite numbers.')
  return Math.max(0, Math.min(1, value))
}

/** Register actions as structured tool results so the session's Study Stage can replay them. */
export function registerStudyStageTools(ctx: Context): () => void {
  const releases: Array<() => void> = []
  const register = <const S extends ParameterSchemaSpec>(name: string, description: string, parameters: S, decode: (args: InferArgs<S>) => StudyCommand): void => {
    releases.push(ctx.tools.register(defineTool({
      name,
      environment: 'independent',
      description,
      parameters,
      output: {
        schema: { type: 'string' },
        render: (_args, result) => [{ type: 'text', text: result }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        if (exec.agent === undefined) throw new Error(`${name} requires a calling session`)
        const command = decode(args)
        return `${marker}${JSON.stringify({ sessionId: String(exec.agent.session.id), ...command })}`
      },
    })))
  }

  register('whiteboard_write_latex', 'Write or replace a LaTeX derivation on the learner’s Study Stage whiteboard. Use plain LaTeX source, without dollar delimiters.', {
    latex: { type: 'string', required: true, description: 'LaTeX math source, at most 1000 characters.' },
  }, args => ({ kind: 'latex', value: String(args.latex).slice(0, 1000) }))

  register('whiteboard_draw', 'Draw a stroke on the learner’s Study Stage whiteboard. Coordinates are normalized from zero to one, with the origin at the top left.', {
    points: {
      type: 'array', required: true, description: 'Two to 500 ordered points forming one stroke.',
      items: { type: 'object', required: true, additionalProperties: false, properties: {
        x: { type: 'number', required: true, description: 'Horizontal position from 0 to 1.' },
        y: { type: 'number', required: true, description: 'Vertical position from 0 to 1.' },
      } },
    },
  }, args => {
    if (!Array.isArray(args.points) || args.points.length < 2) throw new Error('Provide at least two stroke points.')
    const points = args.points.slice(0, 500).map(point => {
      if (point === null || typeof point !== 'object') throw new Error('Each point needs x and y coordinates.')
      const value = point as { x?: unknown; y?: unknown }
      return { x: normalized(value.x), y: normalized(value.y) }
    })
    return { kind: 'draw', points }
  })

  register('graph_plot', 'Plot a supported two-dimensional function in the learner’s Study Stage graphing calculator.', {
    expression: { type: 'string', required: true, enum: ['sin', 'cos', 'square', 'linear'], description: 'Function: sin(x), cos(x), x squared, or x.' },
    range: { type: 'number', description: 'Optional symmetric x/y range from 2 to 20; defaults to 10.' },
  }, args => {
    const allowed = ['sin', 'cos', 'square', 'linear'] as const
    if (!allowed.includes(args.expression as typeof allowed[number])) throw new Error('Choose sin, cos, square, or linear.')
    const value = typeof args.range === 'number' && Number.isFinite(args.range) ? args.range : 10
    return { kind: 'graph', expression: args.expression as typeof allowed[number], range: Math.max(2, Math.min(20, value)) }
  })
  return () => { for (const release of releases.reverse()) release() }
}

/** Decode only this feature’s marked command content from a recorded tool result. */
export function studyCommandFromToolText(text: string, sessionId: string): StudyCommand | undefined {
  if (!text.startsWith(marker)) return undefined
  try {
    const value = JSON.parse(text.slice(marker.length)) as Record<string, unknown>
    if (value.sessionId !== sessionId) return undefined
    if (value.kind === 'latex' && typeof value.value === 'string') return { kind: 'latex', value: value.value.slice(0, 1000) }
    if (value.kind === 'draw' && Array.isArray(value.points)) {
      const points = value.points.slice(0, 500).flatMap(point => {
        if (point === null || typeof point !== 'object') return []
        const item = point as { x?: unknown; y?: unknown }
        if (typeof item.x !== 'number' || typeof item.y !== 'number' || !Number.isFinite(item.x) || !Number.isFinite(item.y)) return []
        return [{ x: Math.max(0, Math.min(1, item.x)), y: Math.max(0, Math.min(1, item.y)) }]
      })
      return points.length >= 2 ? { kind: 'draw', points } : undefined
    }
    if (value.kind === 'graph' && ['sin', 'cos', 'square', 'linear'].includes(String(value.expression))
      && typeof value.range === 'number' && Number.isFinite(value.range)) {
      return { kind: 'graph', expression: value.expression as 'sin' | 'cos' | 'square' | 'linear', range: Math.max(2, Math.min(20, value.range)) }
    }
  } catch { return undefined }
  return undefined
}
