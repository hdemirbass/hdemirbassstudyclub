import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { TUTOR_MOODS, type TutorMood } from '../characters.ts'
import type { CharacterLibrary, TutorCharacter } from './character-store.ts'
import { avatarFor, saveCharacterLibrary, storeCharacterImage, useCharacterThumbnail } from './character-store.ts'
import type { StudyStageTranslate } from './StudyStageView.tsx'
import css from './CharacterStudio.module.css'

const moods: readonly TutorMood[] = TUTOR_MOODS

function emptyDraft(): TutorCharacter {
  return { id: '', name: '', bio: '', role: '', personality: '', moods: {} }
}

function ImageGlyph(): ReactNode {
  return (
    <svg width={13} height={13} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <circle cx="5.5" cy="6" r="1.2" />
      <path d="M2.6 12l3.2-3.2 2.4 2.4 2.2-2.2 3 3" />
    </svg>
  )
}

function UploadGlyph(): ReactNode {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 10.5V2.2" />
      <path d="M5.2 4.9L8 2.1l2.8 2.8" />
      <path d="M2.5 10.2v2.3c0 .8.6 1.4 1.4 1.4h8.2c.8 0 1.4-.6 1.4-1.4v-2.3" />
    </svg>
  )
}

function SpeakerGlyph(): ReactNode {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 6.2h2.4L7.6 3.4c.3-.2.7 0 .7.4v8.4c0 .4-.4.6-.7.4L4.4 9.8H2c-.3 0-.5-.2-.5-.5V6.7c0-.3.2-.5.5-.5z" />
      <path d="M10.5 5.6a3.4 3.4 0 0 1 0 4.8" />
      <path d="M12.3 4a5.7 5.7 0 0 1 0 8" />
    </svg>
  )
}

function LocalStorageGlyph(): ReactNode {
  return (
    <svg width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3.5" width="12" height="9" rx="2" />
      <path d="M5 7.2h6M5 10h3.5" />
    </svg>
  )
}

function CharacterRow({ character, active, onEdit, t }: {
  readonly character: TutorCharacter
  readonly active: boolean
  readonly onEdit: () => void
  readonly t: StudyStageTranslate
}): ReactNode {
  const avatar = useCharacterThumbnail(avatarFor(character))
  return (
    <div className={css.characterRow} data-active={active}>
      <img draggable={false} src={avatar} alt="" className={css.studioAvatar} />
      <div className={css.characterRowText}>
        <span className={css.characterName}>{character.id === 'study-guide' && ['Study Guide', 'Çalışma Rehberi'].includes(character.name) ? t('character.defaultName') : character.name}</span>
        <span className={css.characterBio}>{character.bio || character.role}</span>
      </div>
      <button type="button" className={css.rowEditButton} onClick={onEdit}>{t('character.edit')}</button>
    </div>
  )
}

