/** Platform-neutral assembly of generated Host Remote contributions. */

import type { Context } from '@hdemirbass/cordis'
import productAnalyticsRemote from '@hdemirbass/dsh-client-product-analytics/remote'
export type {} from '@hdemirbass/dsh-client-product-analytics/remote'
import agentPresetsRemote from '@hdemirbass/dsh-agent-preset-registry/remote'
import userQuestionsRemote from '@hdemirbass/dsh-user-questions/remote'
import commandsRemote from '@hdemirbass/dsh-commands/remote'
import agentTeamsRemote from '@hdemirbass/dsh-agent-team/remote'
export type {} from '@hdemirbass/dsh-agent-team/remote'
import accountRemote from '@hdemirbass/dsh-deepseek-account/remote'
import settingsControllerRemote from '@hdemirbass/dsh-api-settings-controller/remote'
import officeKitRemote from '@hdemirbass/dsh-office-kit/remote'
import goalsRemote from '@hdemirbass/dsh-goal/remote'
import scheduleRemote from '@hdemirbass/dsh-schedule/remote'
import llmRemote from '@hdemirbass/dsh-llm/remote'
import dynamicRemote from '@hdemirbass/dsh-cordis-host-runner/remote'
import pluginManagerRemote from '@hdemirbass/dsh-plugin-manager/remote'
import mcpManagerRemote from '@hdemirbass/dsh-mcp-manager/remote'
import toolResultsRemote from '@hdemirbass/dsh-client-ui-trajectory/remote'
import pluginRegistryProbeRemote from '@hdemirbass/dsh-client-ui-plugin-manager/remote'
import connectorAccountsRemote from '@hdemirbass/dsh-client-ui-connector-account/remote'
import pluginMarketRemote from '@hdemirbass/dsh-plugin-market/remote'
import actionCardsRemote from '@hdemirbass/dsh-action-cards/remote'
import pluginRecommendationsRemote from '@hdemirbass/dsh-plugin-recommendations/remote'
import pluginInventoryRemote from '@hdemirbass/dsh-host-plugin-inventory/remote'
import messageFeedbackRemote from '@hdemirbass/dsh-message-feedback/remote'
import permissionPresetsRemote from '@hdemirbass/dsh-permission-presets/remote'
import sessionFeedbackRemote from '@hdemirbass/dsh-command-feedback/remote'
import fileUploadsRemote from '@hdemirbass/dsh-client-file-upload/remote'
import fileReferencesRemote from '@hdemirbass/dsh-file-reference/remote'
import sessionReferencesRemote from '@hdemirbass/dsh-session-reference/remote'
import subagentsRemote from '@hdemirbass/dsh-subagent/remote'
import sessionStatusRemote from '@hdemirbass/dsh-client-ui-session-status/remote'
export type {} from '@hdemirbass/dsh-client-ui-session-status/remote'
import sessionRemote from '@hdemirbass/dsh-api-session-controller/remote'
import jobRemote from '@hdemirbass/dsh-api-job-controller/remote'
import workspaceRemote from '@hdemirbass/dsh-api-workspace-controller/remote'
import terminalRemote from '@hdemirbass/dsh-api-terminal-controller/remote'
import workspaceFilesRemote from '@hdemirbass/dsh-api-workspace-files/remote'
import webRemote from '@hdemirbass/dsh-web/remote'
import examEngineRemote from '@hdemirbass/dsh-exam-engine/remote'
export type {} from '@hdemirbass/dsh-exam-engine/remote'
import type { ClientRemote } from '@hdemirbass/dsh-api-gateway/client'

