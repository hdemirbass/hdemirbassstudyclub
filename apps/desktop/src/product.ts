/** Product identity and the safe-by-default policy for the Desktop study application. */
import { join } from 'node:path'

/** User-facing product name. No upstream vendor or coding-agent branding appears in the UI. */
export const PRODUCT_NAME = 'hdemirbassstudyclub' as const

/** Reverse-DNS application identifier used by packaged Electron builds. */
export const PRODUCT_APP_ID = 'com.hdemirbassstudyclub.desktop' as const

/** Folder created inside the user's Documents directory for the global Study Workspace. */
export const STUDY_WORKSPACE_FOLDER = 'hdemirbassstudyclub-workspace' as const

/** Languages offered by the product language toggle. Other OS languages still fall back to English. */
export const PRODUCT_LANGUAGES = ['en', 'tr'] as const
export type ProductLanguage = typeof PRODUCT_LANGUAGES[number]

/**
 * The upstream DeepSeek auto-update feed is not used by this distribution.
 * Builds embed no update provider and the shell never starts an update check.
 */
export const PRODUCT_AUTO_UPDATES_ENABLED = false as const

/** Copyright and permission notice kept verbatim from the repository LICENSE file. */
export const MIT_LICENSE_NOTICE = `MIT License

Copyright (c) 2026 DeepSeek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.` as const

/** Resolve the canonical default Study Workspace root for one user's Documents directory. */
export function defaultStudyWorkspaceRoot(documents: string): string {
  return join(documents, STUDY_WORKSPACE_FOLDER)
}

/** Validate an untrusted language selection from a menu, IPC message, or settings file. */
export function isProductLanguage(value: unknown): value is ProductLanguage {
  return value === 'en' || value === 'tr'
}
