/** General Settings toggle for developer-facing technical details. */

import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PerformanceUsageMode } from '../../chat-settings.ts'
import type { PerformanceUsageInjected } from '../contract/slots.ts'
import { TechnicalDetailsRow } from './TechnicalDetailsRow.tsx'

/** Registration-side performance and usage preference face. */
export interface PerformanceUsageRowInjected extends PerformanceUsageInjected {
  /** Change whether technical details are shown. */
  setPerformanceUsage: (mode: PerformanceUsageMode) => void
}

/** Full Settings-row props. */
export type PerformanceUsageRowProps =
  PropsRuntime<'settings.general.group.display.item'>
  & PropsLocale<'chat'>
  & InjectFace<PerformanceUsageRowInjected>

/** Render the unified technical-detail switch. */
export function PerformanceUsageRow({ usePerformanceUsage, setPerformanceUsage, t }: PerformanceUsageRowProps) {
  const mode = usePerformanceUsage(value => value)
  return <TechnicalDetailsRow
    title={t('settings.performance.title')}
    description={t('settings.performance.description')}
    control={<Switch checked={mode !== 'off'} label={t('settings.performance.title')}
      onChange={checked => { setPerformanceUsage(checked ? 'detailed' : 'off') }} />}
  />
}
