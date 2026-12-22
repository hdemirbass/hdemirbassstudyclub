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
      <path d="M3 13.5c4.7.2 7.7 2.1 9 5.1 1.3-3 4.3-4.9 9-5.1M4.2 9.5c4.1.4 7 2.2 7.8 5.2M19.8 9.5c-4.1.4-7 2.2-7.8 5.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 1.6l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9L12 1.6z" fill="currentColor" />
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
