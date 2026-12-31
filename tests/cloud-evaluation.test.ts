import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OllamaCloud } from '../adapters/ollama-cloud.ts'
import { fixtureModel } from './import-fixture.ts'
import { evaluateCloud } from '../evals/cloud.ts'

test('evaluation opens no configuration without exactly one explicit confirmation', async () => {
  let reads = 0
  for (const args of [[], ['--confirm', 'x'], ['--confirm', '--confirm'], ['--help']]) {
    const result = await evaluateCloud(args, () => {
      reads++
      return undefined
    })
    assert.equal(result.status, 'blocked')
  }
  assert.equal(reads, 0)
})

function synthetic(failure?: 'rubric' | 'audit' | 'http' | 'conflict') {
  const stages = [
    'teach',
    'solve',
    'verify',
    'generate',
    'solve',
    'verify',
    'revise',
    'audit',
  ] as const
  let count = 0
  const model = fixtureModel()
  const cloud = new OllamaCloud('private-key', async (_, init) => {
    const stage = stages[count++]!
    if (failure === 'http' && stage === 'revise')
      return new Response('private-body', { status: 429 })
    const data = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
    const output =
      stage === 'revise'
        ? {
            anchor: '다른 사람의 예약이 있는 책은 연장할 수 없다.',
            paragraph:
              '반납 날짜의 조정과 대출 기간 연장을 따로 살펴보세요. 달력에서 반납일을 짚고, 문이 닫혀 있으면 다음에 문을 여는 날까지 손가락을 옮겨 보세요.',
          }
        : stage === 'audit'
          ? { supported: failure === 'audit' ? 'no' : 'yes', useful: 'yes' }
          : await model.generate({ stage, data, system: '', schema: {} })
    if (count === 3 && failure === 'conflict') Object.assign(output as object, { key: 'A' })
    if (count === 2 && failure !== 'rubric')
      Object.assign(output as object, {
        solution: '평균에 사람 수를 곱하면 총점은 10 × 4 = 40점이에요.',
      })
    return Response.json({
      done: true,
      message: { role: 'assistant', content: JSON.stringify(output) },
    })
  })
  return { cloud, count: () => count }
}

test('one approval exercises eight synthetic calls, both grades and both restores', async () => {
  const { cloud, count } = synthetic()
  const result = await evaluateCloud(['--confirm'], () => cloud)
  assert.equal(result.status, 'passed', JSON.stringify(result))
  assert.equal(count(), 8)
  assert.deepEqual(result.restored, [3, 3])
})

test('held quality and transport errors are distinct and do not print untrusted content', async () => {
  for (const failure of ['rubric', 'audit', 'http'] as const) {
    const { cloud, count } = synthetic(failure)
    const result = await evaluateCloud(['--confirm'], () => cloud)
    assert.equal(result.status, failure === 'http' ? 'failed' : 'held', JSON.stringify(result))
    assert.ok(count() <= 8)
    assert.doesNotMatch(JSON.stringify(result), /private|손가락/)
    assert.match(
      result.issues.join(' '),
      failure === 'http' ? /revise/ : failure === 'audit' ? /audit/ : /총점 계산/,
    )
  }
})

test('a conflicting key stops the evaluation before generating or changing a book', async () => {
  const { cloud, count } = synthetic('conflict')
  const result = await evaluateCloud(['--confirm'], () => cloud)
  assert.equal(result.status, 'held')
  assert.equal(count(), 3)
  assert.deepEqual(result.restored, [])
  assert.match(result.issues.join(' '), /verify.*key_conflict/)
})
