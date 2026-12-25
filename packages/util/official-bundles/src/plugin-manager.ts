/** The package names the plugin manager protects, hides, orders, or marks experimental. */

/**
 * Plugin packages the manager or the Desktop product itself refuses to disable or remove; a bundle that contains one
 * is read-only as well. Removing a name drops only this `management-required` refusal; the manager's own entry,
 * installation-carried bundles, and unaddressable rows stay protected by their own rules.
 */
export const PROTECTED_PLUGINS: ReadonlySet<string> = new Set([
  '@hdemirbass/dsh-plugin-manager', '@hdemirbass/cordis-plugin-loader',
  '@hdemirbass/cordis-plugin-include', '@hdemirbass/dsh-api-gateway',
  '@hdemirbass/dsh-host-webserver', '@hdemirbass/dsh-client-modules',
  '@hdemirbass/dsh-client-ui-plugin-manager',
  '@hdemirbass/dsh-host-plugin-inventory', '@hdemirbass/dsh-typert-registry',
  '@hdemirbass/dsh-api-remotes', '@hdemirbass/dsh-api-remote-access',
  '@hdemirbass/cordis-plugin-timer', '@hdemirbass/dsh-client-connection',
  '@hdemirbass/dsh-host-frontend-static', '@hdemirbass/dsh-tools',
  '@hdemirbass/dsh-hmr',
  // Desktop-owned study features are shipped inside dsh-web-app, not installed
  // as optional bundles. Keep their rows read-only in the Plugins store; the
  // Desktop's final profile overlay enforces their enabled state at boot.
  '@hdemirbass/dsh-study-stage', '@hdemirbass/dsh-client-ui-study-stage',
  '@hdemirbass/dsh-voice-tutor', '@hdemirbass/dsh-exam-engine',
  '@hdemirbass/dsh-client-ui-exam-engine',
  '@hdemirbass/dsh-action-cards', '@hdemirbass/dsh-client-ui-action-cards',
])

/**
 * Built-in profile bundles, the standalone worktree tool, the Computer Use MCP profile
 * bundle, and the execution environment option, which have no plugin manager page, also
 * while enabled. Their Host availability and activation stay intact, so a deployment's
 * configuration still enables them.
 */
export const HIDDEN_BUNDLES: ReadonlySet<string> = new Set([
  '@hdemirbass/dsh-base',
  '@hdemirbass/dsh-web-app',
  '@hdemirbass/dsh-desktop-host',
  '@hdemirbass/dsh-headless',
  '@hdemirbass/dsh-sdk-app',
  '@hdemirbass/dsh-acp-app',
  '@hdemirbass/dsh-sdk-minimal',
  '@hdemirbass/dsh-experimental-tool-worktree',
  '@hdemirbass/dsh-cua-mcp',
  '@hdemirbass/dsh-client-ui-environment',
])

/** Bundles whose plugin manager cards and details require the Desktop renderer. */
export const DESKTOP_ONLY_BUNDLES: ReadonlySet<string> = new Set([
  '@hdemirbass/dsh-office-frame-forwarding-bundle',
])

/** Cloud-account voice experiments stay available on Web but are hidden from the standalone study Desktop. */
export const DESKTOP_HIDDEN_BUNDLES: ReadonlySet<string> = new Set([
  '@hdemirbass/dsh-experimental-voice-input-bundle',
  '@hdemirbass/dsh-read-aloud-bundle',
])

/**
 * The optional bundles the plugin manager's main and More lists rank first, in this order. {@link MORE_BUNDLES}, not
 * this list, decides whether a bundle appears on the main list.
 */
export const EXTENSION_BUNDLES: readonly string[] = [
  '@hdemirbass/dsh-experimental-voice-input-bundle',
  '@hdemirbass/dsh-read-aloud-bundle',
  '@hdemirbass/dsh-experimental-plugin-market-bundle',
  '@hdemirbass/dsh-experimental-auto-review',
]

/**
 * The optional bundles the plugin manager's main list leaves out until the profile enables them; its More list,
 * which includes every eligible bundle, ranks them last in this order.
 */
export const MORE_BUNDLES: readonly string[] = [
  '@hdemirbass/dsh-experimental-inspector-profile',
  '@hdemirbass/dsh-cua-bundle',
  '@hdemirbass/dsh-timeline',
  '@hdemirbass/dsh-experimental-terminal-bundle',
  '@hdemirbass/dsh-experimental-cot-translation-bundle',
  '@hdemirbass/dsh-experimental-session-search',
  '@hdemirbass/dsh-experimental-session-titles-bundle',
  '@hdemirbass/dsh-experimental-badge-skill-bundle',
  '@hdemirbass/dsh-experimental-ralph-bundle',
  '@hdemirbass/dsh-deepseek-chat-import',
  '@hdemirbass/dsh-office-frame-forwarding-bundle',
  '@hdemirbass/dsh-session-auto-resume',
  '@hdemirbass/dsh-subagent-codex',
  '@hdemirbass/dsh-subagent-claude-code',
]

/** Official bundles the plugin manager marks with the Experimental badge. */
export const EXPERIMENTAL_BUNDLES: ReadonlySet<string> = new Set([
  '@hdemirbass/dsh-cua-bundle',
  '@hdemirbass/dsh-cua-mcp',
  '@hdemirbass/dsh-timeline',
  '@hdemirbass/dsh-experimental-terminal-bundle',
  '@hdemirbass/dsh-experimental-voice-input-bundle',
  '@hdemirbass/dsh-read-aloud-bundle',
  '@hdemirbass/dsh-experimental-auto-review',
  '@hdemirbass/dsh-experimental-inspector-profile',
  '@hdemirbass/dsh-experimental-forge-bundle',
  '@hdemirbass/dsh-experimental-tool-worktree',
  '@hdemirbass/dsh-experimental-cot-translation-bundle',
  '@hdemirbass/dsh-experimental-session-search',
  '@hdemirbass/dsh-experimental-session-titles-bundle',
  '@hdemirbass/dsh-experimental-badge-skill-bundle',
  '@hdemirbass/dsh-experimental-ralph-bundle',
  '@hdemirbass/dsh-experimental-plugin-market-bundle',
  '@hdemirbass/dsh-experimental-liveshare',
  '@hdemirbass/dsh-deepseek-chat-import',
  '@hdemirbass/dsh-session-auto-resume',
  '@hdemirbass/dsh-client-ui-connectors',
  '@hdemirbass/dsh-client-ui-environment',
  '@hdemirbass/dsh-office-frame-forwarding-bundle',
])
