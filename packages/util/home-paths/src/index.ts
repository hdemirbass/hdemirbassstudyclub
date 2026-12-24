/**
 * Shared filesystem path helpers for HSC (hdemirbassstudyclub) user data.
 *
 * @module @deepseek-ai/dsh-home-paths
 */

import { readdirSync } from 'node:fs'
import { cp, mkdir, opendir, realpath, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Directory name for the current HSC home under the OS home. */
export const HSC_HOME_DIR_NAME = '.hsc'

/**
 * Directory name of the pre-rebrand home. Existing installs keep resolving
 * there (see {@link defaultDshHome}) until {@link migrateLegacyHome} copies
 * the tree into `~/.hsc`; the legacy directory itself is never deleted.
 */
export const LEGACY_DSH_HOME_DIR_NAME = '.dsh'

/** Directory name for the default HSC home under the OS home. The historical export name is retained for importers. */
export const DSH_HOME_DIR_NAME = HSC_HOME_DIR_NAME

/** Stable user-facing display form for the default HSC home. */
export const DEFAULT_DSH_HOME_DISPLAY = `~/${HSC_HOME_DIR_NAME}`

/** Preferred environment variable that overrides the default HSC home. */
export const HSC_HOME_ENV = 'HSC_HOME'

/** Legacy environment variable that overrides the default home; still honored when `HSC_HOME` is unset. */
export const DSH_HOME_ENV = 'DSH_HOME'

/** Directory name for the default shared agent configuration root under the OS home. */
export const AGENTS_HOME_DIR_NAME = '.agents'

/** Stable user-facing display form for the default shared agent configuration root. */
export const DEFAULT_AGENTS_HOME_DISPLAY = `~/${AGENTS_HOME_DIR_NAME}`

/** Environment variable that overrides the default shared agent configuration root. */
export const AGENTS_HOME_ENV = 'DSH_AGENTS_HOME'

/**
 * Give a native filesystem watcher one canonical spelling of a path, even
 * when its final components do not exist yet. The deepest existing ancestor
 * is resolved through {@link realpath}; when a suffix is missing, that
 * ancestor is also proved to be an enumerable directory before the suffix is
 * restored. This prevents Windows from treating a regular-file ancestor as
 * ordinary absence, and prevents short-name aliases from being mixed with
 * long paths emitted by the native watcher backend.
 * @param path - Watch target or root, resolved against the current directory.
 * @returns the target with its existing ancestor canonicalized.
 * @throws when ancestor traversal encounters an error other than absence, or
 * the existing ancestor of a missing suffix is not an enumerable directory.
 */
export async function canonicalizeWatchPath(path: string): Promise<string> {
  let current = resolve(path)
  const missing: string[] = []
  while (true) {
    try {
      const canonical = await realpath(current)
      if (missing.length > 0) {
        // A Windows file-as-parent probe reports ENOENT. Opening the resolved
        // ancestor preserves the cross-platform directory requirement.
        const directory = await opendir(canonical)
        await directory.close()
      }
      return join(canonical, ...missing.reverse())
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      /* v8 ignore next -- a filesystem root exists, so traversal resolves before this guard */
      if (parent === current) throw error
      missing.push(basename(current))
      current = parent
    }
  }
}

function directoryHasContent(path: string): boolean {
  try {
    return readdirSync(path).length > 0
  } catch {
    return false
  }
}

function firstSet(value: string | undefined): string | undefined {
  return value !== undefined && value.trim().length > 0 ? value : undefined
}

/**
 * Resolve the default HSC home using Node's platform path rules. Fresh
 * installs resolve to `~/.hsc`. When `~/.hsc` is missing or empty but a
 * legacy `~/.dsh` holds user data, the legacy directory keeps resolving so
 * existing sessions, profiles, and settings are never stranded;
 * {@link migrateLegacyHome} copies that tree forward at startup.
 * @returns the absolute default HSC home path.
 */
export function defaultDshHome(): string {
  const current = join(homedir(), HSC_HOME_DIR_NAME)
  if (directoryHasContent(current)) return current
  const legacy = join(homedir(), LEGACY_DSH_HOME_DIR_NAME)
  return directoryHasContent(legacy) ? legacy : current
}

/**
 * Copy a legacy `~/.dsh` home into `~/.hsc` when the current home is missing
 * or empty, so the rebrand never loses a chat, session, workspace, or
 * setting. The copy lands in a staging sibling first and is renamed into
 * place only when complete, so a crash or failure can never leave a partial
 * `~/.hsc` shadowing the legacy tree; the legacy directory is left untouched
 * either way. Explicit homes (`$HSC_HOME` / `$DSH_HOME`) and an already
 * populated `~/.hsc` make this a no-op. Never throws: boot must not fail
 * because a best-effort migration did.
 * @param env - environment mapping used to detect explicit home overrides.
 * @returns the home future resolutions will pick.
 */
export async function migrateLegacyHome(
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  if (firstSet(env[HSC_HOME_ENV]) !== undefined || firstSet(env[DSH_HOME_ENV]) !== undefined) {
    return resolveDshHome(undefined, env)
  }
  const current = join(homedir(), HSC_HOME_DIR_NAME)
  const legacy = join(homedir(), LEGACY_DSH_HOME_DIR_NAME)
  if (directoryHasContent(current) || !directoryHasContent(legacy)) return resolveDshHome(undefined, env)
  const staging = `${current}.staging-${process.pid}`
  try {
    await rm(staging, { recursive: true, force: true })
    await cp(legacy, staging, { recursive: true })
    if (directoryHasContent(current)) {
      // Another process populated the current home meanwhile; keep theirs.
      await rm(staging, { recursive: true, force: true })
      return current
    }
    await mkdir(current, { recursive: true })
    await rm(current, { recursive: true, force: true })
    await rename(staging, current)
  } catch {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
  return resolveDshHome(undefined, env)
}

/**
 * Resolve the default shared agent configuration root using Node's platform path rules.
 * @returns the absolute default shared agent configuration root.
 */
export function defaultAgentsHome(): string {
  return join(homedir(), AGENTS_HOME_DIR_NAME)
}

/**
 * Expand supported tilde prefixes against the operating-system home.
 * @param path - configured path that may begin with `~`, `~/`, or `~\`.
 * @returns the expanded path, or the original value when no supported prefix is present.
 */
export function expandHomePath(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

/**
 * Resolve one user-data root from an explicit path, an environment override, and a default.
 * @param configured - explicit path, which has highest precedence.
 * @param env - environment mapping to read.
 * @param envName - environment variable that overrides the default.
 * @param fallback - default root, used when neither the explicit path nor the environment provides one.
 * @returns the normalized absolute root.
 */
function resolveRoot(
  configured: string | undefined,
  env: Record<string, string | undefined>,
  envName: string,
  fallback: () => string,
): string {
  const fromEnv = env[envName]
  const selected = configured ?? (fromEnv !== undefined && fromEnv.trim().length > 0 ? fromEnv : fallback())
  return resolve(expandHomePath(selected))
}

/**
 * Label one resolved user-data root symbolically for user-facing display.
 * @param resolvedRoot - absolute path returned by the matching resolver.
 * @param defaultRoot - absolute default root whose symbolic label applies to a match.
 * @param defaultLabel - symbolic label for the default root.
 * @param envName - environment variable name that labels any other root.
 * @returns the symbolic label.
 */
function rootDisplay(resolvedRoot: string, defaultRoot: string, defaultLabel: string, envName: string): string {
  return resolvedRoot === resolve(defaultRoot) ? defaultLabel : `$${envName}`
}

/**
 * Resolve the single-root HSC home.
 *
 * Precedence, highest first: an explicit configured path, `$HSC_HOME`, the
 * legacy `$DSH_HOME` (kept working so existing launches and scripts do not
 * change behavior), then the default home from {@link defaultDshHome}
 * (`~/.hsc`, or a populated legacy `~/.dsh` until migration copies it
 * forward). An empty or whitespace-only override is treated as unset, so a
 * blank override never resolves the home to the current working directory.
 * @param configured - explicit HSC-home override, which has highest precedence.
 * @param env - environment mapping used to read `HSC_HOME` / `DSH_HOME`.
 * @returns the normalized absolute HSC home path.
 */
export function resolveDshHome(configured?: string, env: Record<string, string | undefined> = process.env): string {
  const selected = configured ?? firstSet(env[HSC_HOME_ENV]) ?? firstSet(env[DSH_HOME_ENV]) ?? defaultDshHome()
  return resolve(expandHomePath(selected))
}

/**
 * Resolve the shared agent configuration root.
 *
 * Precedence, highest first: an explicit configured path, `$DSH_AGENTS_HOME`,
 * then `~/.agents`. The root holds configuration shared with other agent tools,
 * so it stays independent of the DeepSeek Harness home. An empty or
 * whitespace-only `$DSH_AGENTS_HOME` is treated as unset, so a blank override
 * never resolves the root to the current working directory.
 * @param configured - explicit shared-root override, which has highest precedence.
 * @param env - environment mapping used to read `DSH_AGENTS_HOME`.
 * @returns the normalized absolute shared agent configuration root.
 */
export function resolveAgentsHome(configured?: string, env: Record<string, string | undefined> = process.env): string {
  return resolveRoot(configured, env, AGENTS_HOME_ENV, defaultAgentsHome)
}

/**
 * Join path segments onto the resolved DeepSeek Harness home. It addresses the
 * existing top-level entries; a new path uses {@link dshPath} with its category.
 * @param segments - path segments appended to the Harness home; an empty list returns the home itself.
 * @returns the normalized absolute joined path.
 */
export function dshHomePath(...segments: string[]): string {
  return join(resolveDshHome(), ...segments)
}

/**
 * Join path segments onto the resolved Harness home's `cache` directory without creating it; no arguments returns the directory itself.
 * @param optionsOrSegment - explicit home override, or the first path segment; omission uses the default home resolution.
 * @param segments - additional path segments after the first child, if any.
 * @returns the normalized absolute cache path.
 */
export function dshCachePath(optionsOrSegment: { dshHome?: string } | string = {}, ...segments: string[]): string {
  if (typeof optionsOrSegment === 'string') return dshPath('cache', optionsOrSegment, ...segments)
  return dshPath({ category: 'cache', dshHome: optionsOrSegment.dshHome }, ...segments)
}

/**
 * Category directory under the Harness home, named after the XDG Base Directory
 * kinds. A new file kept under `$DSH_HOME` belongs to exactly one category, and
 * the category directory name equals the category. Existing top-level entries,
 * such as `sessions/`, `profiles/`, and `.credentials.yaml`, keep their current
 * locations; the [home path categories proposal](../../../../.agents/notes/proposed/architecture/2026-11-04-dsh-home-path-categories.md)
 * lists every path and its category:
 *
 * - `config`: files a person writes or edits to configure the harness.
 * - `data`: durable records whose loss loses user work, sign-ins, or installed
 *   software, such as Sessions, profiles, attachments, credentials, and runtimes.
 * - `state`: records that persist across runs but whose loss only resets
 *   history or derived indexes, such as logs, upload indexes, and ids.
 * - `cache`: content that can be rebuilt or downloaded again.
 * - `backup`: backup archives the harness writes; deleting them never affects
 *   a running harness or the records they copy.
 */
export type DshHomeCategory = 'config' | 'data' | 'state' | 'cache' | 'backup'

/** A category directory under an explicitly configured Harness home. */
export interface DshPathLocation {
  /** Category directory to join under. */
  category: DshHomeCategory
  /** Explicit HSC-home override, resolved by {@link resolveDshHome}; omission uses `$HSC_HOME`, then legacy `$DSH_HOME`, then the default home. */
  dshHome?: string | undefined
}

/**
 * Join path segments onto one category directory of the Harness home without
 * creating it. An owner passes its own directory name, normally its package
 * name without the `@deepseek-ai/dsh-` prefix, as the first segment.
 * @param location - category under the resolved home, or a category with an explicit home override.
 * @param segments - path segments appended to the category directory; an empty list returns the directory itself.
 * @returns the normalized absolute path.
 */
export function dshPath(location: DshHomeCategory | DshPathLocation, ...segments: string[]): string {
  const { category, dshHome } = typeof location === 'string' ? { category: location, dshHome: undefined } : location
  return join(resolveDshHome(dshHome), category, ...segments)
}

/**
 * Describe a resolved HSC home symbolically for user-facing display.
 *
 * It never returns an absolute machine path: the current default home is
 * labelled `~/.hsc`, a still-unmigrated legacy home `~/.dsh`, and any
 * configured home `$DSH_HOME`.
 * @param resolvedHome - the absolute path returned by {@link resolveDshHome}.
 * @returns the symbolic label for the resolved home.
 */
export function dshHomeDisplay(resolvedHome: string): string {
  if (resolvedHome === resolve(join(homedir(), HSC_HOME_DIR_NAME))) return DEFAULT_DSH_HOME_DISPLAY
  if (resolvedHome === resolve(join(homedir(), LEGACY_DSH_HOME_DIR_NAME))) return `~/${LEGACY_DSH_HOME_DIR_NAME}`
  return `$${DSH_HOME_ENV}`
}

/**
 * Describe a resolved shared agent configuration root symbolically for user-facing display.
 *
 * It never returns an absolute machine path: the default root is labelled
 * `~/.agents`, and any configured root is labelled `$DSH_AGENTS_HOME`.
 * @param resolvedHome - the absolute path returned by {@link resolveAgentsHome}.
 * @returns `~/.agents` for the default root, otherwise `$DSH_AGENTS_HOME`.
 */
export function agentsHomeDisplay(resolvedHome: string): string {
  return rootDisplay(resolvedHome, defaultAgentsHome(), DEFAULT_AGENTS_HOME_DISPLAY, AGENTS_HOME_ENV)
}
