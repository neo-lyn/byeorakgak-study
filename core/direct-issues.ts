import type { Issue } from './build.ts'

const messages: Partial<Record<Issue['code'], string>> = {
  ambiguous: '정답이 하나가 되도록 질문, 보기와 정답표를 확인해 주세요.',
  key_conflict: '정답표가 있어야 바로 채점할 수 있어요.',
  answer_mark: '문제와 보기에서 정답 표시를 지워 주세요.',
  malformed: '번호가 겹치거나 같은 보기가 있는지 확인해 주세요.',
}

export function directIssueMessage(issues: readonly Issue[]) {
  for (const [code, message] of Object.entries(messages)) {
    const numbers = issues.flatMap((i) => (i.code === code && i.number ? [i.number + '번'] : []))
    if (numbers.length) return numbers.join(', ') + ' · ' + message
  }
  if (issues.some((i) => i.code === 'unreadable')) return '빈 쪽이나 이미지를 글로 채워 주세요.'
  return '원문과 문제를 다시 확인해 주세요.'
}
