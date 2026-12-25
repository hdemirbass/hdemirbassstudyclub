/** The official connectors the Connectors tab offers, in display order. */

/** Dictionary prefix of one connector's title and description: its package name without the scope prefix. */
export type ConnectorId = 'feishu' | 'wecom' | 'dingtalk' | 'tencent-meeting' | 'notion' | 'tencent-docs' | 'linear'

/** One official connector bundle. */
export interface Connector {
  /** Dictionary prefix of its title and description. */
  readonly id: ConnectorId
  /** npm package name of its bundle, released with DSH at the same version. */
  readonly packageName: string
}

/** Every official connector, in display order. */
export const CONNECTORS: readonly Connector[] = [
  { id: 'feishu', packageName: '@hdemirbass/dsh-feishu' },
  { id: 'wecom', packageName: '@hdemirbass/dsh-wecom' },
  { id: 'dingtalk', packageName: '@hdemirbass/dsh-dingtalk' },
  { id: 'tencent-meeting', packageName: '@hdemirbass/dsh-tencent-meeting' },
  { id: 'notion', packageName: '@hdemirbass/dsh-notion' },
  { id: 'tencent-docs', packageName: '@hdemirbass/dsh-tencent-docs' },
  { id: 'linear', packageName: '@hdemirbass/dsh-linear' },
]
