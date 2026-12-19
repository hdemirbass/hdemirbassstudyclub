import type { ReactNode } from 'react'
import css from './PreferenceRow.module.css'

/** Settings display row pairing explanatory copy with the technical-details switch. */
export function TechnicalDetailsRow({ title, description, control }: {
  title: string
  description: string
  control: ReactNode
}) {
  return <div className={css.row}>
    <div className={css.rowText}>
      <div className={css.title}>{title}</div>
      <div className={css.desc}>{description}</div>
    </div>
    {control}
  </div>
}