export type { ClientRemote } from '@hdemirbass/dsh-api-gateway/client'
export type {
  BundleDetail, BundleInfo, BundleRowInfo, ChangeResult, IncompatiblePlugin, InspectOptions, InstallBundleOptions, InstallSpecKind,
  ManagementError, PackageResult,
  PluginChange, PluginEntryId, PluginInfo, PluginInspectProblem, PluginInstallCancellation, PluginInstallFailureKind,
  PluginInstallLogChunk, PluginInstallProgress, PluginInstallRequestId, PluginRegistries, PluginSpecInspection,
  PluginUpdateProgress, PluginUpdateResult, PluginUpdateStep, PluginVersion, PluginVersionList, RegistryAttempt,
  ReadOnlyReason, Registry, RestartReason,
} from '@hdemirbass/dsh-plugin-manager/types'
export type { McpManagedServerStatus, McpManagedServerView } from '@hdemirbass/dsh-mcp-manager/types'
export type {} from '@hdemirbass/dsh-plugin-manager/remote'
export type {} from '@hdemirbass/dsh-mcp-manager/remote'
export type {} from '@hdemirbass/dsh-client-ui-plugin-manager/remote'
export type {} from '@hdemirbass/dsh-client-ui-connector-account/remote'
export type {} from '@hdemirbass/dsh-client-ui-trajectory/remote'
export type {} from '@hdemirbass/dsh-plugin-market/remote'
export type {} from '@hdemirbass/dsh-action-cards/remote'
export type {} from '@hdemirbass/dsh-plugin-recommendations/remote'
export type {
  MarketCompatibility, MarketIndexSummary, MarketInstallation, MarketInstallationStatus, MarketListingEntry, MarketListingVersion,
  MarketQuery, MarketSearchResult, MarketSort, PluginDetail, PluginDetailDocumentId, PluginDetailOrigin,
} from '@hdemirbass/dsh-plugin-market/types'
export type { PluginInventorySnapshot } from '@hdemirbass/dsh-host-plugin-inventory/types'
export type {} from '@hdemirbass/dsh-agent-preset-registry/remote'
export type {} from '@hdemirbass/dsh-user-questions/remote'
export type {} from '@hdemirbass/dsh-commands/remote'
export type {} from '@hdemirbass/dsh-web/remote'
export type {} from '@hdemirbass/dsh-api-settings-controller/remote'
export type {} from '@hdemirbass/dsh-deepseek-account/remote'
export type {} from '@hdemirbass/dsh-goal/remote'
export type {} from '@hdemirbass/dsh-schedule/remote'
export type {} from '@hdemirbass/dsh-office-kit/remote'
export type {} from '@hdemirbass/dsh-llm/remote'
export type {} from '@hdemirbass/dsh-host-plugin-inventory/remote'
export type {} from '@hdemirbass/dsh-message-feedback/remote'
export type {} from '@hdemirbass/dsh-permission-presets/remote'
export type {} from '@hdemirbass/dsh-command-feedback/remote'
export type {} from '@hdemirbass/dsh-client-file-upload/remote'
export type {} from '@hdemirbass/dsh-file-reference/remote'
export type {} from '@hdemirbass/dsh-session-reference/remote'
export type {} from '@hdemirbass/dsh-subagent/remote'
export type * from '@hdemirbass/dsh-subagent/client'
export type {} from '@hdemirbass/dsh-api-session-controller/remote'
export type * from '@hdemirbass/dsh-api-session-controller/types'
export type {} from '@hdemirbass/dsh-api-job-controller/remote'
export type * from '@hdemirbass/dsh-api-job-controller/types'
export type {} from '@hdemirbass/dsh-api-workspace-controller/remote'
export type * from '@hdemirbass/dsh-api-workspace-controller/types'
export type {} from '@hdemirbass/dsh-api-workspace-files/remote'
export type * from '@hdemirbass/dsh-api-workspace-files/types'
export type {} from '@hdemirbass/dsh-api-terminal-controller/remote'
export type * from '@hdemirbass/dsh-api-terminal-controller/types'
// The forwarded-event allowlist's selection seat: without it in the consumer's
// compilation face `TypertRemoteEvent` is `never` and every `$on` call fails.
export type { ApiRemoteForwardedEvent } from '../types.ts'
// The owner packages' client-safe `./types` exports supply the `Events`
// signatures `$on` hands to a listener, so a consumer reads the very
// declaration the Host emits rather than a flattened restatement of it.
export type {} from '@hdemirbass/dsh-commands/types'
export type {} from '@hdemirbass/dsh-web/types'
export type {} from '@hdemirbass/dsh-cordis-host-runner/types'
export type {} from '@hdemirbass/dsh-credentials/types'
export type {} from '@hdemirbass/dsh-llm/types'
export type {} from '@hdemirbass/dsh-agent-preset-registry/types'
export type {} from '@hdemirbass/dsh-permission-presets/types'
export type {} from '@hdemirbass/dsh-settings/types'
export type {} from '@hdemirbass/dsh-user-approval/types'
export type {} from '@hdemirbass/dsh-user-questions/types'
export type {} from '@hdemirbass/dsh-api-session-controller/types'

/**
 * The carrier's Client-facing types, re-exported so a business package names one
 * assembly package instead of both this facade and the Connection plugin. Type-only:
 * the carrier's runtime values stay behind their own module edge.
 */
export type {
  ConnectionHandle, ConnectionSinks, ContentBlock,
  MessageId,
  RpcId, RpcRequest, RpcResponse, RpcResult, SessionId,
  StreamChunk,
} from '@hdemirbass/dsh-client-connection/client'
export type {} from '@hdemirbass/dsh-api-gateway/client'
export type {} from '@hdemirbass/dsh-cordis-host-runner/remote'

