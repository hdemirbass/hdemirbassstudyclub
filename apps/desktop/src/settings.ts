/** Startup policy for optional Electron shell preferences, independent of the Host. */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DesktopSettingsFile, type DesktopUpdatePreferences } from './settings-file.ts'
import { STUDY_WORKSPACE_FOLDER } from './product.ts'

/** Resolved popup preference and global model-filesystem root. */
export interface DesktopSettings {
  readonly updates: Pick<DesktopUpdatePreferences, 'allowTestAuthPopupWindow'>
  /** Persisted absolute root, or the default Study Workspace root when none is configured. */
  readonly workspaceRoot: string
  /** Settings-file issue that caused the safe launch-time root to be used. */
  readonly workspaceRootProblem?: 'read' | 'invalid'
  /** Opt-in AI local shell access. Defaults OFF; an absent or invalid value stays OFF (fail-closed). */
  readonly aiLocalShellEnabled: boolean
}

/** Host environment variable that carries the AI local shell opt-in to the Host loader. */
export const AI_LOCAL_SHELL_ENV_VAR = 'DSH_AI_LOCAL_SHELL'

/** Preferred HSC alias of {@link AI_LOCAL_SHELL_ENV_VAR}; the Host accepts either, HSC first. */
export const HSC_AI_LOCAL_SHELL_ENV_VAR = 'HSC_AI_LOCAL_SHELL'

/**
 * Resolve AI local shell enablement for a Host launch.
 * The persisted Settings choice wins the default; an explicit
 * `HSC_AI_LOCAL_SHELL=1` (or legacy `DSH_AI_LOCAL_SHELL=1`) launch environment
 * is the only other opt-in. Everything else is OFF.
 * @param persisted - the persisted Settings toggle value (false when absent or invalid)
 * @param envValue - the launch environment's shell opt-in value (HSC alias taken first), when present
 * @returns whether AI shell tools may mount in the Host
 */
export function resolveAiLocalShellEnabled(persisted: boolean, envValue: string | undefined): boolean {
  return persisted === true || envValue === '1'
}

/**
 * Project the resolved opt-in onto a Host environment copy.
 * @param env - base Host environment (login-shell environment)
 * @param enabled - resolved opt-in from {@link resolveAiLocalShellEnabled}
 * @returns a copy with the opt-in variables set to `1` when enabled, or removed when disabled
 */
export function applyAiLocalShellEnvironment(env: NodeJS.ProcessEnv, enabled: boolean): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env }
  if (enabled) {
    next[AI_LOCAL_SHELL_ENV_VAR] = '1'
    next[HSC_AI_LOCAL_SHELL_ENV_VAR] = '1'
  } else {
    delete next[AI_LOCAL_SHELL_ENV_VAR]
    delete next[HSC_AI_LOCAL_SHELL_ENV_VAR]
  }
  return next
}

/** Absolute Study Workspace root under the user's Documents directory when nothing is configured. */
export function defaultDesktopWorkspaceRoot(): string {
  return join(homedir(), 'Documents', STUDY_WORKSPACE_FOLDER)
}

/**
 * Initialize the shared document explicitly, then resolve independent preferences.
 * When no root is saved, the default Study Workspace root is used and recorded on first launch;
 * an explicit environment override or caller root still wins for development and tests.
 * @param userData - Electron userData, independent of DSH_HOME.
 * @param fallbackWorkspaceRoot - root used when the settings file has no valid root.
 * @returns Validated popup preference and a fail-closed model-filesystem root.
 */
export async function readDesktopSettings(
  userData: string,
  fallbackWorkspaceRoot?: string,
): Promise<DesktopSettings> {
  const effectiveRoot = fallbackWorkspaceRoot ?? process.env.DSH_DESKTOP_WORKSPACE_ROOT ?? defaultDesktopWorkspaceRoot()
  const file = new DesktopSettingsFile(userData)
  // Only an explicit product root is persisted on first launch; tests and callers that
  // merely read settings keep their existing document shape.
  const result = await file.initialize(fallbackWorkspaceRoot === undefined ? undefined : effectiveRoot)
  const preference = result.kind === 'ready' ? result.fields.allowTestAuthPopupWindow : undefined
  let workspaceRoot = effectiveRoot
  let workspaceRootProblem: DesktopSettings['workspaceRootProblem']
  if (result.kind === 'ready') {
    const root = result.fields.workspaceRoot
    if (root.kind === 'valid') workspaceRoot = root.value
    else if (root.kind === 'invalid') {
      workspaceRootProblem = 'invalid'
      logSettingsProblem(file, root.error)
    }
  } else if (result.kind === 'error') {
    workspaceRootProblem = result.error.problem.kind === 'read' ? 'read' : 'invalid'
    logSettingsProblem(file, result.error)
  }
  const aiShell = result.kind === 'ready' ? result.fields.aiLocalShellEnabled : undefined
  const aiLocalShellEnabled = aiShell?.kind === 'valid' ? aiShell.value : false
  if (aiShell?.kind === 'invalid') logSettingsProblem(file, aiShell.error)
  if (preference?.kind === 'valid') {
    return {
      updates: { allowTestAuthPopupWindow: preference.value },
      workspaceRoot,
      aiLocalShellEnabled,
      ...workspaceRootProblem === undefined ? {} : { workspaceRootProblem },
    }
  }
  const error = result.kind === 'error' ? result.error : preference?.kind === 'invalid' ? preference.error : undefined
  if (error !== undefined) logSettingsProblem(file, error)
  return {
    updates: { allowTestAuthPopupWindow: false },
    workspaceRoot,
    aiLocalShellEnabled,
    ...workspaceRootProblem === undefined ? {} : { workspaceRootProblem },
  }
}

function logSettingsProblem(file: DesktopSettingsFile, error: Error): void {
  try {
    console.warn(`desktop settings: ${file.path}: using safe defaults for the affected setting`, error)
  } catch (_logError) {
    // Optional shell settings remain disabled when diagnostic output is unavailable.
  }
}
