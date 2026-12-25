/** The bundle package names the dsh installation selects, offers, installs on demand, or retires. */

/** Installation-owned defaults used when a shipped profile is first opened. */
export interface ProfileTemplate {
  /** Ordered bundle layer list. */
  bundles: readonly string[]
}

/** The shipped profile templates auto-initialized on first use, by name. */
export const PROFILE_TEMPLATES: Record<string, ProfileTemplate> = {
  acp: {
    bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-acp-app'],
  },
  web: {
    bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-web-app'],
  },
  headless: {
    bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-headless'],
  },
  sdk: {
    bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-sdk-app'],
  },
  'sdk-minimal': {
    bundles: ['@hdemirbass/dsh-sdk-minimal'],
  },
}

/**
 * Installation-owned bundle tuples that an earlier release wrote into a shipped profile; app-boot replaces an exact
 * match with the {@link PROFILE_TEMPLATES} entry of the same name and leaves every other list untouched.
 */
export const INSTALLATION_OWNED_PROFILE_TUPLES: Readonly<Record<string, readonly string[]>> = {
  headless: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-web-app', '@hdemirbass/dsh-headless'],
}

/** Bundles an earlier release shipped and the installation no longer carries; app-boot removes them from profiles. */
export const RETIRED_BUNDLES: ReadonlySet<string> = new Set([
  // The Web composition mounts Schedule itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.0-rc.2/schedule-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-experimental-schedule-bundle',
  '@hdemirbass/dsh-experimental-schedule-bundle',
  '@deepseek-ai/dsh-experimental-agent-team-profile',
  '@hdemirbass/dsh-experimental-agent-team-profile',
  // The Web composition mounts personalized recommendations itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.2-rc.5/personalized-recommendations-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-personalized-recommendations',
  '@hdemirbass/dsh-personalized-recommendations',
])

/** The bundle list a `dsh plugin` init uses for a name with no shipped template. */
export const DEFAULT_PROFILE_BUNDLES: readonly string[] = ['@hdemirbass/dsh-base']

/**
 * The bundles the dsh installation ships for a person to switch on: each a
 * runtime dependency of the installation that declares `dsh.bundle.patch`,
 * an `icon`, and `./locale/*.json` display metadata, selected by no shipped
 * template, and offered switched off by the plugin manager when listed
 * ([rationale](../../../../.agents/notes/implemented/process/2026-09-15-shipped-optional-bundles.md),
 * [admission](../../../../.agents/notes/implemented/architecture/2026-09-21-experimental-capabilities-as-optional-bundles.md)).
 */
export const OPTIONAL_BUNDLES: readonly string[] = [
  '@hdemirbass/dsh-cua-bundle',
  '@hdemirbass/dsh-cua-mcp',
  '@hdemirbass/dsh-timeline',
  '@hdemirbass/dsh-office-frame-forwarding-bundle',
  '@hdemirbass/dsh-experimental-session-search',
  '@hdemirbass/dsh-experimental-ralph-bundle',
  '@hdemirbass/dsh-experimental-terminal-bundle',
  '@hdemirbass/dsh-experimental-badge-skill-bundle',
  '@hdemirbass/dsh-experimental-session-titles-bundle',
  '@hdemirbass/dsh-experimental-voice-input-bundle',
  '@hdemirbass/dsh-read-aloud-bundle',
  '@hdemirbass/dsh-experimental-cot-translation-bundle',
  '@hdemirbass/dsh-experimental-auto-review',
  '@hdemirbass/dsh-experimental-inspector-profile',
  '@hdemirbass/dsh-experimental-liveshare',
  '@hdemirbass/dsh-experimental-plugin-market-bundle',
  '@hdemirbass/dsh-experimental-tool-worktree',
  '@hdemirbass/dsh-experimental-forge-bundle',
  '@hdemirbass/dsh-deepseek-chat-import',
  '@hdemirbass/dsh-session-auto-resume',
  '@hdemirbass/dsh-client-ui-connectors',
  '@hdemirbass/dsh-client-ui-environment',
]

/** Public DSH release members available through the ordinary on-demand bundle installer. */
export const ON_DEMAND_BUNDLES: readonly string[] = [
  '@hdemirbass/dsh-subagent-claude-code',
  '@hdemirbass/dsh-subagent-codex',
]

/**
 * The official connector bundles: public DSH release members published at the DSH version and installed separately.
 * The installation does not ship them, and the plugin manager does not list one until a profile installs it.
 * `OFFICIAL_CONNECTOR_CATALOG` embeds their metadata in this order.
 */
export const CONNECTOR_BUNDLES: readonly string[] = [
  '@hdemirbass/dsh-feishu',
  '@hdemirbass/dsh-wecom',
  '@hdemirbass/dsh-dingtalk',
  '@hdemirbass/dsh-tencent-meeting',
  '@hdemirbass/dsh-notion',
  '@hdemirbass/dsh-tencent-docs',
  '@hdemirbass/dsh-linear',
]
