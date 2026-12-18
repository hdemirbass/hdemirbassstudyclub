/** This Host feature's user interface is a separate client package. */
import type { Context } from '@deepseek-ai/cordis'

/** No client services are accessed in the Host plugin's optional client face. */
export const inject: readonly string[] = []

/** Reserved, dependency-free browser face; ui-exam-engine owns the session view. */
export function apply(_ctx: Context): void {}
