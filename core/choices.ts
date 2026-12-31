import { comparableChoice } from './arithmetic.ts'

export const choiceLabels = ['A', 'B', 'C', 'D', 'E'] as const
export type ChoiceKey = (typeof choiceLabels)[number]

export function supportedCount(count: number) {
  return count === 4 || count === 5
}

export function isChoiceKey(key: unknown, count: number): key is ChoiceKey {
  return choiceLabels.some((label, i) => i < count && label === key)
}

export function distinctChoices(options: string[]) {
  return (
    supportedCount(options.length) &&
    options.every((o) => o.trim()) &&
    new Set(options.map(comparableChoice)).size === options.length
  )
}

export function examKeys(count: number) {
  return count === 5 ? 'ABCDEF' : 'ABCDE'
}

// 단순한 위치 인수만 비교한다. 중첩 호출·변수·이름 붙은 인수는 해석하지 않는다.
function argumentDifference(selected: string, correct: string) {
  const call = /^([a-zA-Z_]\w*)\s*\(([^()]+)\)$/
  const a = call.exec(selected.trim())
  const b = call.exec(correct.trim())
  if (!a || !b || a[1] !== b[1]) return
  const split = (s: string) => s.split(',').map((v) => v.trim())
  const left = split(a[2]!)
  const right = split(b[2]!)
  if (
    left.length !== right.length ||
    left.length > 5 ||
    ![...left, ...right].every((v) => /^-?\d+(?:\.\d+)?$/.test(v))
  )
    return
  const changed = left.flatMap((v, i) =>
    comparableChoice(v) === comparableChoice(right[i]!) ? [] : [i],
  )
  if (changed.length !== 1) return
  const index = changed[0]!
  return {
    kind: 'argument' as const,
    index,
    selected: left[index]!,
    correct: right[index]!,
    shared: left.filter((_, i) => i !== index),
  }
}

// 순서가 있는 보기에서 같은 자리에 있는 한 항목만 달라질 때 비교한다.
// 구분 방식이 다르거나 문장 중간에 쉼표가 한 번 나온 경우에는 추론하지 않는다.
export function choiceDifference(selected: string, correct: string) {
  const argument = argumentDifference(selected, correct)
  if (argument) return argument
  // 괄호 안의 쉼표와 인라인 수식은 목록 구분자가 아닐 수 있다.
  if ([selected, correct].some((item) => /[()[\]{}<>"'“”‘’$`\n]/.test(item))) return
  const separator = /(\s+[–—→]\s+|,\s+)/u
  const split = (text: string) =>
    text
      .trim()
      .split(separator)
      .map((part) => part.trim())
  const parts = split(selected)
  const answer = split(correct)
  if (
    parts.length < 3 ||
    parts.length !== answer.length ||
    (parts[1] === ',' &&
      (parts.length < 5 ||
        [...parts, ...answer].some(
          (part) => part.length > 48 || /[.!?。]|(?:합니다|습니다|세요)$/.test(part),
        ))) ||
    parts.some((part, i) => !part || !answer[i] || (i % 2 && part !== parts[1]))
  )
    return
  const at = parts.findIndex((part, i) => part !== answer[i])
  if (at < 0 || at % 2 || parts.some((part, i) => i !== at && part !== answer[i])) return
  return {
    index: at / 2,
    selected: parts[at]!,
    correct: answer[at]!,
    shared: parts.filter((_, i) => i % 2 === 0 && i !== at),
  }
}
