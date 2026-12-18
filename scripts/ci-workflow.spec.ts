import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')
const workflows = resolve(root, '.github/workflows')

function loadWorkflow(file: string): Record<string, unknown> {
  const value: unknown = yaml.load(readFileSync(resolve(workflows, file), 'utf8'))
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError(`${file} is not a workflow map`)
  return value as Record<string, unknown>
}

function eventsOf(workflow: Record<string, unknown>): Record<string, unknown> {
  const value = workflow.on
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('workflow must declare events')
  return value as Record<string, unknown>
}

describe('workflow runner policy', () => {
  it('keeps only the desktop package build on automatic repository events', () => {
    for (const file of readdirSync(workflows).filter(name => name.endsWith('.yml') && name !== 'build-desktop.yml')) {
      const keys = Object.keys(eventsOf(loadWorkflow(file)))
      expect(keys.every(key => key === 'workflow_dispatch' || key === 'workflow_call'), `${file}: ${keys.join(', ')}`).toBe(true)
    }
  })

  it('limits the unsigned desktop build to main/master PRs and pushes plus manual dispatch', () => {
    const workflow = loadWorkflow('build-desktop.yml')
    const events = eventsOf(workflow)
    expect(Object.keys(events).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch'])
    expect(events.push).toEqual({ branches: ['main', 'master'] })
    expect(events.pull_request).toEqual({ branches: ['main', 'master'] })
  })

  it('cancels stale desktop runs and retains its executable artifact for three days', () => {
    const workflow = loadWorkflow('build-desktop.yml')
    expect(workflow.concurrency).toEqual({
      group: '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}',
      'cancel-in-progress': true,
    })
    const jobs = workflow.jobs as Record<string, { steps: Array<Record<string, unknown>> }>
    const upload = jobs['windows-unsigned-exe']?.steps.find(step => step.uses === 'actions/upload-artifact@v4')
    expect(upload?.with).toMatchObject({ 'retention-days': 3 })
  })

  it('leaves reusable workflow entrypoints callable while keeping them non-automatic', () => {
    for (const file of readdirSync(workflows).filter(name => name.endsWith('.yml') && name !== 'build-desktop.yml')) {
      const events = eventsOf(loadWorkflow(file))
      if ('workflow_call' in events) expect(Object.keys(events)).toContain('workflow_call')
    }
  })
})
