import type { StudyModel } from '../core/model.ts'

export const rule = '각 줄의 개수가 같으면 한 줄의 개수에 줄 수를 곱해 전체 개수를 구한다.'
export const caption = '사진 아래에 촬영 날짜를 적는다.'
export const note = `${rule}
${caption}

1. 게시판에 사진을 한 줄에 4장씩 3줄 붙였습니다. 사진은 모두 몇 장인가요?
① 7장 ② 8장 ③ 12장 ④ 16장
정답 ③`

export const next = {
  prompt: '강당에 한 줄에 6석씩 5줄이 있습니다. 좌석은 모두 몇 석인가요?',
  A: '11석',
  B: '30석',
  C: '24석',
  D: '36석',
}
export const addition =
  '줄 수만큼 네모를 그리고 각 칸에 한 줄의 개수를 적어 보세요. 줄 수를 따로 더하지 말고 칸 안에 적은 수만 더하세요.'

// 원문 번호와 후보 목록을 각각 바꿔 같은 정답에 대한 검증을 재현한다.
export function scripted(firstCitation: '1' | '2', firstCandidates: string[] = ['C']): StudyModel {
  return {
    name: 'offline-script',
    async generate({ stage, data }) {
      const follow = data.prompt === next.prompt
      switch (stage) {
        case 'teach':
          return {
            title: '같은 수가 반복될 때',
            explanation: '줄마다 개수가 같으면 곱셈으로 전체 개수를 구할 수 있어요.',
            comparison: '한 줄의 개수는 묶음의 크기이고, 줄 수는 묶음의 개수예요.',
            introduction: '모든 줄에 같은 수가 있는지 먼저 확인하세요.',
          }
        case 'generate':
          return { ...next, result: '30석' }
        case 'solve':
          return follow
            ? {
                key: 'B',
                solution: '한 줄의 개수에 줄 수를 곱하면 6 × 5 = 30석입니다.',
                A: '두 수를 더했어요.',
                B: '모든 줄을 셌어요.',
                C: '한 줄을 뺐어요.',
                D: '한 줄을 더 셌어요.',
              }
            : {
                key: 'C',
                solution: '한 줄의 개수에 줄 수를 곱하면 4 × 3 = 12장입니다.',
                A: '두 수를 더했어요.',
                B: '두 줄만 셌어요.',
                C: '세 줄을 모두 셌어요.',
                D: '네 줄을 셌어요.',
              }
        case 'verify':
          return {
            key: follow ? 'B' : 'C',
            reason: follow
              ? '한 줄에 6석씩 5줄이므로 30석입니다.'
              : '한 줄에 4장씩 3줄이므로 12장입니다.',
            candidates: follow ? ['B'] : firstCandidates,
            supported: 'yes',
            A: ['1'],
            B: ['1'],
            C: [follow ? '1' : firstCitation],
            D: ['1'],
          }
        case 'revise':
          return { anchor: rule, paragraph: addition }
        case 'audit':
          return { supported: 'yes', useful: 'yes' }
        default:
          throw new Error('예상하지 않은 생성 단계입니다.')
      }
    },
  }
}
