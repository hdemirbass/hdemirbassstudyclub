import { useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { Button, Input, Pill } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TUTOR_MOODS, type TutorMood } from '../characters.ts'
import type { CharacterLibrary, TutorCharacter } from './character-store.ts'
import { avatarFor, saveCharacterLibrary, storeCharacterImage, useCharacterThumbnail } from './character-store.ts'
import type { StudyStageTranslate } from './StudyStageView.tsx'
import css from './StudyStage.module.css'

const moods: readonly TutorMood[] = TUTOR_MOODS

function CharacterRow({ character, onEdit, onDelete, t }: {
  readonly character: TutorCharacter
  readonly onEdit: () => void
  readonly onDelete?: (() => void) | undefined
  readonly t: StudyStageTranslate
}): ReactNode {
  const avatar = useCharacterThumbnail(avatarFor(character))
  return <article className={css.characterRow}>
    <img draggable={false} src={avatar} alt="" className={css.miniAvatar} />
    <div className={css.characterRowText}><strong>{character.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(character.name) ? t('character.defaultName') : character.name}</strong><small>{character.bio}</small></div>
    <Button size="sm" variant="outline" onClick={onEdit}>{t('character.edit')}</Button>
    {onDelete && <Button size="sm" variant="outline" onClick={onDelete}>{t('character.delete')}</Button>}
  </article>
}

function MoodPhotoField({ mood, value, t, onClear, onUpload }: {
  readonly mood: TutorMood
  readonly value?: string | undefined
  readonly t: StudyStageTranslate
  readonly onClear: () => void
  readonly onUpload: (event: ChangeEvent<HTMLInputElement>) => void
}): ReactNode {
  const preview = useCharacterThumbnail(value)
  return <div className={css.moodPhotoField}>
    <label htmlFor={`character-mood-${mood}`}>
      <span>{t(`mood.${mood}`)}</span>
      <input id={`character-mood-${mood}`} type="file" accept="image/*" data-mood={mood}
        onChange={event => onUpload(event)} />
    </label>
    <img draggable={false} className={css.moodPreview} src={preview} alt={t(`mood.${mood}`)} hidden={preview === undefined} />
    {value !== undefined && <Button size="sm" variant="outline" onClick={onClear}>{t('character.clearPhoto')}</Button>}
  </div>
}

