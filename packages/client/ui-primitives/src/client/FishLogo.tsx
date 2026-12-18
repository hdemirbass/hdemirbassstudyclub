import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link STUDY_MARK_PATH} (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 23.16, height: 17.04 }

/**
 * A neutral open-book / study mark, exported for consumers that compose their
 * own svg around the same geometry. The product ships no third-party logo art.
 */
export const FISH_LOGO_PATH = 'M11.58 2.2C8.9 0.72 5.5 0.35 1.2 0.9v11.1c4.3-0.55 7.7-0.18 10.38 1.3v-11.1Zm0 0c2.68-1.48 6.08-1.85 10.38-1.3v11.1c-4.3-0.55-7.7-0.18-10.38 1.3v-11.1Zm-1.1 3.1c-2-1-4.3-1.3-6.9-1.05v1.5c2.6-0.25 4.9 0.05 6.9 1.05V5.3Zm0 3.3c-2-1-4.3-1.3-6.9-1.05v1.5c2.6-0.25 4.9 0.05 6.9 1.05V8.6Zm2.2-3.3c2-1 4.3-1.3 6.9-1.05v1.5c-2.6-0.25-4.9 0.05-6.9 1.05V5.3Zm0 3.3c2-1 4.3-1.3 6.9-1.05v1.5c-2.6-0.25-4.9 0.05-6.9 1.05V8.6Z'

/**
 * Render the study mark.
 * @param props.size - width in px (default 24; height keeps the 23.16:17.04 ratio).
 * @param props.className - extra class for layout placement.
 * @returns the mark svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={(size * FISH_LOGO_VIEWBOX.height) / FISH_LOGO_VIEWBOX.width}
      className={className}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <path d={FISH_LOGO_PATH} fill="currentColor" />
    </svg>
  )
}
