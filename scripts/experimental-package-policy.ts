/** Experimental package identities, publication policy, and npm names. */

/**
 * Experimental packages whose npm names omit the experimental prefix, by directory. Every new experimental package
 * belongs here so that promotion keeps its name; isolation checks and plugin-record ownership recognize an unprefixed
 * experimental name only through this map.
 */
export const EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {
  'packages/experimental/environment-local': '@hdemirbass/dsh-environment-local',
  'packages/experimental/environment-ssh-config': '@hdemirbass/dsh-environment-ssh-config',
  'packages/experimental/environment': '@hdemirbass/dsh-environment',
  'packages/experimental/environment-ssh': '@hdemirbass/dsh-environment-ssh',
  'packages/experimental/tool-environment': '@hdemirbass/dsh-tool-environment',
  'packages/experimental/cua': '@hdemirbass/dsh-cua',
  'packages/experimental/cua-bundle': '@hdemirbass/dsh-cua-bundle',
  'packages/experimental/cua-macos': '@hdemirbass/dsh-cua-macos',
  'packages/experimental/cua-mcp': '@hdemirbass/dsh-cua-mcp',
  'packages/experimental/cua-windows': '@hdemirbass/dsh-cua-windows',
  'packages/experimental/timeline': '@hdemirbass/dsh-timeline',
  'packages/experimental/frame-forwarding': '@hdemirbass/dsh-frame-forwarding',
  'packages/experimental/client-ui-office-frame-forwarding': '@hdemirbass/dsh-client-ui-office-frame-forwarding',
  'packages/experimental/office-frame-forwarding-bundle': '@hdemirbass/dsh-office-frame-forwarding-bundle',
  'packages/experimental/tool-session-query': '@hdemirbass/dsh-tool-session-query',
  'packages/experimental/session-title-all-prompts-llm': '@hdemirbass/dsh-session-title-all-prompts-llm',
  'packages/experimental/tool-terminal': '@hdemirbass/dsh-tool-terminal',
  'packages/experimental/terminal-panel': '@hdemirbass/dsh-terminal-panel',
  'packages/experimental/tool-ralph': '@hdemirbass/dsh-tool-ralph',
  'packages/experimental/skill-badge': '@hdemirbass/dsh-skill-badge',
  'packages/experimental/hook-protocol': '@hdemirbass/dsh-hook-protocol',
  'packages/experimental/hooks-claude-code': '@hdemirbass/dsh-hooks-claude-code',
  'packages/experimental/hooks-codex': '@hdemirbass/dsh-hooks-codex',
  'packages/experimental/webhook': '@hdemirbass/dsh-webhook',
  'packages/experimental/webhook-github': '@hdemirbass/dsh-webhook-github',
  'packages/experimental/forge-gitlab': '@hdemirbass/dsh-forge-gitlab',
  'packages/experimental/deepseek-chat-import': '@hdemirbass/dsh-deepseek-chat-import',
  'packages/experimental/session-auto-resume': '@hdemirbass/dsh-session-auto-resume',
  'packages/experimental/im': '@hdemirbass/dsh-im',
  'packages/experimental/im-connector': '@hdemirbass/dsh-im-connector',
  'packages/experimental/im-connector-lark': '@hdemirbass/dsh-im-connector-lark',
  'packages/experimental/im-connector-qq': '@hdemirbass/dsh-im-connector-qq',
  'packages/experimental/client-ui-im-connector': '@hdemirbass/dsh-client-ui-im-connector',
  'packages/experimental/im-bundle': '@hdemirbass/dsh-im-bundle',
  'packages/experimental/im-session-commands': '@hdemirbass/dsh-im-session-commands',
  'packages/experimental/im-telegram-store': '@hdemirbass/dsh-im-telegram-store',
  'packages/experimental/speech-to-text-deepseek': '@hdemirbass/dsh-speech-to-text-deepseek',
  'packages/experimental/sandbox-policy-git': '@hdemirbass/dsh-sandbox-policy-git',
  'packages/experimental/client-ui-connectors': '@hdemirbass/dsh-client-ui-connectors',
  'packages/experimental/client-ui-environment': '@hdemirbass/dsh-client-ui-environment',
  'packages/experimental/text-to-speech': '@hdemirbass/dsh-text-to-speech',
  'packages/experimental/text-to-speech-deepseek': '@hdemirbass/dsh-text-to-speech-deepseek',
  'packages/experimental/read-aloud': '@hdemirbass/dsh-read-aloud',
  'packages/experimental/client-ui-read-aloud': '@hdemirbass/dsh-client-ui-read-aloud',
  'packages/experimental/read-aloud-bundle': '@hdemirbass/dsh-read-aloud-bundle',
  'packages/experimental/client-ui-sidechat': '@hdemirbass/dsh-client-ui-sidechat',
  'packages/experimental/llm-mock': '@hdemirbass/dsh-llm-mock',
} satisfies Record<`packages/experimental/${string}`, `@hdemirbass/dsh-${string}`>

