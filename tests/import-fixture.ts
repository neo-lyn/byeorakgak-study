import type { StudyModel } from '../core/model.ts'
import { cases } from '../evals/cases.ts'
export const sample = cases[0]!.input
export function fixtureModel(): StudyModel {
  return {
    name: 'synthetic',
    async generate({ stage, data }, signal) {
      await new Promise((resolve) => setTimeout(resolve, 8))
      signal?.throwIfAborted()
      switch (stage) {
        case 'teach':
          return {
            title: '평균의 의미',
            explanation: '평균을 인원수만큼 더하면 총점이 됩니다.',
            comparison: '평균이 같아도 인원이 다르면 총점은 달라집니다.',
            introduction: '먼저 인원을 확인하세요.',
          }
        case 'generate':
          return {
            ...(data.numeric ? { result: '40점' } : {}),
            prompt: '다섯 명의 평균은 8점입니다. 총점은?',
            A: '4점',
            B: '32점',
            C: '40점',
            D: '16점',
          }
        case 'solve':
          return {
            key: 'C',
            solution: '평균에 사람 수를 곱하면 총점은 40점이에요.',
            A: '작습니다.',
            B: '부족합니다.',
            C: '총점입니다.',
            D: '더 작습니다.',
          }
        case 'verify': {
          const rules = data.rules as Record<string, string> | undefined
          const ref =
            Object.keys(rules ?? {}).find((id) => rules?.[id]?.startsWith('총점은')) ?? '3'
          return {
            reason: '인원과 평균을 곱하면 40점이에요.',
            key: 'C',
            candidates: ['C'],
            supported: 'yes',
            A: [ref],
            B: [ref],
            C: [ref],
            D: [ref],
          }
        }
        default:
          throw Error('unexpected')
      }
    },
  }
}
