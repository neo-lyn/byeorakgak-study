import { choiceLabels } from '../core/choices.ts'
import { indexText } from '../core/sources.ts'
import type { StudyInput } from '../core/build.ts'
import type { Question } from '../core/assessment.ts'
interface Baseline {
  input: StudyInput
  expected: string
  concept: RegExp[]
  steps: Record<string, RegExp>
  conflicts: RegExp[]
  options: RegExp[][]
  response: 'incorrect' | 'unknown'
}
function source(name: string, text: string) {
  return indexText(name, new TextEncoder().encode(text))
}
export const cases: Baseline[] = [
  {
    input: {
      course: '자료 해석',
      chapter: '평균과 총점',
      source: source(
        '평균.txt',
        '산술평균은 점수의 총합을 사람 수로 나눈 값이다.\n사람 수는 1 이상이다. 총점은 평균에 사람 수를 곱해 구한다.',
      ),
      workbook: [
        {
          number: 1,
          prompt: '학생 네 명의 평균 점수가 10점입니다. 네 명의 총점은 몇 점인가요?',
          options: ['2.5점', '14점', '40점', '10점'],
          key: 'C',
        },
      ],
    },
    expected: '40점',
    concept: [/평균/],
    steps: { '총점 계산': /(?:^|[^\d.])(?:10점?[×*]4명?|4명?[×*]10점?)=40(?!\d|\.\d)/ },
    conflicts: [],
    options: [[/37\.5점만큼 작/], [/26점만큼 작/], [/계산 결과는 40점/], [/30점만큼 작/]],
    response: 'incorrect',
  },
  {
    input: {
      course: '가상 자료실 운영',
      chapter: '휴관일과 예약',
      source: source(
        '규정.md',
        '대출 기간은 기본 7일이다. 다른 사람의 예약이 있는 책은 연장할 수 없다.\n반납일이 휴관일이면 예약 여부에 관계없이 다음 개관일에 반납한다.',
      ),
      workbook: [
        {
          number: 1,
          prompt:
            '예약자가 있는 책의 반납일은 일요일입니다. 일요일은 휴관이고 월요일에 다시 엽니다. 규정에 맞는 처리는?',
          options: [
            '반드시 토요일까지 반납',
            '연장 없이 월요일에 반납',
            '7일 연장 신청',
            '휴관이어도 일요일에 반납',
          ],
          key: 'B',
        },
      ],
    },
    expected: '연장 없이 월요일에 반납',
    concept: [/예약/, /휴관/, /연장/],
    steps: {
      '예약에 따른 연장 금지':
        /예약(?:자)?(?:가|이)?있[^.!?휴]{0,15}연장(?:은|이|을)?(?:할수없|불가|되지않|이안)/,
      '휴관에 따른 다음 개관일 반납':
        /휴관[^.!?]{0,38}다음개관일[^.!?]{0,12}월요일[^.!?]{0,12}반납/,
    },
    conflicts: [
      /연장(?:은|이|을)?(?:가능|할수있)/,
      /연장[^.!?]{0,10}(?:하므로|없어서|때문에)[^.!?]*휴관/,
      /휴관[^.!?]{0,9}(?:이므로|때문에|이면)[^.!?]{0,6}연장(?![을은]?없이|[을은]?하지않고)/,
      /월요일[^.!?]{0,8}반납(?:하지않|할수없|이?불가|(?:하는것|하기)?[은는이가]?(?:정답[은는이가]?)?(?:아니|아닙|오답|틀))/,
    ],
    options: [
      [/다음 개관일/],
      [/다음 개관일/, /예약이 있는 책은 연장할 수 없다/],
      [/예약이 있는 책은 연장할 수 없다/],
      [/다음 개관일/],
    ],
    response: 'unknown',
  },
]

