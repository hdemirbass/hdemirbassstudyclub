/** General Settings control for the opt-in AI local shell preference (default OFF). */
import { useCallback, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './AiLocalShellRow.module.css'

/** Accepted setting and ordered mutation supplied by the settings owner. */
export interface AiLocalShellRowInjected {
  hooks: { aiLocalShell: ObservableSnapshot<boolean> }
  setEnabled(enabled: boolean): Promise<void>
}

/**
 * Render the AI local shell access toggle. The persisted choice is applied by
 * the Desktop shell to the next Host launch; the hint copy says so because
 * Host plugin rows load once at startup.
 * @param props - accepted preference, writer and localized copy.
 * @returns the General Settings row.
 */
export function AiLocalShellRow({ useAiLocalShell, setEnabled, t }:
  PropsRuntime<'settings.general.group.display.item'> & PropsLocale<'settings'> & InjectFace<AiLocalShellRowInjected>) {
  const enabled = useAiLocalShell(value => value)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const changeEnabled = useCallback((next: boolean): void => {
    setFailed(false)
    setBusy(true)
    void setEnabled(next).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
  }, [setEnabled])
  return <div className={css.row}>
    <div>
      <div className={css.title}>{t('aiShell.title')}</div>
      <div className={css.description}>{t('aiShell.description')}</div>
      {failed && <div role="alert">{t('aiShell.error')}</div>}
    </div>
    <Switch checked={enabled} disabled={busy} label={t('aiShell.title')}
      onChange={changeEnabled} />
  </div>
}
