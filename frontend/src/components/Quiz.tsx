// The lesson quiz. One question at a time is not needed: the questions are short, so they all show
// together. After "Check answers" the server grades them (so answers are never sent to the browser
// beforehand) and we show which were right, with a one-line explanation each.

import { useState } from 'react'
import { ApiError, submitQuiz, type LessonOut, type QuizResult } from '../lib/api'
import { Button, Notice } from './ui'

export function Quiz({ lesson, onDone }: { lesson: LessonOut; onDone: (result: QuizResult) => void }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => lesson.quiz.map(() => null))
  const [result, setResult] = useState<QuizResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const allAnswered = answers.every((a) => a !== null)

  async function check() {
    setBusy(true)
    setError(null)
    try {
      const graded = await submitQuiz(lesson.id, answers as number[])
      setResult(graded)
      onDone(graded)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not check your answers. Try again.')
    } finally {
      setBusy(false)
    }
  }

  function retake() {
    setAnswers(lesson.quiz.map(() => null))
    setResult(null)
    setError(null)
  }

  return (
    <div className="flex flex-col gap-6">
      {lesson.quiz.map((question, index) => {
        const graded = result?.results[index]
        return (
          <fieldset key={question.id} className="flex flex-col gap-3" disabled={busy || result !== null}>
            <legend className="text-base font-semibold">
              {index + 1}. {question.question}
            </legend>
            <div className="flex flex-col gap-2">
              {question.options.map((option, optionIndex) => {
                const chosen = answers[index] === optionIndex
                const isRight = graded && optionIndex === graded.correct_index
                const isWrongChoice = graded && chosen && !graded.correct
                return (
                  <label
                    key={option}
                    className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-base transition-colors ${
                      isRight
                        ? 'border-brand bg-brand/10'
                        : isWrongChoice
                          ? 'border-red-600/60 bg-red-600/5'
                          : chosen
                            ? 'border-ink bg-ink/5'
                            : 'border-line hover:bg-ink/5'
                    }`}
                  >
                    <input
                      type="radio"
                      name={question.id}
                      checked={chosen}
                      onChange={() => setAnswers((current) => current.map((a, i) => (i === index ? optionIndex : a)))}
                      className="mt-1 h-4 w-4 shrink-0 accent-primary"
                    />
                    <span>{option}</span>
                  </label>
                )
              })}
            </div>
            {graded && (
              <p className={`text-sm ${graded.correct ? 'text-brand' : 'text-muted'}`}>
                <span className="font-semibold">{graded.correct ? 'Correct. ' : 'Not quite. '}</span>
                {graded.explanation}
              </p>
            )}
          </fieldset>
        )
      })}

      {error && <Notice tone="error">{error}</Notice>}

      {result ? (
        <div className="flex flex-col gap-3">
          <Notice tone={result.passed ? 'success' : 'warning'}>
            <p className="font-semibold">
              You scored {result.score}%.{' '}
              {result.passed ? 'Lesson complete.' : `You need ${result.pass_mark}% to complete this lesson. Read the notes again and retake it.`}
            </p>
          </Notice>
          {!result.passed && (
            <div>
              <Button variant="secondary" onClick={retake}>
                Retake the quiz
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div>
          <Button onClick={check} loading={busy} disabled={!allAnswered}>
            Check answers
          </Button>
          {!allAnswered && <p className="mt-2 text-sm text-muted">Answer every question to check your score.</p>}
        </div>
      )}
    </div>
  )
}
