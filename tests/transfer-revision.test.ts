import assert from 'node:assert/strict'
import { test } from 'node:test'
import { grade, type Answer } from '../core/assessment.ts'
import { propose } from '../core/revision.ts'
import { averages } from '../examples/lessons.ts'

const section = averages.sections[1]!
const question = section.followUp

for (const answer of [
  { kind: 'choice', optionId: 'p5', guessed: false },
  { kind: 'unknown' },
] satisfies Answer[]) {
  test(`repeated ${answer.kind} on transfer adds the unused explanation only once`, () => {
    const review = grade([question], { [question.id]: answer }).reviews[0]!
    const first = propose(section, section.explanation, review)
    assert.equal(first.action, 'revise')
    const second = propose(section, first.after, review, true)
    assert.equal(second.action, 'revise')
    assert.equal(second.before, first.after)
    assert.notEqual(second.reason, first.reason)
    assert.equal(
      second.after,
      [section.enrichment.introduction, section.explanation, section.enrichment.comparison].join(
        '\n\n',
      ),
    )
    assert.equal(propose(section, second.after, review, true).action, 'recheck')
  })
}

test('a guessed correct transfer answer never triggers another addition', () => {
  const review = grade([question], {
    [question.id]: { kind: 'choice', optionId: 'p6', guessed: true },
  }).reviews[0]!
  assert.equal(propose(section, section.enrichment.introduction, review, true).action, 'recheck')
})