function MoodPhotoField({ mood, value, t, onClear, onUpload }: {
  readonly mood: TutorMood
  readonly value?: string | undefined
  readonly t: StudyStageTranslate
  readonly onClear: () => void
  readonly onUpload: (event: ChangeEvent<HTMLInputElement>) => void
}): ReactNode {
  const inputRef = useRef<HTMLInputElement>(null)
  const preview = useCharacterThumbnail(value)
  const inputId = `character-mood-${mood}`
  const moodName = t(`mood.${mood}`)
  return (
    <div className={css.moodPhotoField}>
      <div className={css.moodInfo}>
        {preview !== undefined
          ? <img draggable={false} className={css.moodPreview} src={preview} alt="" />
          : <span className={css.moodIconSlot} aria-hidden="true"><ImageGlyph /></span>}
        <label htmlFor={inputId} className={css.moodLabel} title={moodName}>{moodName}</label>
      </div>
      <div className={css.moodActions}>
        {value === undefined
          ? (
            <button type="button" className={css.moodSlotButton} onClick={() => inputRef.current?.click()}>
              {t('character.chooseMoodPhoto')}
            </button>
          )
          : (
            <>
              <button type="button" className={css.moodSlotButton} onClick={() => inputRef.current?.click()}>
                {t('character.changePhoto')}
              </button>
              <button type="button" className={css.moodRemoveButton} onClick={onClear} aria-label={t('character.removePhoto')} title={t('character.removePhoto')}>×</button>
            </>
          )}
      </div>
      <input ref={inputRef} id={inputId} type="file" accept="image/*" data-mood={mood} className={css.visuallyHidden}
        onChange={event => onUpload(event)} />
    </div>
  )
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
  const [draft, setDraft] = useState<TutorCharacter>(emptyDraft)
  const [error, setError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [profileDragActive, setProfileDragActive] = useState(false)
  const profileInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const profilePreview = useCharacterThumbnail(draft.avatar)

  useEffect(() => {
    if (!open || embedded) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, embedded, onClose])

  if (!open) return null

  const filledCount = moods.filter(mood => draft.moods[mood] !== undefined).length
  const canDeleteEditing = editing !== undefined && editing.id !== 'study-guide'

  const update = (key: 'name' | 'bio' | 'role' | 'personality' | 'voiceId', value: string): void =>
    setDraft(current => ({ ...current, [key]: value }))

  const beginCreate = (): void => {
    setEditing(undefined)
    setDraft(emptyDraft())
    setError('')
    setConfirmingDelete(false)
  }

  const beginEdit = (character: TutorCharacter): void => {
    setEditing(character)
    setDraft({ ...character, moods: { ...character.moods } })
    setError('')
    setConfirmingDelete(false)
  }

  const handleCancel = (): void => {
    beginCreate()
    onClose()
  }

  const storeDraftImage = async (file: File | undefined, input: HTMLInputElement | undefined, mood?: TutorMood): Promise<void> => {
    if (!file) return
    try {
      const image = await storeCharacterImage(file)
      setDraft(current => mood !== undefined
        ? { ...current, moods: { ...current.moods, [mood]: image } }
        : { ...current, avatar: image })
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('character.saveError'))
    } finally {
      if (input) input.value = ''
    }
  }

  const upload = (event: ChangeEvent<HTMLInputElement>, mood?: TutorMood): void => {
    // React clears currentTarget after dispatch; retain the DOM node before awaiting IDB.
    const input = event.currentTarget
    void storeDraftImage(input.files?.[0], input, mood)
  }

  const removeProfilePhoto = (): void => {
    setDraft(current => {
      const next = { ...current }
      delete next.avatar
      return next
    })
  }

  const handleProfileDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!profileDragActive) setProfileDragActive(true)
  }

  const handleProfileDragLeave = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setProfileDragActive(false)
  }

  const handleProfileDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setProfileDragActive(false)
    void storeDraftImage(event.dataTransfer.files[0], undefined)
  }

  const handleProfileDropzoneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      profileInputRef.current?.click()
    }
  }

  const save = (): void => {
    const name = draft.name.trim()
    if (!name) {
      setError(t('character.nameRequired'))
      nameInputRef.current?.focus()
      return
    }
    if (!editing && library.characters.length >= 20) { setError(t('character.saveError')); return }
    const id = editing?.id ?? `character-${crypto.randomUUID()}`
    const next = { ...draft, id, name, bio: draft.bio.trim(), role: draft.role.trim(), personality: draft.personality.trim() }
    const characters = editing
      ? library.characters.map(item => item.id === id ? next : item)
      : [...library.characters, next]
    try {
      saveCharacterLibrary({ ...library, characters, selectedId: id })
      beginCreate()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('character.saveError'))
    }
  }

  const remove = (character: TutorCharacter): void => {
    if (character.id === 'study-guide') return
    const characters = library.characters.filter(item => item.id !== character.id)
    const selectedId = library.selectedId === character.id ? 'study-guide' : library.selectedId
    const dualIds = library.dualIds.map(id => id === character.id ? 'study-guide' : id) as [string, string]
    try {
      saveCharacterLibrary({ characters, selectedId, dualIds, mode: library.mode })
      if (editing?.id === character.id) beginCreate()
      else setConfirmingDelete(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('character.saveError'))
    }
  }

  const clearMood = (mood: TutorMood): void => setDraft(current => {
    const next = { ...current.moods }
    delete next[mood]
    return { ...current, moods: next }
  })

  const panel = (
    <section className={embedded ? css.studioPageCard : css.studio} role={embedded ? undefined : 'dialog'} aria-modal={embedded ? undefined : true} aria-labelledby="character-studio-title">
      <header className={css.studioHeader}>
        <div className={css.studioHeaderCopy}>
          <h2 id="character-studio-title" className={css.studioTitle}>{t('character.studio')}</h2>
          <p className={css.studioSubtitle}>{t('character.studioHint')}</p>
        </div>
      </header>
      <div className={css.studioBody}>
        <aside className={css.studioRail} aria-label={t('character.tutors')}>
          <h3 className={css.railTitle}>{t('character.tutors')}</h3>
          <div className={css.characterList}>
            {library.characters.map(character => (
              <CharacterRow key={character.id} character={character} active={editing?.id === character.id} t={t}
                onEdit={() => beginEdit(character)} />
            ))}
          </div>
          <div className={css.railBottom}>
            <button type="button" className={css.newCharacterButton} onClick={beginCreate}>{t('character.newCharacter')}</button>
          </div>
          <p className={css.studioStatus}>
            <span className={css.studioStatusIcon} aria-hidden="true"><LocalStorageGlyph /></span>
            <span>{t('character.offline')}</span>
          </p>
        </aside>
        <div className={css.studioMain}>
          <div className={css.studioEditor}>
            <div className={css.formContent}>
              <h3 className={css.detailsHeading}>{t('character.detailsHeading')}</h3>
              <div className={css.fieldStack}>
                <div className={css.fieldGroup}>
                  <label htmlFor="character-studio-name" className={css.fieldLabel}>{t('character.name')}</label>
                  <input id="character-studio-name" ref={nameInputRef} type="text" className={css.studioInput}
                    value={draft.name} onChange={event => update('name', event.currentTarget.value)}
                    placeholder={t('character.namePlaceholder')} maxLength={48} />
                </div>
                <div className={css.fieldGroup}>
                  <label htmlFor="character-studio-bio" className={css.fieldLabel}>{t('character.bio')}</label>
                  <input id="character-studio-bio" type="text" className={css.studioInput}
                    value={draft.bio} onChange={event => update('bio', event.currentTarget.value)}
                    placeholder={t('character.bioPlaceholder')} maxLength={180} />
                </div>
                <div className={css.fieldGroup}>
                  <label htmlFor="character-studio-role" className={css.fieldLabel}>{t('character.role')}</label>
                  <input id="character-studio-role" type="text" className={css.studioInput}
                    value={draft.role} onChange={event => update('role', event.currentTarget.value)}
                    placeholder={t('character.rolePlaceholder')} maxLength={120} />
                </div>
                <div className={css.fieldGroup}>
                  <label htmlFor="character-studio-personality" className={css.fieldLabel}>{t('character.personality')}</label>
                  <textarea id="character-studio-personality" className={css.studioTextarea} rows={4}
                    value={draft.personality} onChange={event => update('personality', event.currentTarget.value)}
                    placeholder={t('character.personalityPlaceholder')} maxLength={1500} />
                </div>
                <div className={css.fieldGroup}>
                  <label htmlFor="character-studio-voice" className={css.fieldLabel}>{t('character.voiceId')}</label>
                  <div className={css.voiceInputWrap}>
                    <input id="character-studio-voice" type="text" className={`${css.studioInput} ${css.voiceInput}`}
                      value={draft.voiceId ?? ''} onChange={event => update('voiceId', event.currentTarget.value)}
                      placeholder={t('character.voicePlaceholder')} maxLength={100} />
                    <span className={css.voiceIcon} aria-hidden="true"><SpeakerGlyph /></span>
                  </div>
                </div>
                <div className={css.fieldGroup}>
                  <label htmlFor="character-studio-profile-input" className={css.fieldLabel}>{t('character.profilePhoto')}</label>
                  {draft.avatar === undefined
                    ? (
                      <div className={profileDragActive ? `${css.profileDropzone} ${css.profileDropzoneActive}` : css.profileDropzone}
                        role="button" tabIndex={0} onClick={() => profileInputRef.current?.click()}
                        onKeyDown={handleProfileDropzoneKeyDown} onDragOver={handleProfileDragOver}
                        onDragLeave={handleProfileDragLeave} onDrop={handleProfileDrop}>
                        <span className={css.profileDropIcon} aria-hidden="true"><UploadGlyph /></span>
                        <div className={css.dropCopy}>
                          <span className={css.choosePhotoChip}>{t('character.choosePhotoButton')}</span>
                          <span className={css.dropHintText}>{t('character.dropHint')}</span>
                        </div>
                      </div>
                    )
                    : (
                      <div className={profileDragActive ? `${css.profileFilledBox} ${css.profileDropzoneActive}` : css.profileFilledBox}
                        onDragOver={handleProfileDragOver} onDragLeave={handleProfileDragLeave} onDrop={handleProfileDrop}>
                        <div className={css.profileThumbBox}>
                          {profilePreview !== undefined
                            ? <img draggable={false} className={css.profilePreviewImg} src={profilePreview} alt={t('character.profilePhoto')} />
                            : <span className={css.profileThumbFallback} aria-hidden="true"><ImageGlyph /></span>}
                        </div>
                        <div className={css.profileFilledActions}>
                          <button type="button" className={css.secondarySmallButton} onClick={() => profileInputRef.current?.click()}>{t('character.changePhoto')}</button>
                          <button type="button" className={css.quietSmallButton} onClick={removeProfilePhoto}>{t('character.removePhoto')}</button>
                        </div>
                      </div>
                    )}
                  <input ref={profileInputRef} id="character-studio-profile-input" type="file" accept="image/*"
                    className={css.visuallyHidden} onChange={event => upload(event)} />
                </div>
              </div>

              <section className={css.moodSection} aria-labelledby="character-moods-heading">
                <div className={css.moodHeader}>
                  <h3 id="character-moods-heading" className={css.moodTitle}>{t('character.moodPhotosTitle')}</h3>
                  <span className={css.moodCount}>{t('character.moodsFilledCount', { filled: filledCount, total: moods.length })}</span>
                </div>
                <p className={css.moodHint}>{t('character.moodPhotosHint')}</p>
                <div className={css.moodGrid}>
                  {moods.map(mood => (
                    <MoodPhotoField key={mood} mood={mood} value={draft.moods[mood]} t={t}
                      onClear={() => clearMood(mood)} onUpload={event => upload(event, mood)} />
                  ))}
                </div>
              </section>
              {error !== '' && <p role="alert" className={css.error}>{error}</p>}
            </div>
          </div>
          <footer className={css.studioFooter}>
            <div className={css.footerLeft}>
              {canDeleteEditing && (confirmingDelete
                ? (
                  <button type="button" className={css.deleteConfirmButton} onClick={() => remove(editing)} title={t('character.deleteConfirmHint')}>
                    {t('character.confirmDelete')}
                  </button>
                )
                : (
                  <button type="button" className={css.deleteButton} onClick={() => setConfirmingDelete(true)}>{t('character.delete')}</button>
                ))}
            </div>
            <div className={css.studioFooterActions}>
              <button type="button" className={css.cancelButton} onClick={handleCancel}>{t('character.cancel')}</button>
              <button type="button" className={css.primaryButton} onClick={save}>
                {editing ? t('character.save') : t('character.create')}
              </button>
            </div>
          </footer>
        </div>
      </div>
    </section>
  )
  if (embedded) return <div className={css.studioPage}>{panel}</div>
  return <div className={css.modalBackdrop} role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>{panel}</div>
}