/** Legacy npm namespace, allowed only in `LEGACY_PREFIXED_EXPERIMENTAL_PACKAGE_DIRECTORIES`. */
export const EXPERIMENTAL_PACKAGE_NAME_PREFIX = '@hdemirbass/dsh-experimental-'

/** Existing experimental packages that keep the legacy prefix until a rename; this list must not grow. */
export const LEGACY_PREFIXED_EXPERIMENTAL_PACKAGE_DIRECTORIES: readonly string[] = [
  'packages/experimental/api-speech-to-text',
  'packages/experimental/auto-review',
  'packages/experimental/badge-skill-bundle',
  'packages/experimental/browser-use-chrome-devtools-mcp',
  'packages/experimental/browser-use-playwright-mcp',
  'packages/experimental/browser-use-runtime',
  'packages/experimental/browser-use-stagehand-native',
  'packages/experimental/claude-code-mods',
  'packages/experimental/client-ui-claude-code-mods',
  'packages/experimental/client-ui-cot-translation',
  'packages/experimental/client-ui-forge',
  'packages/experimental/client-ui-stats',
  'packages/experimental/client-ui-voice-input',
  'packages/experimental/computer-use-cua-driver-mcp',
  'packages/experimental/computer-use-cua-driver-native',
  'packages/experimental/cot-translation-bundle',
  'packages/experimental/forge',
  'packages/experimental/forge-bundle',
  'packages/experimental/forge-github',
  'packages/experimental/forge-session',
  'packages/experimental/inspector',
  'packages/experimental/inspector-profile',
  'packages/experimental/liveshare',
  'packages/experimental/liveshare-protocol',
  'packages/experimental/plugin-market-bundle',
  'packages/experimental/ralph-bundle',
  'packages/experimental/session-inspector',
  'packages/experimental/session-search',
  'packages/experimental/session-titles-bundle',
  'packages/experimental/speech-to-text',
  'packages/experimental/speech-to-text-sensevoice',
  'packages/experimental/subagent-oar',
  'packages/experimental/terminal-bundle',
  'packages/experimental/tool-subagent-oar',
  'packages/experimental/tool-worktree',
  'packages/experimental/translator',
  'packages/experimental/voice-input-bundle',
  'packages/experimental/webworker-packer',
  'packages/experimental/webworker-runtime',
  'packages/experimental/worktree',
]
const unprefixedNames = new Set(Object.values(EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS))

/**
 * Identify an experimental npm package independently of its installed directory.
 * @param name - complete npm package name, without a version or subpath.
 * @returns Whether the name uses the legacy prefix or appears in `EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS`.
 */
export function isExperimentalPackageName(name: string): boolean {
  return name.startsWith(EXPERIMENTAL_PACKAGE_NAME_PREFIX) || unprefixedNames.has(name)
}

/**
 * Find experimental identities in module ids, paths, subpaths, or npm alias specifications.
 * @param reference - package reference or bundler/runtime module identifier.
 * @returns Whether a delimited package name identifies an experimental capability.
 */
export function hasExperimentalPackageReference(reference: string): boolean {
  const normalized = reference.replaceAll('\\', '/')
  return [...normalized.matchAll(/(?:^|[/:\u0000])(@deepseek-ai\/[^/@?#:\s]+)(?=$|[/@?#:])/g)]
    .some(([, name]) => name !== undefined && isExperimentalPackageName(name))
}

/**
 * Derive the package-owned plugin record namespace without changing persisted names.
 * @param name - complete experimental npm package name.
 * @returns Capability suffix, or undefined for a non-experimental name.
 */
export function experimentalPackageRecordNamespace(name: string): string | undefined {
  if (!isExperimentalPackageName(name)) return undefined
  return name.slice(name.startsWith(EXPERIMENTAL_PACKAGE_NAME_PREFIX) ? EXPERIMENTAL_PACKAGE_NAME_PREFIX.length : '@hdemirbass/dsh-'.length)
}

/** Experimental packages excluded from public releases and npm baselines. */
export const PRIVATE_EXPERIMENTAL_PACKAGE_DIRECTORIES: readonly string[] = []

/**
 * Whether an experimental package publishes under the default-public policy.
 * @param directory - repository-relative package directory.
 * @param privateDirectories - experimental directories excluded from publication.
 * @returns Whether the package publishes with the dsh family.
 */
export function isPublicExperimentalPackageDirectory(
  directory: string,
  privateDirectories: readonly string[] = PRIVATE_EXPERIMENTAL_PACKAGE_DIRECTORIES,
): boolean {
  return /^packages\/experimental\/[^/]+$/.test(directory)
    && !privateDirectories.includes(directory)
}
