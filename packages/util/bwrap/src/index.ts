/**
 * Bubblewrap (`bwrap`) argument builders and stderr diagnostics for running a
 * command under one file-effect {@link SandboxPolicy}.
 *
 * @module @deepseek-ai/dsh-util-bwrap
 */

import { existsSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { workspaceWritableRoots, canonicalPath, SandboxInvalidRootError } from '@deepseek-ai/dsh-sandbox'
import type { RunnerFailureRule, SandboxPolicy } from '@deepseek-ai/dsh-sandbox'

/** The Bubblewrap executable, resolved through `PATH`. */
const BWRAP_PROGRAM = 'bwrap'

/**
 * Case-insensitive stderr substrings produced by a file effect that the
 * profile's read-only binds deny (the `EROFS` text).
 */
export const BWRAP_DENIAL_SIGNATURES: readonly string[] = ['read-only file system']

/**
 * Bubblewrap's fatal diagnostic prefix. The rule has no exit-code gate because
 * Bubblewrap does not reserve an exit status for its own failures.
 */
export const BWRAP_RUNNER_FAILURE_RULES: readonly RunnerFailureRule[] = [{ fatalSignatures: ['bwrap: '] }]

/**
 * Build the Bubblewrap profile arguments for one file-effect policy: a
 * read-only host root, a fresh `/dev`, and `/proc` from a private PID
 * namespace, with the sandbox ending when its parent exits. `workspace-write`
 * adds an ephemeral `/tmp` and a writable bind for each canonical
 * workspace-owned root.
 * @param policy - file-effect policy to express as Bubblewrap mounts.
 * @returns profile arguments before the trailing `--` separator and command argv.
 * @throws {SandboxInvalidRootError} A `workspace-write` extra root cannot be
 *   inspected, is not a directory, or uses a symlink.
 */
export function bwrapProfileArgs(policy: SandboxPolicy): string[] {
  if (policy.accessRoot === undefined) {
    const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent']
    if (policy.mode === 'workspace-write') {
      args.push('--tmpfs', '/tmp')
      for (const root of workspaceWritableRoots(policy)) args.push('--bind', root, root)
    }
    return args
  }
  return accessRootProfileArgs(policy)
}

/** System paths needed to start ordinary Linux commands; no home, application-data, or user-temp trees are mounted. */
const LINUX_RUNTIME_ROOTS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc'] as const

/** Add empty parent mountpoints in shallow-to-deep order, skipping the filesystem root. */
function mountDirectories(paths: readonly string[]): string[] {
  const directories = new Set<string>()
  for (const path of paths) {
    for (let parent = path; parent !== '/' && parent !== '.'; parent = dirname(parent)) directories.add(parent)
  }
  return [...directories].toSorted((left, right) => {
    const depth = (path: string): number => path.split(sep).filter(Boolean).length
    return depth(left) - depth(right) || left.localeCompare(right)
  }).flatMap(directory => ['--dir', directory])
}

/** Whether an absolute path is equal to or below the selected root. */
function isWithin(path: string, root: string): boolean {
  const child = relative(root, path)
  return child === '' || (child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child))
}

/** Build a new-root profile with only system runtime trees and the selected workspace visible. */
function accessRootProfileArgs(policy: SandboxPolicy): string[] {
  let root = canonicalPath(policy.accessRoot as string)
  try {
    if (!statSync(root).isDirectory()) throw new Error('not a directory')
    root = realpathSync.native(root)
  } catch (error) {
    throw new SandboxInvalidRootError(policy.accessRoot as string, `cannot read the selected directory: ${String(error)}`, 'global access root')
  }
  if (root === '/') {
    const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent']
    if (policy.mode === 'workspace-write') {
      args.push('--tmpfs', '/tmp')
      for (const writable of workspaceWritableRoots(policy)) args.push('--bind', writable, writable)
    }
    return args
  }
  const temp = realpathSync.native(tmpdir())
  if (root === temp) {
    throw new SandboxInvalidRootError(root, 'must be a directory below the host temporary directory, not the temporary directory itself', 'global access root')
  }
  const cwd = canonicalPath(policy.processCwd ?? root)
  if (!isWithin(cwd, root)) {
    throw new SandboxInvalidRootError(policy.processCwd ?? cwd, `must be inside the selected access root ${JSON.stringify(root)}`, 'process working directory')
  }
  const args = ['--tmpfs', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent', '--tmpfs', '/tmp']
  const executableDirectory = policy.processExecutable === undefined
    ? undefined
    : canonicalPath(dirname(policy.processExecutable))
  const runtime = [...new Set([
    ...LINUX_RUNTIME_ROOTS.filter(path => existsSync(path)).map(path => realpathSync.native(path)),
    ...executableDirectory === undefined ? [] : [executableDirectory],
  ])]
  for (const path of runtime) args.push(...mountDirectories([path]))
  for (const path of runtime) args.push('--ro-bind', path, path)
  const underTemp = isWithin(root, temp)
  const bindRoot = underTemp ? '/workspace' : root
  const bindCwd = underTemp ? join('/workspace', relative(root, cwd)) : cwd
  const mountPoints = underTemp ? ['/workspace', dirname(root)] : [root]
  args.push(...mountDirectories(mountPoints.filter(path => !runtime.some(system => isWithin(path, system)))))
  args.push(policy.mode === 'read-only' ? '--ro-bind' : '--bind', root, bindRoot)
  if (underTemp) args.push('--symlink', bindRoot, root)
  args.push('--setenv', 'HOME', '/tmp', '--setenv', 'TMPDIR', '/tmp', '--setenv', 'TMP', '/tmp', '--setenv', 'TEMP', '/tmp')
  args.push('--chdir', bindCwd)
  return args
}

/**
 * Build the Bubblewrap runner invocation for one file-effect policy.
 * @param policy - file-effect policy to express as Bubblewrap mounts.
 * @returns the `bwrap` program and {@link bwrapProfileArgs}, before the
 *   trailing `--` separator and command argv.
 * @throws {SandboxInvalidRootError} A `workspace-write` extra root cannot be
 *   inspected, is not a directory, or uses a symlink.
 */
export function bwrapRunnerArgv(policy: SandboxPolicy): string[] {
  return [BWRAP_PROGRAM, ...bwrapProfileArgs(policy)]
}
