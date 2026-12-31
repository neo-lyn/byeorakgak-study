import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateQuestions, type Question } from '../core/assessment.ts'
import { averages, loans, sampling } from '../examples/lessons.ts'
import { authoredCases } from '../examples/review-cases.ts'

test('each assessed example concept has two fresh, independently gradable transfer cases', () => {
  for (const lesson of [averages, loans, sampling]) {
    const questions: Question[] = [...lesson.questions, ...lesson.sections.map((s) => s.followUp)]
    for (const concept of new Set(lesson.questions.map((q) => q.conceptId))) {
      const cases = authoredCases(structuredClone(lesson), concept)
      assert.ok(cases.length >= 2)
      for (const q of cases) {
        assert.equal(q.conceptId, concept)
        assert.equal(q.origin, 'generated')
        assert.equal(q.number, 1)
        assert.match(q.id, /^case-/)
        assert.equal(q.options.length, 4)
        assert.equal(new Set(q.options.map((o) => o.reason)).size, 4)
      }
      questions.push(...cases)
      assert.deepEqual(authoredCases(lesson, concept), cases)
    }
    validateQuestions(questions)
    const prompts = questions.map((q) => q.prompt)
    assert.equal(new Set(prompts).size, prompts.length)
  }
})

test('matching lesson and concept IDs cannot supply cases for different material', () => {
  const changed = structuredClone(averages)
  changed.sections[0]!.rule = '다른 규칙'
  assert.deepEqual(authoredCases(changed, 'combine'), [])
  assert.deepEqual(authoredCases(averages, 'due'), [])
})

test('combined averages use the size of each group and support recovering a missing subgroup mean', () => {
  const cases = authoredCases(averages, 'combine')
  const answers = new Map(
    cases.map((q) => [q.id, q.options.find((o) => o.id === q.correctId)?.text]),
  )
  assert.equal(answers.get('case-queue'), '7분')
  assert.equal(answers.get('case-studio'), '14장')
})
