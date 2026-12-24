/** Flat monochrome spark marking the running Chat status. */
import css from './ChatView.module.css'

const SPARK_PATH = 'M8 1.8 L9.9 6.1 L14.2 8 L9.9 9.9 L8 14.2 L6.1 9.9 L1.8 8 L6.1 6.1 Z'

/**
 * Render the decorative running icon: one stroked spark in `currentColor`,
 * matching the secondary status-row tone with no artwork or animation asset.
 * @returns the aria-hidden icon seat holding the static SVG spark.
 */
export function RunningStatusIcon() {
  return (
    <span className={css.runningIcon} aria-hidden="true">
      <svg className={css.runningSpark} width="100%" height="100%" viewBox="0 0 16 16" fill="none">
        <path d={SPARK_PATH} stroke="currentColor" strokeWidth={1.1} strokeLinejoin="round" />
      </svg>
    </span>
  )
}
