/** Shipped profile templates, and the offline catalogs that do not depend on installed provider packages or registry requests. */

import { describe, expect, it } from 'vitest'
import {
  CONNECTOR_BUNDLES, DESKTOP_HIDDEN_BUNDLES, EXPERIMENTAL_BUNDLES, HIDDEN_BUNDLES, MORE_BUNDLES, OFFICIAL_CONNECTOR_CATALOG,
  OFFICIAL_ON_DEMAND_CATALOG, ON_DEMAND_BUNDLES, OPTIONAL_BUNDLES, PROFILE_TEMPLATES, PROTECTED_PLUGINS,
} from '../src/index.ts'

describe('Official catalogs', () => {
  it('offers exactly the two native subagent integrations on demand', () => {
    expect(ON_DEMAND_BUNDLES).toEqual(['@hdemirbass/dsh-subagent-claude-code', '@hdemirbass/dsh-subagent-codex'])
  })

  it.each([
    ['on-demand', ON_DEMAND_BUNDLES, OFFICIAL_ON_DEMAND_CATALOG],
    ['connector', CONNECTOR_BUNDLES, OFFICIAL_CONNECTOR_CATALOG],
  ] as const)('embeds offline localized metadata for each %s bundle in list order', (_list, names, catalog) => {
    expect(catalog.map(entry => entry.packageName)).toEqual(names)
    for (const entry of catalog) {
      expect(entry.meta.icon).toMatch(/^data:image\/svg\+xml;base64,/)
      for (const text of [entry.meta.title, entry.meta.description]) {
        expect(text.en).toMatch(/\S/)
        expect(text.zh).toMatch(/\S/)
      }
      expect(entry).not.toHaveProperty('version')
    }
  })
})

describe('Optional Office bundle', () => {
  it('ships disabled by default and appears in More with the Experimental badge', () => {
    const office = '@hdemirbass/dsh-office-frame-forwarding-bundle'
    expect(OPTIONAL_BUNDLES).toContain(office)
    expect(MORE_BUNDLES).toContain(office)
    expect(EXPERIMENTAL_BUNDLES.has(office)).toBe(true)
    expect(HIDDEN_BUNDLES.has(office)).toBe(false)
    for (const template of Object.values(PROFILE_TEMPLATES)) {
      expect(template.bundles).not.toContain(office)
    }
  })
})

describe('Desktop built-in study plugins', () => {
  it('keeps bundled study tools and their UI/action-card support read-only in Plugins', () => {
    for (const name of [
      '@hdemirbass/dsh-study-stage', '@hdemirbass/dsh-client-ui-study-stage', '@hdemirbass/dsh-voice-tutor',
      '@hdemirbass/dsh-exam-engine', '@hdemirbass/dsh-client-ui-exam-engine',
      '@hdemirbass/dsh-action-cards', '@hdemirbass/dsh-client-ui-action-cards',
    ]) expect(PROTECTED_PLUGINS.has(name)).toBe(true)
  })
})

describe('Desktop-only plugin visibility', () => {
  it('hides DeepSeek-account voice experiments only in the Desktop Plugin list', () => {
    const cloudVoice = ['@hdemirbass/dsh-experimental-voice-input-bundle', '@hdemirbass/dsh-read-aloud-bundle']
    for (const name of cloudVoice) {
      expect(DESKTOP_HIDDEN_BUNDLES.has(name)).toBe(true)
      expect(HIDDEN_BUNDLES.has(name)).toBe(false)
      expect(OPTIONAL_BUNDLES).toContain(name)
    }
  })
})

describe('Shipped profile templates', () => {
  it('stack each mode bundle on base except the standalone minimal SDK', () => {
    expect(PROFILE_TEMPLATES).toEqual({
      acp: { bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-acp-app'] },
      web: { bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-web-app'] },
      headless: { bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-headless'] },
      sdk: { bundles: ['@hdemirbass/dsh-base', '@hdemirbass/dsh-sdk-app'] },
      'sdk-minimal': { bundles: ['@hdemirbass/dsh-sdk-minimal'] },
    })
  })
})