// The payload vocabulary of the selected namespaces, re-exported so a Client
// contribution can name what it sends and receives without importing a Host
// package: this assembly is the one place both planes legitimately meet.
export type {
  ApprovalRequestId,
  CordisHalfState,
  CordisDynamicPackageId,
  CordisDynamicPluginId,
  CordisDynamicPluginRunId,
  CordisDynamicRunMode,
  CordisInspectMethodManifest,
  CordisInspectPlatform,
  CordisInspectProviderManifest,
  CordisInspectProviderView,
  CordisInspectQueryRequest,
  CordisInspectQueryResolution,
  CordisInspectQueryResolved,
  CordisInspectRequestId,
  CordisInspectResolveAck,
  CordisRunDiagnostic,
  CordisRunStatus,
  DynamicCordisClientSource,
  DynamicCordisHostHalfResult,
  DynamicCordisInventoryRow,
  DynamicCordisInvokeResult,
  DynamicCordisPackage,
  DynamicCordisRequestResolved,
  DynamicCordisResolveAck,
  DynamicCordisRetracted,
  DynamicCordisRunRequest,
  DynamicCordisRunResolution,
  DynamicCordisRunAttempt,
  DynamicCordisRunResponse,
  DynamicCordisStopResponse,
  DynamicCordisUndefineReceipt,
  RequestRunOutcome,
} from '@hdemirbass/dsh-cordis-host-runner/types'
// Credential state vocabulary for the credentials namespace (values never ride it).
export type { CredentialInfo } from '@hdemirbass/dsh-credentials/types'
// Redacted namespace vocabulary for the settings namespace (secrets never ride
// it). It travels with its seam, whose `./types` the Client face already reads.
export type {
  SettingsDescribeValue, SettingsNamespaceView, SettingsPathOpView, SettingsSecretView,
} from '@hdemirbass/dsh-settings/types'
// Provider registry and discovery vocabulary for the llm namespace.
export type {
  LlmConfigurableProvider, LlmDiscoveredModel,
  LlmModelDiscoveryRequest, LlmNativeAuth, LlmProviderInfo,
} from '@hdemirbass/dsh-llm/types'
// Reference-discovery result vocabulary for the fileReferences and
// sessionReferenceResolver namespaces.
export type { FileReferenceCandidate } from '@hdemirbass/dsh-file-reference/types'
export type { SessionReferenceMentionCandidate } from '@hdemirbass/dsh-session-reference/types'

// The Remote failure vocabulary, re-exported so business packages keep naming
// this assembly alone. Types only: a value export would make spec imports load
// this module's owner /remote artifacts; specs take RemoteError from
// dsh-client-test-runtime instead.
export type {
  RemoteErrorCode, RemoteErrorDetailsMap, RemoteFailure, RemoteResult,
} from '@hdemirbass/dsh-typert-protocol'
export type { RemoteHostFacts } from '@hdemirbass/dsh-api-gateway/client'

declare module '@hdemirbass/cordis' {
  interface Context {
    /** Generated Remote namespaces selected by this Client assembly. */
    remote: ClientRemote
  }
}

/** Required service: the typed Client Remote contribution mount. */
export const inject = ['remote']

/**
 * Mount the Host capabilities explicitly selected for this Client assembly.
 * @param ctx - Client Cordis root carrying the typed API service.
 * @returns disposer after every selected Remote namespace is ready.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    for (const contribution of [
      productAnalyticsRemote, agentPresetsRemote, commandsRemote, agentTeamsRemote, settingsControllerRemote, accountRemote,
      goalsRemote, llmRemote, dynamicRemote, scheduleRemote,
      pluginInventoryRemote, pluginManagerRemote, mcpManagerRemote, pluginMarketRemote, pluginRegistryProbeRemote,
      connectorAccountsRemote,
      toolResultsRemote,
      messageFeedbackRemote, sessionFeedbackRemote,
      fileUploadsRemote, fileReferencesRemote, sessionReferencesRemote,
      permissionPresetsRemote, subagentsRemote, sessionRemote, sessionStatusRemote, jobRemote,
      workspaceRemote, workspaceFilesRemote, terminalRemote,
      officeKitRemote, userQuestionsRemote, webRemote, actionCardsRemote, pluginRecommendationsRemote, examEngineRemote,
    ]) {
      disposers.push(await ctx.remote.$mount(contribution))
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) await dispose()
    throw error
  }
  // Unwound in reverse mount order, so a namespace never outlives one mounted
  // after it.
  return async () => {
    for (const dispose of disposers.reverse()) await dispose()
  }
}
