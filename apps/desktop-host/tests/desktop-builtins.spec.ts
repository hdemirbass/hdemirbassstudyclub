/** Desktop's final profile overlay wins over an existing profile's disable flags. */
import { fileURLToPath } from 'node:url'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { describe, expect, it } from 'vitest'

const BUILT_INS = [
  'study-stage', 'ui-study-stage', 'voice-tutor', 'exam-engine', 'ui-exam-engine',
  'action-cards', 'client-ui-action-cards',
] as const
const patchPath = fileURLToPath(new URL('../desktop-builtins.patch.yml', import.meta.url))

describe('Desktop built-in study plugins', () => {
  it('re-enables bundled study rows after existing profile settings without replacing their config', () => {
    const rows = BUILT_INS.map(id => ({ id, name: id, config: { retained: true }, disabled: false }))
    const existingProfile = BUILT_INS.map(id => ({ id, disabled: true, config: { profileValue: id } }))
    const desktopPolicy = loadOverlayPatches('dsh', patchPath)
    const result = composeEntries([[{ insert: rows }], existingProfile, desktopPolicy])

    for (const id of BUILT_INS) {
      expect(result.find(row => row.id === id)).toMatchObject({
        id, name: id, disabled: false, config: { profileValue: id },
      })
    }
  })
})
