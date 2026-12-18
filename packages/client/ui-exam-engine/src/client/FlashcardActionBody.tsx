/** Native action-card body for the tutor's save-flashcard proposal. */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Pill } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ActionCardBodyProps } from '@deepseek-ai/dsh-client-ui-action-cards/client'
import css from './PracticeView.module.css'

/** Render a tutor-proposed card and require an explicit learner save action. */
export function FlashcardActionBody({ proposal, decision, summary, fallback, act, t }: ActionCardBodyProps<'examEngine'>): ReactNode {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const details = proposal.details
  const front = typeof details.front === 'string' ? details.front : undefined
  const back = typeof details.back === 'string' ? details.back : undefined
  if (front === undefined || back === undefined) return <>{fallback}</>
  const save = async (): Promise<void> => {
    setPending(true)
    setFailed(false)
    try {
      const result = await act('save')
      if (result === undefined || result.status === 'refused' || result.status === 'unconfirmed') setFailed(true)
    } catch { setFailed(true) }
    finally { setPending(false) }
  }
  return <div className={css.card}>
    {summary}
    <div><Pill active>{t('front')}</Pill><p>{front}</p></div>
    <div><Pill>{t('back')}</Pill><p>{back}</p></div>
    {decision?.phase === 'saved'
      ? <p role="status">{t('tutor.card.saved')}</p>
      : <Button variant="primary" size="sm" disabled={pending} onClick={() => { void save() }}>{t('tutor.card.save')}</Button>}
    {failed && <p role="alert">{t('tutor.card.saveError')}</p>}
  </div>
}
