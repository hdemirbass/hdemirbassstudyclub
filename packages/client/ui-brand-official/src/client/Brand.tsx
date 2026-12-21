import { PRODUCT_BADGE, PRODUCT_WORDMARK } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import css from './Brand.module.css'

/**
 * Render the product's study mark without upstream whale artwork.
 * @param props - Host-supplied mark presentation.
 * @returns the neutral study mark.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4v16" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

/**
 * Render the official name with the solid STUDYCLUB pill and no version badge.
 * @returns the product name wordmark.
 */
export function OfficialBrandName() {
  return (
    <span className={css.wordmark}>
      <span className={css.name}>{PRODUCT_WORDMARK}</span>
      <span className={css.badge}>{PRODUCT_BADGE}</span>
    </span>
  )
}
