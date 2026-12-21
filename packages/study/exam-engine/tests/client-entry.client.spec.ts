import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply, inject } from '../src/client/index.ts'

describe('ExamEngine client entry', () => {
  it('keeps the optional client face dependency-free', () => {
    expect(inject).toEqual([])
    expect(() => apply({} as Context)).not.toThrow()
  })
})
