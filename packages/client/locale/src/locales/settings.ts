/** `settings.locale` namespace dictionaries (the Language row and product toggle copy). */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'language.title': '语言',
  'language.product': '产品语言',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<string, string>

/** The settings.locale namespace key union. */
export type SettingsLocaleKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'language.title': 'Language',
  'language.product': 'Product language',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<SettingsLocaleKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'language.title': '言語',
  'language.product': '製品言語',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'language.title': 'Idioma',
  'language.product': 'Idioma del producto',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'language.title': 'Langue',
  'language.product': 'Langue du produit',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'language.title': 'Sprache',
  'language.product': 'Produktsprache',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'language.title': 'Язык',
  'language.product': 'Язык продукта',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'language.title': 'Idioma',
  'language.product': 'Idioma do produto',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>

/** Turkish dictionary, checked against the English keys. */
export const tr = {
  'language.title': 'Dil',
  'language.product': 'Ürün dili',
  'language.english': 'English',
  'language.turkish': 'Türkçe',
} satisfies Record<keyof typeof en, string>
