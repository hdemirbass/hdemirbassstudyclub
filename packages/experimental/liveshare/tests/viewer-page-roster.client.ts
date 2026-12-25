/**
 * Test-only client roster of the assembled viewer page.
 *
 * A served viewer page is the owner's own Web shell with the owner's client plugins; this roster is the
 * subset the viewer page specs need: the wire plugin, the Gateway, remote access, the Session/Workspace controllers,
 * Session status, the menu service, presentation plugins, and the Liveshare `./client` face, which mounts the viewer
 * surfaces when the carrier names a share. Every row is the package's own `/client` face registered as a module-table
 * factory. It must be imported only after {@link prepareViewerRemoteFaces} answered the generated
 * `/remote` faces these plugins import.
 *
 * @module @hdemirbass/dsh-experimental-liveshare/tests/viewer-page-roster
 */

import * as apiGateway from '@hdemirbass/dsh-api-gateway/client'
import * as apiRemoteAccess from '@hdemirbass/dsh-api-remote-access/client'
import * as apiRemotes from '@hdemirbass/dsh-api-remotes/client'
import * as apiSessionController from '@hdemirbass/dsh-api-session-controller/client'
import * as apiWorkspaceController from '@hdemirbass/dsh-api-workspace-controller/client'
import * as clientConnection from '@hdemirbass/dsh-client-connection/client'
import * as clientFileUpload from '@hdemirbass/dsh-client-file-upload/client'
import * as clientLocale from '@hdemirbass/dsh-client-locale/client'
import * as clientModules from '@hdemirbass/dsh-client-modules/client'
import * as clientResources from '@hdemirbass/dsh-client-resources/client'
import * as clientShortcuts from '@hdemirbass/dsh-client-shortcuts/client'
import * as uiAttachment from '@hdemirbass/dsh-client-ui-attachment/client'
import * as uiChat from '@hdemirbass/dsh-client-ui-chat/client'
import * as uiContextMenu from '@hdemirbass/dsh-client-ui-context-menu/client'
import * as uiConversation from '@hdemirbass/dsh-client-ui-conversation/client'
import * as uiDeliverables from '@hdemirbass/dsh-client-ui-deliverables/client'
import * as uiFileDrag from '@hdemirbass/dsh-client-ui-file-drag/client'
import * as uiLayout from '@hdemirbass/dsh-client-ui-layout/client'
import * as uiRenderer from '@hdemirbass/dsh-client-ui-renderer/client'
import * as uiResponsive from '@hdemirbass/dsh-client-ui-responsive/client'
import * as uiSession from '@hdemirbass/dsh-client-ui-session/client'
import * as uiSessionStatus from '@hdemirbass/dsh-client-ui-session-status/client'
import * as uiSettings from '@hdemirbass/dsh-client-ui-settings/client'
import * as uiSidebar from '@hdemirbass/dsh-client-ui-sidebar/client'
import * as uiSidebarRight from '@hdemirbass/dsh-client-ui-sidebar-right/client'
import * as uiTheme from '@hdemirbass/dsh-client-ui-theme/client'
import * as uiTool from '@hdemirbass/dsh-client-ui-tool/client'
import * as uiTrajectory from '@hdemirbass/dsh-client-ui-trajectory/client'
import * as uiWorkspace from '@hdemirbass/dsh-client-ui-workspace/client'
import * as typertRegistry from '@hdemirbass/dsh-typert-registry/client'
import * as liveshare from '../src/client/index.ts'

/** One module-table row: the entry id the Loader creates, and that plugin's client exports. */
export interface ViewerPageRosterRow {
  readonly id: string
  readonly exports: Readonly<Record<string, unknown>>
}

/** Entry id of the module-system bootstrap whose exports the facade hands to the module system. */
export const VIEWER_PAGE_BOOTSTRAP_ID = '@hdemirbass/dsh-client-modules'

/** The viewer page roster; Cordis composes these entries by service injection, so order is irrelevant. */
export const VIEWER_PAGE_ROSTER: readonly ViewerPageRosterRow[] = [
  { id: '@hdemirbass/dsh-typert-registry', exports: typertRegistry },
  { id: '@hdemirbass/dsh-experimental-liveshare', exports: liveshare },
  { id: VIEWER_PAGE_BOOTSTRAP_ID, exports: clientModules },
  { id: '@hdemirbass/dsh-client-connection', exports: clientConnection },
  { id: '@hdemirbass/dsh-api-gateway', exports: apiGateway },
  { id: '@hdemirbass/dsh-api-remote-access', exports: apiRemoteAccess },
  { id: '@hdemirbass/dsh-api-remotes', exports: apiRemotes },
  { id: '@hdemirbass/dsh-api-session-controller', exports: apiSessionController },
  { id: '@hdemirbass/dsh-api-workspace-controller', exports: apiWorkspaceController },
  { id: '@hdemirbass/dsh-client-file-upload', exports: clientFileUpload },
  { id: '@hdemirbass/dsh-client-locale', exports: clientLocale },
  { id: '@hdemirbass/dsh-client-resources', exports: clientResources },
  { id: '@hdemirbass/dsh-client-shortcuts', exports: clientShortcuts },
  { id: '@hdemirbass/dsh-client-ui-renderer', exports: uiRenderer },
  { id: '@hdemirbass/dsh-client-ui-theme', exports: uiTheme },
  { id: '@hdemirbass/dsh-client-ui-settings', exports: uiSettings },
  { id: '@hdemirbass/dsh-client-ui-layout', exports: uiLayout },
  { id: '@hdemirbass/dsh-client-ui-responsive', exports: uiResponsive },
  { id: '@hdemirbass/dsh-client-ui-session', exports: uiSession },
  { id: '@hdemirbass/dsh-client-ui-session-status', exports: uiSessionStatus },
  { id: '@hdemirbass/dsh-client-ui-sidebar', exports: uiSidebar },
  { id: '@hdemirbass/dsh-client-ui-conversation', exports: uiConversation },
  { id: '@hdemirbass/dsh-client-ui-chat', exports: uiChat },
  { id: '@hdemirbass/dsh-client-ui-context-menu', exports: uiContextMenu },
  { id: '@hdemirbass/dsh-client-ui-tool', exports: uiTool },
  { id: '@hdemirbass/dsh-client-ui-attachment', exports: uiAttachment },
  { id: '@hdemirbass/dsh-client-ui-file-drag', exports: uiFileDrag },
  { id: '@hdemirbass/dsh-client-ui-sidebar-right', exports: uiSidebarRight },
  { id: '@hdemirbass/dsh-client-ui-trajectory', exports: uiTrajectory },
  { id: '@hdemirbass/dsh-client-ui-deliverables', exports: uiDeliverables },
  { id: '@hdemirbass/dsh-client-ui-workspace', exports: uiWorkspace },
]
