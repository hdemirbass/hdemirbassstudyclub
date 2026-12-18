import type { IconProps } from './icons/props.ts'
import { FISH_LOGO_PATH } from './FishLogo.tsx'

/** Display options for the product wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading study mark; defaults to true. */
  includeMark?: boolean | undefined
}

/** Product name shown by the neutral wordmark. */
export const PRODUCT_WORDMARK = 'hdemirbass'

/** Product badge text shown immediately after the wordmark. */
export const PRODUCT_BADGE = 'STUDYCLUB'

/**
 * Render the single-line product wordmark and its high-contrast solid badge.
 * @param props.size - height in px (default 24; width follows the artwork).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading study-book mark.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  const width = includeMark ? 182 : 156
  const offset = includeMark ? 26 : 28
  const badgeX = 94
  return (
    <svg
      width={(size * width) / 24}
      height={size}
      className={className}
      viewBox={includeMark ? '0 0 182 24' : '26 0 156 24'}
      fill="none"
      aria-hidden="true"
    >
      {includeMark && <path d={FISH_LOGO_PATH} transform="translate(1 4) scale(.78)" fill="currentColor" />}
      <text
        x={offset}
        y="16"
        fontSize="11.5"
        fontWeight="600"
        letterSpacing="-0.25"
        fontFamily="system-ui, -apple-system, sans-serif"
        fill="currentColor"
      >
        {PRODUCT_WORDMARK}
      </text>
      <rect x={badgeX} y="5" width="62" height="14" rx="5" fill="#ffffff" />
      <text
        x={badgeX + 31}
        y="14.5"
        textAnchor="middle"
        fontSize="6.1"
        fontWeight="750"
        letterSpacing="0.35"
        fontFamily="system-ui, -apple-system, sans-serif"
        fill="#000000"
      >
        {PRODUCT_BADGE}
      </text>
    </svg>
  )
}
