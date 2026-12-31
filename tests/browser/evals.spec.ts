import { expect, test } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'
import type { StudyModel } from '../../core/model.ts'
import { cases } from '../../evals/cases.ts'
import { runWebEvaluation } from '../../evals/web.ts'
import { fixtureModel, sample } from '../import-fixture.ts'

const totals = {
  result: '40',
  prompt: '학생 다섯 명의 평균 점수가 8점입니다. 다섯 명의 총점은 몇 점인가요?',
  A: '35',
  B: '45',
  C: '40',
  D: '50',
}
const returns = {
  prompt:
    '예약자가 있는 책의 반납일은 화요일입니다. 화요일은 휴관일이고 수요일에 다시 엽니다. 규정에 맞는 처리는?',
  A: '반납일을 7일 후인 화요일로 연장한다',
  B: '반납일을 다음 개관일인 수요일로 조정한다',
  C: '반납일을 7일 후인 화요일로 연장하고 예약자에게 통보한다',
  D: '반납일을 다음 개관일인 수요일로 조정하고 예약자에게 통보한다',
}

test('the web evaluation checks both lessons, transfer questions and restored explanations', async () => {
  test.setTimeout(39000)
  const math = fixtureModel()
  const sources: unknown[] = []
  const model: StudyModel = {
    name: 'scripted',
    async generate(request, signal) {
      signal?.throwIfAborted()
      const { stage, data } = request
      const average = data.source === sample.source.text
      const nextDay = data.prompt === returns.prompt
      switch (stage) {
        case 'teach':
          sources.push(data.source)
          if (average) {
            // Keep one import in progress across reload. The second can finish immediately.
            await delay(1000, undefined, { signal })
            return math.generate(request, signal)
          }
          return {
            title: '예약과 휴관일',
            explanation: '예약이 있으면 연장할 수 없어요. 휴관일에는 다음 개관일에 반납해요.',
            comparison: '반납일 조정과 대출 연장은 서로 달라요.',
            introduction: '예약 여부와 반납일을 따로 확인해 보세요.',
          }
        case 'generate':
          return average ? totals : returns
        case 'solve':
          if (average) {
            const original = data.prompt === sample.workbook[0]!.prompt
            return {
              key: 'C',
              solution: original
                ? '평균에 사람 수를 곱하면 총점은 10점 × 4명 = 40점이에요.'
                : '평균에 사람 수를 곱하면 총점은 8점 × 5명 = 40점이에요.',
              A: original ? '평균을 사람 수로 나눈 값이에요.' : '총점보다 5점 작아요.',
              B: original ? '평균과 사람 수를 더한 값이에요.' : '총점보다 5점 커요.',
              C: '평균과 사람 수를 곱한 값이에요.',
              D: original ? '한 사람의 평균 점수예요.' : '총점보다 10점 커요.',
            }
          }
          return {
            key: 'B',
            solution: nextDay
              ? '예약자가 있어 연장할 수 없어요. 화요일은 휴관이라 다음 개관일인 수요일에 반납해요.'
              : '예약자가 있어 연장할 수 없어요. 일요일은 휴관이라 다음 개관일인 월요일에 반납해요.',
            A: nextDay ? '예약이 있어 연장할 수 없어요.' : '반납일을 앞당기지 않아요.',
            B: '연장 없이 다음 개관일에 반납해요.',
            C: '예약이 있어 연장할 수 없어요.',
            D: nextDay ? '통보 의무는 규정에 없어요.' : '휴관일에는 반납하지 않아요.',
          }
        case 'verify':
          if (data.prompt === totals.prompt || data.prompt === sample.workbook[0]!.prompt)
            return math.generate(request, signal)
          return {
            key: 'B',
            candidates: ['B'],
            supported: 'yes',
            reason: '예약이 있어 연장할 수 없어요. 휴관일이면 다음 개관일에 반납해요.',
            A: nextDay ? ['2'] : ['3'],
            B: ['2', '3'],
            C: ['2'],
            D: ['3'],
          }
        case 'revise':
          return {
            anchor: '다른 사람의 예약이 있는 책은 연장할 수 없다.',
            paragraph:
              '대출 기간을 연장할 수 있는지 먼저 예약 기록에서 확인해 보세요. 반납할 날짜는 달력에서 자료실이 문을 여는 날을 찾아 표시해 보세요.',
          }
        case 'audit':
          return { supported: 'yes', useful: 'yes' }
        default:
          throw Error('Unexpected stage: ' + stage)
      }
    },
  }
  await runWebEvaluation(model)
  expect(sources).toEqual(cases.map(({ input }) => input.source.text))
})
