import { FishLogo, PRODUCT_BADGE, PRODUCT_WORDMARK } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import css from './Brand.module.css'

/**
 * Render the official mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the neutral study mark.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <FishLogo size={size} />
}

/**
 * Render the official name artwork without its independently slotted mark.
 * @returns the product name wordmark.
 */
export function OfficialBrandName() {
  return (
    <span className={css.wordmark}>
      <span>{PRODUCT_WORDMARK}</span>
      <span className={css.badge}>{PRODUCT_BADGE}</span>
    </span>
  )
}
