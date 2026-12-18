/** One shell-owned global directory subscription shared by General Settings. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DesktopWorkspaceRootBridge, DesktopWorkspaceRootChangeResult, DesktopWorkspaceRootState } from '../types.ts'

/** Shell state and pending native picker operation. */
export interface DesktopWorkspaceRootSnapshot {
  readonly state?: DesktopWorkspaceRootState
  readonly failed: boolean
  readonly pending: boolean
}

/** Client observation; it never reads the settings file or applies Host changes itself. */
export class DesktopWorkspaceRootSource {
  readonly store = createSnapshotStore<DesktopWorkspaceRootSnapshot>({ failed: false, pending: false })
  private live = true
  private revision = 0
  private readonly unsubscribe: () => void

  constructor(private readonly bridge: DesktopWorkspaceRootBridge) {
    this.unsubscribe = bridge.subscribe((state) => {
      if (!this.live) return
      this.revision++
      this.receive(state)
    })
    void bridge.get().then((state) => {
      if (this.live && this.revision === 0) this.receive(state)
    }, () => {
      if (this.live && this.revision === 0) this.store.set({ ...this.store.getSnapshot(), failed: true })
    })
  }

  async pick(): Promise<void> {
    if (!this.live || this.store.getSnapshot().pending || this.store.getSnapshot().state?.changing === true) return
    const revision = this.revision
    this.store.set({ ...this.store.getSnapshot(), pending: true })
    let result: DesktopWorkspaceRootChangeResult | undefined
    try {
      result = await this.bridge.pick()
    } catch (_error) {
      // IPC failure has no confirmed new root; retain the last observed state.
    }
    if (!this.live) return
    const accept = result !== undefined && revision === this.revision
    if (accept) this.revision++
    const { pending: _pending, ...current } = this.store.getSnapshot()
    this.store.set({
      ...current,
      pending: false,
      ...(accept && result !== undefined ? { state: result.state, failed: result.kind === 'failed' } : {}),
      ...result === undefined ? { failed: true } : {},
    })
  }

  private receive(state: DesktopWorkspaceRootState): void {
    this.store.set({ ...this.store.getSnapshot(), state, failed: false })
  }

  dispose(): void {
    this.live = false
    this.unsubscribe()
  }
}
