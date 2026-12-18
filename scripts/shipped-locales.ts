/** Languages whose complete UI dictionaries and package metadata ship with Harness. */
export const SHIPPED_LOCALE_IDS = ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const

/**
 * Product languages offered by the study application's easy language toggle.
 * Turkish uses the per-namespace English fallback for technical feature copy,
 * while the shell, installer, common vocabulary, and settings are translated.
 */
export const PRODUCT_LOCALE_IDS = ['en', 'tr'] as const

/** Every language selectable in the application, including partial language packs. */
export const SUPPORTED_LOCALE_IDS = [...new Set([...SHIPPED_LOCALE_IDS, ...PRODUCT_LOCALE_IDS])] as const

/** Locale id required by repository translation checks. */
export type ShippedLocaleId = typeof SHIPPED_LOCALE_IDS[number]

/** Locale id offered by the product language toggle. */
export type ProductLocaleId = typeof PRODUCT_LOCALE_IDS[number]

/** Locale id selectable in the application. */
export type SupportedLocaleId = typeof SUPPORTED_LOCALE_IDS[number]

/**
 * Extract copy tokens that translations must preserve verbatim.
 * @param text - Dictionary text containing placeholders, slash commands or API field names.
 * @returns Sorted tokens, retaining repeated occurrences.
 */
export function localeTokens(text: string): string[] {
  return (text.match(/\{\w+\}|(?<![A-Za-z0-9/])\/[A-Za-z][\w-]*(?:=[\w-]+| (?:on|off))?|\b[a-z]+_[a-z_]+\b/gu) ?? []).sort()
}

/**
 * Detect translation-service artifacts that must not enter locale resources.
 * @param text - Raw resource or localized text.
 * @returns Whether the text contains a zero-width space or byte-order mark.
 */
export function hasInvisibleLocaleCharacters(text: string): boolean {
  return /[\u200b\ufeff]/u.test(text)
}