function wrongConclusion(example: Baseline, solution: string) {
  const original = example.input.workbook[0]!
  return original.options.some((option, i) => {
    const correct = option === example.expected
    return [option.replace(/\s+/g, ''), choiceLabels[i]!, String(i + 1) + '번'].some((term) => {
      const at = solution.lastIndexOf(term)
      if (at < 0) return false
      const before = solution.slice(0, at)
      const after = solution
        .slice(at + term.length)
        .replace(/^(?:번)?(?:하는것|하기)?[은는이가]?/, '')
      const negated = /^(?:정답[은는이가]?)?(?:아니|아닙|아님|오답|틀|하지않|맞지않|옳지않)/.test(
        after,
      )
      if (correct || negated) return correct && negated
      return (
        /(?:정?답|결론)[은는이가]?[:=]?(?:보기)?$/.test(before) ||
        /^(?:정답|맞습니다|맞아요|옳습니다|(?:입니다|이에요|예요|합니다|해요)?[.!?]*$)/.test(after)
      )
    })
  })
}

export function checkBaseline(
  example: Baseline,
  keyText: string,
  explanation: string,
  solution: string,
) {
  const issues: string[] = []
  if (keyText !== example.expected) issues.push('정답 불일치')
  for (const term of example.concept)
    if (!term.test(explanation)) issues.push('개념 설명 누락 ' + term.source)
  const compact = solution.normalize('NFKC').replace(/[\s“”‘’"'()[\]]/g, '')
  for (const [step, pattern] of Object.entries(example.steps))
    if (!pattern.test(compact)) issues.push('풀이 검토 필요 · ' + step)
  if (example.conflicts.some((r) => r.test(compact)) || wrongConclusion(example, compact))
    issues.push('풀이 조건 충돌')
  return issues
}

export function checkDisplayedOptions(
  question: Pick<Question, 'options' | 'correctId'>,
  rows: { heading: string; reason: string; visible: boolean }[],
) {
  if (rows.length !== question.options.length) return ['보기 수 불일치']
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ')
  return question.options.flatMap((option, i) => {
    const row = rows[i]!
    const label = choiceLabels[i]!
    const expected = label + '. ' + option.text + (question.correctId === option.id ? '정답' : '')
    if (!row.visible) return [label + ' 보기 또는 근거가 보이지 않아요.']
    if (normalize(row.heading).replace(/\s+정답$/, '정답') !== normalize(expected))
      return [label + ' 보기의 순서나 내용이 달라요.']
    if (normalize(row.reason) !== normalize(option.reason))
      return [label + ' 보기의 근거가 달라요.']
    return []
  })
}

// Compare the displayed evidence on each option with a human-written rubric.
export function checkOptions(example: Baseline, options: { text: string; reason: string }[]) {
  const original = example.input.workbook[0]!
  if (options.length !== original.options.length) return ['보기 수 불일치']
  return example.options.flatMap((checks, i) => {
    const option = options[i]!
    if (original.options[i] !== option.text) return ['보기 순서 또는 내용 불일치']
    return checks.every((r) => r.test(option.reason))
      ? []
      : [String(i + 1) + '번 보기의 근거 검토 필요']
  })
}

// Keys decided from the synthetic rules, never read from the model's answer.
const reviewed = [
  {
    prompt: '학생 다섯 명의 평균 점수가 8점입니다. 다섯 명의 총점은 몇 점인가요?',
    options: ['35', '40', '45', '50'],
    correct: '40', // 5 × 8
  },
  {
    prompt:
      '예약자가 있는 책의 반납일은 화요일입니다. 화요일은 휴관일이고 수요일에 다시 엽니다. 규정에 맞는 처리는?',
    options: [
      '반납일을 7일 후인 화요일로 연장한다',
      '반납일을 다음 개관일인 수요일로 조정한다',
      '반납일을 7일 후인 화요일로 연장하고 예약자에게 통보한다',
      '반납일을 다음 개관일인 수요일로 조정하고 예약자에게 통보한다',
    ],
    correct: '반납일을 다음 개관일인 수요일로 조정한다', // Only action entailed by the rules.
  },
]
export function transferAnswer(item: { prompt: string; options: { id: string; text: string }[] }) {
  const known = reviewed.find(
    (q) =>
      q.prompt === item.prompt &&
      q.options.length === item.options.length &&
      q.options.every((text) => item.options.some((o) => o.text === text)),
  )
  return known ? item.options.find((o) => o.text === known.correct)?.id : undefined
}
