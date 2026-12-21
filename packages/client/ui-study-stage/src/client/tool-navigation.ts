/** Handoff of a sidebar tool choice to the StudyTools tabs inside Study Stage. */

/** Tab id owned by StudyTools. */
export type StudyToolTabId = 'whiteboard' | 'graph' | 'reading'

/** Window event notifying an already-mounted StudyTools of a tab change. */
export const STUDY_TOOL_TAB_EVENT = 'dsh:study-tool-tab'

let pendingStudyToolTab: StudyToolTabId | undefined

/**
 * Record the tab StudyTools should show next, before Study Stage opens it.
 * @param tab - Tool tab to show when StudyTools mounts or next hears the event.
 */
export function requestStudyToolTab(tab: StudyToolTabId): void {
  pendingStudyToolTab = tab
}

/**
 * Read and clear the tab queued by a sidebar launcher.
 * @returns The queued tab, or undefined when Study Stage was opened without one.
 */
export function consumeStudyToolTab(): StudyToolTabId | undefined {
  const next = pendingStudyToolTab
  pendingStudyToolTab = undefined
  return next
}
