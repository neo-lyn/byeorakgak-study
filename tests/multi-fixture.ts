import { fixtureModel, sample } from './import-fixture.ts'
import { indexText } from '../core/sources.ts'
import type { StudyModel } from '../core/model.ts'
const text = '## 하나\n' + sample.source.text + '\n## 둘\n' + sample.source.text
export const multi = {
  ...sample,
  source: indexText('범위.md', Buffer.from(text)),
  workbook: [1, 2].map((section) => ({
    ...sample.workbook[0]!,
    number: section,
    section,
    prompt: section + '반 ' + sample.workbook[0]!.prompt,
  })),
}
export function chapterModel(fail?: number, events: number[] = []) {
  const fake = fixtureModel()
  let unit = 0
  const model: StudyModel = {
    name: 'multi',
    async generate(req, signal) {
      if (req.stage === 'teach') {
        unit = String(req.data.source).includes('## 하나') ? 1 : 2
        events.push(unit)
        if (fail === unit) throw Error('offline')
      }
      const raw = (await fake.generate(req, signal)) as Record<string, string>
      if (req.stage === 'generate')
        return { ...raw, prompt: (unit === 1 ? '가반' : '나반') + ' ' + raw.prompt }
      return raw
    },
  }
  return { model, events }
}
