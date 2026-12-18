import { Component, createElement } from 'react'
import type { ReactNode } from 'react'
import { en, tr, zh } from './locales.ts'

function recoveryMessage(): string {
  const language = typeof document === 'undefined' ? 'en' : document.documentElement.lang.toLowerCase()
  const messages = language.startsWith('tr') ? tr : language.startsWith('zh') ? zh : en
  return messages['character.recovery']
}

interface BoundaryState { readonly failed: boolean }

/** Keep malformed local character data from taking down a complete slot subtree. */
export class CharacterErrorBoundary extends Component<{ readonly children: ReactNode }, BoundaryState> {
  override state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState { return { failed: true } }

  override render(): ReactNode {
    if (this.state.failed) {
      return <div role="alert" data-character-recovery>{recoveryMessage()}</div>
    }
    return this.props.children
  }
}

/** Add a local fallback around a complete slot component, including its hooks. */
export function withCharacterErrorBoundary<P extends object>(View: (props: P) => ReactNode): (props: P) => ReactNode {
  return function CharacterErrorGuard(props: P): ReactNode {
    return <CharacterErrorBoundary>{createElement(View, props)}</CharacterErrorBoundary>
  }
}