/** Local character editor. Image blobs are kept in IndexedDB, never localStorage. */
export function CharacterStudio({ open, onClose, library, t, embedded = false }: {
  readonly open: boolean
  readonly onClose: () => void
  readonly library: CharacterLibrary
  readonly t: StudyStageTranslate
  readonly embedded?: boolean
}): ReactNode {
  const [editing, setEditing] = useState<TutorCharacter | undefined>()
  const [draft, setDraft] = useState<TutorCharacter>({ id: '', name: '', bio: '', role: '', personality: '', moods: {} })
  const [error, setError] = useState('')
  if (!open) return null
  const update = (key: 'name' | 'bio' | 'role' | 'personality' | 'voiceId', value: string): void => setDraft(current => ({ ...current, [key]: value }))
  const upload = async (event: ChangeEvent<HTMLInputElement>, mood?: TutorMood): Promise<void> => {
    // React clears currentTarget after dispatch; retain the DOM node before awaiting IDB.
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return
    try {
      const image = await storeCharacterImage(file)
      setDraft(current => mood
        ? { ...current, moods: { ...current.moods, [mood]: image } }
        : { ...current, avatar: image })
      setError('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('character.saveError')) }
    finally { if (input) input.value = '' }
  }
  const beginEdit = (character: TutorCharacter): void => { setEditing(character); setDraft({ ...character, moods: { ...character.moods } }); setError('') }
  const save = (): void => {
    const name = draft.name.trim()
    if (!name) { setError(t('character.nameRequired')); return }
    if (!editing && library.characters.length >= 20) { setError(t('character.saveError')); return }
    const id = editing?.id ?? `character-${crypto.randomUUID()}`
    const next = { ...draft, id, name, bio: draft.bio.trim(), role: draft.role.trim(), personality: draft.personality.trim() }
    const characters = editing
      ? library.characters.map(item => item.id === id ? next : item)
      : [...library.characters, next]
    try {
      saveCharacterLibrary({ ...library, characters, selectedId: id })
      setEditing(undefined); setDraft({ id: '', name: '', bio: '', role: '', personality: '', moods: {} }); setError('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('character.saveError')) }
  }
  const remove = (character: TutorCharacter): void => {
    if (character.id === 'study-guide') return
    const characters = library.characters.filter(item => item.id !== character.id)
    const selectedId = library.selectedId === character.id ? 'study-guide' : library.selectedId
    const dualIds = library.dualIds.map(id => id === character.id ? 'study-guide' : id) as [string, string]
    saveCharacterLibrary({ characters, selectedId, dualIds, mode: library.mode })
    if (editing?.id === character.id) setEditing(undefined)
  }
  const clearMood = (mood: TutorMood): void => setDraft(current => {
    const next = { ...current.moods }
    delete next[mood]
    return { ...current, moods: next }
  })
  const panel = (
    <section className={embedded ? css.studioPageCard : css.studio} role={embedded ? undefined : 'dialog'} aria-modal={embedded ? undefined : true} aria-labelledby="character-studio-title">
      <header className={css.studioHeader}><div><strong id="character-studio-title">{t('character.studio')}</strong><p>{t('character.studioHint')}</p></div>{!embedded && <Button variant="outline" size="sm" onClick={onClose}>{t('character.close')}</Button>}</header>
      <div className={css.studioGrid}>
        <div className={css.characterList}>
          {library.characters.map(character => <CharacterRow key={character.id} character={character} t={t}
            onEdit={() => beginEdit(character)} onDelete={character.id === 'study-guide' ? undefined : () => remove(character)} />)}
          <Button variant="primary" onClick={() => { setEditing(undefined); setDraft({ id: '', name: '', bio: '', role: '', personality: '', moods: {} }) }}>{t('character.create')}</Button>
          <p className={css.studioNote}><Pill active>{t('character.offline')}</Pill></p>
        </div>
        <div className={css.editor}>
          <label>{t('character.name')}<Input value={draft.name} onChange={event => update('name', event.currentTarget.value)} maxLength={48} /></label>
          <label>{t('character.bio')}<Input value={draft.bio} onChange={event => update('bio', event.currentTarget.value)} maxLength={180} /></label>
          <label>{t('character.role')}<Input value={draft.role} onChange={event => update('role', event.currentTarget.value)} maxLength={120} /></label>
          <label>{t('character.personality')}<textarea value={draft.personality} onChange={event => update('personality', event.currentTarget.value)} maxLength={1500} rows={4} /></label>
          <label>{t('character.voiceId')}<Input value={draft.voiceId ?? ''} onChange={event => update('voiceId', event.currentTarget.value)} maxLength={100} /></label>
          <label>{t('character.profilePhoto')}<input type="file" accept="image/*" onChange={event => { void upload(event) }} /></label>
          <fieldset className={css.moodUploads}>
            <legend>{t('character.moodPhotos')}</legend>
            {moods.map(mood => <MoodPhotoField key={mood} mood={mood} value={draft.moods[mood]} t={t}
              onClear={() => clearMood(mood)} onUpload={event => { void upload(event, mood) }} />)}
          </fieldset>
          {error && <p role="alert" className={css.error}>{error}</p>}
          <div className={css.footer}><Button variant="primary" onClick={save}>{editing ? t('character.save') : t('character.create')}</Button></div>
        </div>
      </div>
    </section>
  )
  if (embedded) return <div className={css.studioPage}>{panel}</div>
  return <div className={css.modalBackdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>{panel}</div>
}
