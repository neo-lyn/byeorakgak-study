import { test } from 'node:test'
import assert from 'node:assert/strict'
import { grade, examItems, validateQuestions, type Answer } from '../core/assessment.ts'
import { averages, loans } from '../examples/lessons.ts'

const [q1, q2, q3] = averages.questions
const pick = (id: string, guessed = false): Answer => ({ kind: 'choice', optionId: id, guessed })
const unknown = { kind: 'unknown' } as const

test('the learner sees stable choices without keys, explanations or discriminating metadata', () => {
  const [first] = examItems(averages.questions)
  assert.deepEqual(first, {
    id: 'q1',
    origin: 'workbook',
    number: 1,
    prompt: '2명의 평균은 60점, 다른 4명의 평균은 90점입니다. 여섯 명의 평균은?',
    options: [
      { id: 'a70', text: '70점' },
      { id: 'a75', text: '75점' },
      { id: 'a80', text: '80점' },
      { id: 'a90', text: '90점' },
    ],
  })
})

test('D01 merges two signals into one revision and keeps a guessed correct response distinct', () => {
  const report = grade(averages.questions, { q1: pick('a75'), q2: unknown, q3: pick('t60', true) })
  assert.deepEqual(report.counts, {
    correct: 1,
    incorrect: 1,
    unknown: 1,
    unanswered: 0,
    held: 0,
    guessedCorrect: 1,
  })
  assert.deepEqual(report.score, { correct: 1, denominator: 3 })
  assert.deepEqual(report.reviews, [
    {
      conceptId: 'combine',
      action: 'revise',
      signals: [
        { questionId: 'q1', kind: 'incorrect', optionId: 'a75' },
        { questionId: 'q2', kind: 'unknown' },
      ],
    },
    {
      conceptId: 'total',
      action: 'recheck',
      signals: [{ questionId: 'q3', kind: 'guessedCorrect' }],
    },
  ])
})

test('selection IDs survive reordering and a confident correct response alone triggers no revision', () => {
  const reversed = { ...q1!, options: [...q1!.options].reverse() }
  const report = grade([reversed], { q1: pick('a80') })
  assert.equal(report.counts.correct, 1)
  assert.deepEqual(report.reviews, [])
})

test('5/8 score is distinct from 8/10 completion, and no response is unscored', () => {
  const questions = Array.from({ length: 10 }, (_, i) => ({ ...q1!, id: 'n' + i }))
  const answers = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => ['n' + i, i === 7 ? unknown : pick(i < 5 ? 'a80' : 'a75')]),
  )
  const report = grade(questions, answers)
  assert.deepEqual(report.score, { correct: 5, denominator: 8 })
  assert.deepEqual(report.progress, { answered: 8, total: 10 })
  assert.equal(report.counts.unanswered, 2)
  assert.equal(grade(questions, {}).score, null)
  assert.deepEqual(grade(questions, {}).reviews, [])
})

test('held questions retain response progress without contributing a grade or diagnosis', () => {
  const report = grade([q1!, q2!, q3!], { q1: pick('a75'), q3: unknown }, new Set(['q1', 'q2']))
  assert.deepEqual(report.progress, { answered: 2, total: 3 })
  assert.deepEqual(report.score, { correct: 0, denominator: 1 })
  assert.deepEqual(
    report.results.map((row) => row.status),
    ['held', 'held', 'unknown'],
  )
  assert.deepEqual(
    report.reviews.map((row) => row.conceptId),
    ['total'],
  )
})

test('invalid item keys, missing rationales and cross-question responses fail closed', () => {
  for (const lesson of [averages, loans]) {
    validateQuestions(lesson.questions)
    for (const section of lesson.sections) validateQuestions([section.followUp])
  }
  for (const bad of [
    { ...q1!, correctId: 'E' },
    { ...q1!, options: [...q1!.options.slice(0, 3), q1!.options[0]!] },
    { ...q1!, options: q1!.options.map((o) => ({ ...o, reason: '' })) },
  ])
    assert.throws(() => validateQuestions([bad]))
  assert.throws(() => validateQuestions([q1!, q1!]))
  for (const bad of [
    { q1: pick('t60') },
    { q4: unknown },
    { q1: { kind: 'unknown', guessed: true } },
    { q1: { kind: 'choice', optionId: 'a75', guessed: 1 } },
  ])
    assert.throws(() => grade(averages.questions, bad as Record<string, Answer>))
})
