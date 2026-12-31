import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StudyStore } from '../adapters/study-store.ts'
import { validateQuestions, type Question } from '../core/assessment.ts'
import { parseMarkup } from '../core/markup.ts'
import { sampling } from '../examples/lessons.ts'

function tableRows(text: string) {
  const table = parseMarkup(text).find((block) => block.type === 'table')
  assert.ok(table)
  return table.rows.map((row) =>
    row.map((cell) => {
      assert.equal(cell.length, 1)
      const value = cell[0]!
      assert.ok(value.type === 'text')
      return value.text
    }),
  )
}

function means(text: string) {
  const rows = tableRows(text).slice(1)
  assert.equal(rows.length, 2)
  const [first, second] = rows.map((row) => {
    assert.equal(row.length, 4)
    return { size: Number(row[1]), sample: Number(row[2]), mean: Number(row[3]) }
  })
  const { size: a, sample: n, mean: x } = first!
  const { size: b, sample: m, mean: y } = second!
  assert.ok(n > 0 && n <= a && m > 0 && m <= b)
  return {
    population: (a * x + b * y) / (a + b),
    sample: (n * x + m * y) / (n + m),
    simple: (x + y) / 2,
    reversed: (b * x + a * y) / (a + b),
    reversedSample: (m * x + n * y) / (n + m),
  }
}

function marked(question: Question) {
  return question.options.find((o) => o.id === question.correctId)!.text
}

test('sampling links each question to the quoted rule and renders the comparison and estimator', () => {
  assert.equal(sampling.course, '표본조사')
  assert.equal(sampling.chapter, '전체를 대신할 표본 뽑기')
  assert.deepEqual(
    sampling.sections.map((s) => s.title),
    ['층화와 집락', '묶음의 크기로 가중하기'],
  )
  assert.deepEqual(
    sampling.questions.map((q) => q.number),
    [1, 2, 3, 4, 5],
  )
  assert.ok(sampling.questions.some((q) => q.prompt.endsWith('옳지 않은 것은?')))
  const all = [...sampling.questions, ...sampling.sections.map((s) => s.followUp)]
  validateQuestions(all)
  for (const q of all) {
    const section = sampling.sections.find((s) => s.id === q.conceptId)!
    assert.ok(section.source.quote.trim() && section.rule.includes(section.source.quote))
  }
  const [groups, weights] = sampling.sections
  assert.deepEqual(
    tableRows(groups!.rule)
      .slice(1)
      .map((row) => row[0]),
    ['무엇을 뽑나', '묶음 안', '묶음끼리', '주된 이유'],
  )
  assert.ok(
    parseMarkup(weights!.rule).some(
      (block) =>
        block.type === 'paragraph' &&
        block.children.some(
          (node) =>
            node.type === 'math' && node.text === String.raw`\bar{y}_{st}=\sum_h W_h\,\bar{y}_h`,
        ),
    ),
  )
  const worked = means(weights!.rule)
  assert.equal(worked.population, 7)
  assert.equal(worked.simple, 6)
  assert.equal(worked.sample, worked.simple)
  assert.ok(weights!.rule.includes('= ' + worked.population + '회'))
  assert.ok(weights!.rule.includes(worked.simple + '회'))
})

test('the two questions use the same order data and distinguish four weighting mistakes', () => {
  const [, , estimate, mistake] = sampling.questions
  assert.ok(estimate?.passage)
  assert.equal(estimate.passage, mistake!.passage)
  const { population, sample, simple, reversed, reversedSample } = means(estimate.passage)
  assert.equal(new Set([population, sample, simple, reversed, reversedSample]).size, 5)
  assert.equal(marked(estimate), population + '분')
  assert.ok(estimate.solution.includes('= ' + population + '분'))
  assert.deepEqual(
    estimate.options.map((o) => o.text).sort(),
    [population, simple, sample, reversed].map((v) => v + '분').sort(),
  )
  assert.equal(marked(mistake!), '표본 건수로 가중했어요. ' + sample + '분이 나왔어요.')
  for (const [i, value] of [simple, sample, reversed, reversedSample].entries()) {
    const option = mistake!.options[i]!
    assert.ok(option.reason.includes('= ' + value + '분'))
    assert.equal(option.text.includes(value + '분'), option.id === mistake!.correctId)
  }
})

test('sampling drafts hide explanations and both concepts support revision and fresh practice', (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(sampling)
  const draft = store.start('sampling')
  assert.deepEqual(store.resume(draft.id), draft)
  assert.equal(draft.items.length, 5)
  assert.ok(draft.items[2]?.passage)
  assert.equal(draft.items[2].passage, draft.items[3]?.passage)
  assert.doesNotMatch(
    JSON.stringify([draft, store.library()]),
    /correctId|solution|reason|conceptId|층화와 집락|묶음의 크기로 가중하기/,
  )
  assert.throws(() => store.book('sampling'), /풀이/)
  assert.throws(() => store.solutions('sampling'), /풀이/)
  assert.throws(() => store.history('sampling'), /풀이/)
  for (const [cursor, q] of sampling.questions.entries()) {
    const optionId =
      cursor === 0 || cursor === 2 ? q.options.find((o) => o.id !== q.correctId)!.id : q.correctId
    store.save(draft.id, cursor, {
      cursor,
      questionId: q.id,
      answer: { kind: 'choice', optionId, guessed: false },
    })
  }
  store.submit(draft.id, draft.items.length, draft.id)
  assert.equal(store.result(draft.id).counts.incorrect, 2)
  for (const section of sampling.sections) {
    const patch = store.proposals(draft.id).find((p) => p.conceptId === section.id)!
    assert.equal(patch.action, 'revise')
    assert.ok(patch.after?.includes(section.enrichment.comparison))
    store.apply(draft.id, section.id, patch.base, patch.previewId)
    const saved = store.book('sampling').find((s) => s.id === section.id)!
    assert.equal(saved.explanation, patch.after)
    assert.equal(saved.rule, section.rule)
    assert.deepEqual(saved.source, section.source)
    assert.deepEqual(saved.practice, { attempt: draft.id })
    const practice = store.followUp(draft.id, section.id)
    assert.throws(() => store.review(draft.id), /풀이/)
    assert.doesNotMatch(JSON.stringify(practice), /correctId|solution|reason/)
    const q = section.followUp
    assert.equal(practice.items[0]?.prompt, q.prompt)
    assert.ok(!draft.items.some((item) => item.prompt === q.prompt))
    store.save(practice.id, 0, {
      cursor: 0,
      questionId: q.id,
      answer: { kind: 'choice', optionId: q.correctId, guessed: false },
    })
    store.submit(practice.id, 1, practice.id)
    assert.equal(store.result(practice.id).counts.correct, 1)
    assert.equal(store.book('sampling').find((s) => s.id === section.id)?.trouble, null)
  }
})
