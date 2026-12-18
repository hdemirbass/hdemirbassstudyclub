/** Selected global workspace-root checks shared by file previews and desktop handoff. */
import type { Context } from '@deepseek-ai/cordis'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from './types.ts'

/**
 * Re-resolve a target through the active global-directory boundary when one is configured.
 * Per-Session deployments retain the filesystem provider's existing read authority.
 * @param ctx - Host context carrying the optional working-directory owner.
 * @param target - filesystem target already resolved by the composed provider.
 * @param path - request spelling used in the bounded failure details.
 * @param signal - optional cancellation for the re-resolution and containment check.
 * @returns a fresh target inside the selected global root, or the original target when no global root is active.
 * @throws RemoteError `workspace-file/outside-workspace` when the canonical target escapes the global root or that root is unavailable.
 */
export async function assertSelectedRoot(
  ctx: Context,
  target: FsTarget,
  path: string,
  signal?: AbortSignal,
): Promise<FsTarget> {
  const directories = ctx.get('workingDirectory')
  if (directories?.accessRoot === undefined) return target
  try {
    return await directories.assertTargetWithinRoot(target, signal)
  } catch (error: unknown) {
    const code = codeOf(error)
    if (code === 'WORKING_DIRECTORY_OUTSIDE_ROOT' || code === 'WORKING_DIRECTORY_UNAVAILABLE') {
      const message = code === 'WORKING_DIRECTORY_OUTSIDE_ROOT'
        ? `"${path}" is outside the selected workspace root`
        : `the selected workspace root is unavailable for "${path}"`
      throw new RemoteError('workspace-file/outside-workspace', message, { path }, { cause: error })
    }
    throw error
  }
}

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}
