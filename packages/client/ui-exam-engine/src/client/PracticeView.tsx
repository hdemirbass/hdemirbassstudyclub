/** Workspace-local flashcard deck and offline timed/class exam runner. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Input, Pill, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-exam-engine/remote'
import type { ExamPack, ExamQuestion, PracticeState, ReviewGrade } from '@deepseek-ai/dsh-exam-engine/types'
import type { ExamEngineKey } from './locales.ts'
import { samplePacks } from './samples.ts'
import { parseExamPack } from './validation.ts'
import { targetedWhyPrompt } from './why-prompt.ts'
import css from './PracticeView.module.css'

/** Generated Host API face carried by the Remote gateway. */
export type ExamEngineRemote = TypertClientRemote['examEngine']

/** Per-session view dependencies. */
export interface ExamPracticeInjected { readonly remote: ExamEngineRemote }

type Props = ConvViewProps & InjectFace<ExamPracticeInjected> & PropsLocale<'examEngine'>
type Panel = 'overview' | 'flashcards' | 'exams' | 'runner' | 'review'
type PlayMode = 'exam' | 'class'
interface Answer { readonly choice: number | null; readonly correct: boolean }

function seconds(value: number): string {
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`
}

/** Render one integrated Practice session tab adjacent to Study Stage. */
export function ExamPracticeView({ remote, sessionId, inputActions, t }: Props): ReactNode {
  const [panel, setPanel] = useState<Panel>('overview')
  const [state, setState] = useState<PracticeState | undefined>()
  const [notice, setNotice] = useState('')
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [activePack, setActivePack] = useState<ExamPack | undefined>()
  const [playMode, setPlayMode] = useState<PlayMode>('exam')
  const [questionIndex, setQuestionIndex] = useState(0)
  const [reviewIndex, setReviewIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<number, Answer>>({})
  const [finished, setFinished] = useState(false)
  const [questionSeconds, setQuestionSeconds] = useState(0)
  const [examSeconds, setExamSeconds] = useState(0)
  const [showBack, setShowBack] = useState(false)
  const [cardIndex, setCardIndex] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const tExam = useCallback((key: ExamEngineKey, params?: Record<string, unknown>) => t(key, params), [t])

  useEffect(() => {
    let alive = true
    void remote.get({ sessionId }).then(result => {
      if (!alive) return
      if (result.ok) setState(result.value)
      else setNotice(tExam('error.load'))
    }).catch(() => { if (alive) setNotice(tExam('error.load')) })
    return () => { alive = false }
  }, [remote, sessionId, tExam])

  const refreshFrom = useCallback(async (request: Promise<{ readonly ok: boolean; readonly value?: PracticeState }>): Promise<void> => {
    try {
      const result = await request
      if (result.ok && result.value !== undefined) { setState(result.value); setNotice('') }
      else setNotice(tExam('error.save'))
    } catch { setNotice(tExam('error.save')) }
  }, [tExam])

  const saveFlashcard = useCallback((): void => {
    const cleanFront = front.trim()
    const cleanBack = back.trim()
    if (!cleanFront || !cleanBack) return
    void refreshFrom(remote.saveFlashcard({
      sessionId, front: cleanFront, back: cleanBack,
      tags: tags.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 12),
    }))
    setFront(''); setBack(''); setTags('')
  }, [front, back, tags, refreshFrom, remote, sessionId])

  const dueCards = useMemo(() => (state?.flashcards ?? []).filter(card => card.dueAt <= Date.now()), [state])
  const currentCard = dueCards[cardIndex]
  const gradeCard = useCallback((grade: ReviewGrade): void => {
    if (currentCard === undefined) return
    setShowBack(false)
    setCardIndex(index => Math.min(index + 1, Math.max(0, dueCards.length - 1)))
    void refreshFrom(remote.reviewFlashcard({ sessionId, cardId: currentCard.id, grade }))
  }, [currentCard, dueCards.length, refreshFrom, remote, sessionId])

  const allPacks = useMemo(() => [...samplePacks, ...(state?.exams ?? []).filter(exam => !samplePacks.some(sample => sample.id === exam.id))], [state?.exams])
  const importExam = useCallback(async (file: File | undefined): Promise<void> => {
    if (file === undefined) return
    try {
      const decoded: unknown = JSON.parse(await file.text())
      const exam = parseExamPack(decoded)
      if (exam === undefined) { setNotice(tExam('error.import')); return }
      const result = await remote.saveExam({ sessionId, exam })
      if (result.ok) { setState(result.value); setNotice(tExam('loaded')); setPanel('exams') }
      else setNotice(tExam('error.import'))
    } catch { setNotice(tExam('error.read')) }
    if (fileRef.current !== null) fileRef.current.value = ''
  }, [remote, sessionId, tExam])

  const startPack = useCallback((pack: ExamPack, mode: PlayMode): void => {
    if (pack.questions.length === 0) { setNotice(tExam('error.no.questions')); return }
    setActivePack(pack); setPlayMode(mode); setQuestionIndex(0); setAnswers({}); setFinished(false)
    setExamSeconds(pack.durationSeconds)
    setQuestionSeconds(pack.questions[0]?.timeLimitSeconds ?? pack.questionTimeSeconds)
    setPanel('runner'); setNotice('')
  }, [tExam])

  const currentQuestion = activePack?.questions[questionIndex]
  const answerQuestion = useCallback((choice: number | null): void => {
    if (currentQuestion === undefined || answers[questionIndex] !== undefined) return
    const correct = choice === currentQuestion.answerIndex
    setAnswers(previous => ({ ...previous, [questionIndex]: { choice, correct } }))
    void refreshFrom(remote.recordAnswer({ sessionId, correct }))
  }, [answers, currentQuestion, questionIndex, refreshFrom, remote, sessionId])

  useEffect(() => {
    if (panel !== 'runner' || finished) return
    const interval = window.setInterval(() => {
      setQuestionSeconds(value => Math.max(0, value - 1))
      if (playMode === 'exam') setExamSeconds(value => Math.max(0, value - 1))
    }, 1000)
    return () => window.clearInterval(interval)
  }, [panel, finished, playMode])

  useEffect(() => {
    if (panel !== 'runner' || finished || currentQuestion === undefined) return
    if (playMode === 'exam' && examSeconds === 0) { setFinished(true); return }
    if (questionSeconds === 0) answerQuestion(null)
  }, [panel, finished, currentQuestion, playMode, examSeconds, questionSeconds, answerQuestion])

  const nextQuestion = useCallback((): void => {
    if (activePack === undefined) return
    if (questionIndex + 1 >= activePack.questions.length) { setFinished(true); return }
    const next = questionIndex + 1
    setQuestionIndex(next)
    setQuestionSeconds(activePack.questions[next]?.timeLimitSeconds ?? activePack.questionTimeSeconds)
  }, [activePack, questionIndex])

  const wrongQuestions = useMemo(() => Object.entries(answers)
    .filter(([, answer]) => !answer.correct)
    .map(([index, answer]) => ({ index: Number(index), answer }))
    .sort((left, right) => left.index - right.index), [answers])
  const askWhy = useCallback((question: ExamQuestion, answer: Answer): void => {
    inputActions.setDraft(targetedWhyPrompt(tExam, question, answer))
    inputActions.submit()
  }, [inputActions, tExam])

  const metrics = (
    <div className={css.metrics} aria-label={tExam('title')}>
      <div className={css.metric}><Pill active>{tExam('xp')}</Pill><strong>{state?.xp ?? 0}</strong></div>
      <div className={css.metric}><Pill>{tExam('streak')}</Pill><strong>{state?.dailyStreak ?? 0} {tExam('day')}</strong></div>
      <div className={css.metric}><Pill>{tExam('hearts')}</Pill><strong>{'♥'.repeat(state?.hearts ?? 5)}{'♡'.repeat(5 - (state?.hearts ?? 5))}</strong></div>
      <div className={css.metric}><Pill>{tExam('due')}</Pill><strong>{dueCards.length}</strong></div>
    </div>
  )

  const panels: readonly [SegmentedTab<Panel>, ...SegmentedTab<Panel>[]] = [
    { value: 'overview', label: tExam('tab.overview'), id: 'practice-overview-tab', panelId: 'practice-overview' },
    { value: 'flashcards', label: tExam('tab.flashcards'), id: 'practice-cards-tab', panelId: 'practice-cards' },
    { value: 'exams', label: tExam('tab.exams'), id: 'practice-exams-tab', panelId: 'practice-exams' },
  ]
  return (
    <main className={css.root} aria-label={tExam('title')}>
      <header className={css.header}>
        <div><h2 className={css.title}>{tExam('title')}</h2><p className={css.subtitle}>{tExam('subtitle')}</p></div>
        {activePack !== undefined && panel === 'runner' && <Pill active>{playMode === 'exam' ? tExam('exam.timer') + ': ' + seconds(examSeconds) : tExam('pack.class')}</Pill>}
      </header>
      {metrics}
      <SegmentedTabs className={css.tabs} items={panels} value={panel === 'runner' || panel === 'review' ? 'overview' : panel} onChange={setPanel} label={tExam('title')} size="sm" />
      {notice && <p className={css.error} role="status">{notice}</p>}

      {panel === 'overview' && <section id="practice-overview" className={css.grid}>
        <article className={css.card}><strong className={css.cardTitle}>{tExam('tab.flashcards')}</strong><p className={css.muted}>{tExam('card.count', { current: dueCards.length === 0 ? 0 : 1, total: dueCards.length })}</p><Button variant="outline" onClick={() => { setCardIndex(0); setPanel('flashcards') }}>{tExam('start.flashcards')}</Button></article>
        <article className={css.card}><strong className={css.cardTitle}>{tExam('samples')}</strong><p className={css.muted}>{tExam('start.exams')}</p><Button variant="outline" onClick={() => setPanel('exams')}>{tExam('tab.exams')}</Button></article>
      </section>}

      {panel === 'flashcards' && <section id="practice-cards" className={css.grid}>
        <article className={css.card}>
          <strong className={css.cardTitle}>{tExam('tab.flashcards')}</strong>
          {currentCard === undefined ? <p className={css.muted}>{tExam('empty.flashcards')}</p> : <>
            <Pill active>{tExam('card.count', { current: cardIndex + 1, total: dueCards.length })}</Pill>
            <div className={css.answer}><strong>{showBack ? tExam('back') : tExam('front')}</strong><p>{showBack ? currentCard.back : currentCard.front}</p></div>
            {!showBack ? <Button variant="outline" onClick={() => setShowBack(true)}>{tExam('show.answer')}</Button> : <div className={css.actions}>
              <Button variant="ghost" onClick={() => gradeCard('again')}>{tExam('grade.again')}</Button>
              <Button variant="outline" onClick={() => gradeCard('hard')}>{tExam('grade.hard')}</Button>
              <Button variant="primary" onClick={() => gradeCard('good')}>{tExam('grade.good')}</Button>
            </div>}
          </>}
        </article>
        <article className={css.card}>
          <strong className={css.cardTitle}>{tExam('save.card')}</strong>
          <div className={css.form}>
            <Input aria-label={tExam('front')} placeholder={tExam('front.placeholder')} value={front} onChange={event => setFront(event.currentTarget.value)} />
            <Input aria-label={tExam('back')} placeholder={tExam('back.placeholder')} value={back} onChange={event => setBack(event.currentTarget.value)} />
            <Input aria-label={tExam('tags')} placeholder={tExam('tags.placeholder')} value={tags} onChange={event => setTags(event.currentTarget.value)} />
            <Button variant="primary" disabled={!front.trim() || !back.trim()} onClick={saveFlashcard}>{tExam('save.card')}</Button>
          </div>
          {state?.flashcards.map(card => <Pill key={card.id}>{card.front.slice(0, 48)}</Pill>)}
        </article>
      </section>}

      {panel === 'exams' && <section id="practice-exams" className={css.grid}>
        <article className={css.card}>
          <strong className={css.cardTitle}>{tExam('samples')}</strong>
          <input ref={fileRef} className={css.hiddenFile} type="file" accept="application/json,.json" aria-label={tExam('import')} onChange={event => { void importExam(event.currentTarget.files?.[0]) }} />
          <Button variant="outline" onClick={() => fileRef.current?.click()}>{tExam('import')}</Button>
          <p className={css.muted}>{tExam('import.hint')}</p>
        </article>
        {allPacks.map(pack => <article className={css.card} key={pack.id}>
          <strong className={css.cardTitle}>{pack.title}</strong>
          <div className={css.row}><Pill>{pack.language === 'tr' ? tExam('language.tr') : tExam('language.en')}</Pill><Pill>{pack.questions.length} {tExam('question.count')}</Pill></div>
          <Button variant="primary" onClick={() => startPack(pack, 'exam')}>{tExam('start.exam')}</Button>
          <Button variant="outline" onClick={() => startPack(pack, 'class')}>{tExam('start.class')}</Button>
        </article>)}
      </section>}

      {panel === 'runner' && activePack !== undefined && <section className={css.card}>
        {finished ? <>
          <h3 className={css.title}>{tExam('result.title')}</h3>
          <Pill active>{tExam('score')}: {Object.values(answers).filter(answer => answer.correct).length} / {activePack.questions.length}</Pill>
          <p className={css.muted}>{tExam('result.message', { correct: Object.values(answers).filter(answer => answer.correct).length, total: activePack.questions.length })}</p>
          {wrongQuestions.length > 0 && <Button variant="outline" onClick={() => { setReviewIndex(0); setPanel('review') }}>{tExam('review.open')} ({wrongQuestions.length})</Button>}
          <Button variant="ghost" onClick={() => setPanel('exams')}>{tExam('tab.exams')}</Button>
        </> : currentQuestion !== undefined && <>
          <div className={css.questionHeader}>
            <Pill active>{tExam('question', { current: questionIndex + 1, total: activePack.questions.length })}</Pill>
            <Pill>{tExam('section')}: {currentQuestion.section}</Pill>
            <Pill>{(() => { const section = activePack.questions.filter(question => question.section === currentQuestion.section); const completed = activePack.questions.slice(0, questionIndex + 1).filter(question => question.section === currentQuestion.section).length; return tExam('section.progress', { current: completed, total: section.length }) })()}</Pill>
            <Pill>{tExam('question.timer')}: {seconds(questionSeconds)}</Pill>
          </div>
          <progress className={css.progress} value={questionIndex + 1} max={activePack.questions.length} aria-label={tExam('progress')} />
          <h3>{currentQuestion.prompt}</h3>
          <div className={css.options}>
            {currentQuestion.options.map((option, index) => {
              const recorded = answers[questionIndex]
              return <Button key={option} variant={recorded?.choice === index ? 'primary' : 'outline'} className={css.option}
                data-correct={recorded !== undefined && index === currentQuestion.answerIndex}
                data-wrong={recorded !== undefined && recorded.choice === index && !recorded.correct}
                disabled={recorded !== undefined}
                onClick={() => answerQuestion(index)}>{index + 1}. {option}</Button>
            })}
          </div>
          {answers[questionIndex]?.correct === false && <div className={css.answer}>
            <p>{tExam('your.answer')}: {answers[questionIndex]?.choice === null ? tExam('wrong') : currentQuestion.options[answers[questionIndex]?.choice ?? 0]}</p>
            <p>{tExam('correct.answer')}: {currentQuestion.options[currentQuestion.answerIndex]}</p>
            <Button variant="outline" onClick={() => askWhy(currentQuestion, answers[questionIndex]!)}>{tExam('ask.why')}</Button>
          </div>}
          {answers[questionIndex] !== undefined && <Button variant="primary" onClick={nextQuestion}>{questionIndex + 1 === activePack.questions.length ? tExam('finish') : tExam('next')}</Button>}
        </>}
      </section>}

      {panel === 'review' && activePack !== undefined && (wrongQuestions[reviewIndex] === undefined ? <section className={css.card}><p>{tExam('review.empty')}</p></section> : (() => {
        const entry = wrongQuestions[reviewIndex]!
        const question = activePack.questions[entry.index]!
        const choiceText = entry.answer.choice === null ? tExam('wrong') : question.options[entry.answer.choice] ?? tExam('wrong')
        return <section className={css.card}>
          <div className={css.questionHeader}><Pill active>{tExam('tab.review')}</Pill><Pill>{tExam('section')}: {question.section}</Pill></div>
          <h3>{question.prompt}</h3>
          <div className={css.options}>{question.options.map((option, index) => <Pill key={option} active={index === question.answerIndex}>{index + 1}. {option}</Pill>)}</div>
          <p>{tExam('your.answer')}: {choiceText}</p>
          <p>{tExam('correct.answer')}: {question.options[question.answerIndex]}</p>
          <Button variant="primary" onClick={() => askWhy(question, entry.answer)}>{tExam('ask.why')}</Button>
          <div className={css.actions}>
            <Button variant="ghost" disabled={reviewIndex <= 0} onClick={() => setReviewIndex(index => Math.max(0, index - 1))}>{tExam('grade.again')}</Button>
            <Button variant="outline" disabled={reviewIndex + 1 >= wrongQuestions.length} onClick={() => setReviewIndex(index => Math.min(wrongQuestions.length - 1, index + 1))}>{tExam('next')}</Button>
          </div>
        </section>
      })())}
    </main>
  )
}
