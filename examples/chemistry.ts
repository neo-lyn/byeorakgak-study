import type { Lesson } from '../core/book.ts'
import type { Question } from '../core/assessment.ts'

const water = {
  id: 'water',
  number: 1,
  origin: 'workbook',
  conceptId: 'ratio',
  prompt:
    '2H₂ + O₂ → 2H₂O\n수소 분자 4개와 산소 분자 3개가 있습니다. 물 분자는 최대 몇 개 만들어질까요?',
  options: [
    {
      id: 'a',
      text: '2개',
      reason: '한 묶음에서 생기는 물의 개수예요. 수소 분자가 두 개 더 있어요.',
    },
    {
      id: 'b',
      text: '3개',
      reason: '산소 분자 수를 그대로 세었어요. 산소 분자 하나에서 물 분자 두 개가 생겨요.',
    },
    { id: 'c', text: '4개', reason: '수소 분자 4개와 산소 분자 2개가 반응해요.' },
    { id: 'd', text: '6개', reason: '물 분자 6개를 만들려면 수소 분자도 6개가 필요해요.' },
  ],
  correctId: 'c',
  solution:
    '수소 2개와 산소 1개가 한 묶음입니다. 두 묶음이 반응하면 물 분자 4개가 생기고 산소 분자 1개가 남아요.',
} satisfies Question

const ammonia = {
  id: 'ammonia',
  number: 1,
  origin: 'generated',
  conceptId: 'ratio',
  prompt:
    'N₂ + 3H₂ → 2NH₃\n질소 분자 2개와 수소 분자 9개가 있습니다. 암모니아 분자는 최대 몇 개 만들어질까요?',
  options: [
    { id: 'a', text: '2개', reason: '한 묶음에서 생기는 개수예요. 한 묶음을 더 만들 수 있어요.' },
    { id: 'b', text: '3개', reason: '수소만 보면 세 묶음이지만 질소는 두 묶음 분량이에요.' },
    { id: 'c', text: '4개', reason: '두 묶음에서 암모니아가 두 개씩 생겨요.' },
    { id: 'd', text: '6개', reason: '세 묶음을 만들려면 질소 분자가 한 개 더 필요해요.' },
  ],
  correctId: 'c',
  solution:
    '질소 2개와 수소 6개가 두 묶음으로 반응합니다. 암모니아 분자 4개가 생기고 수소 분자 3개가 남아요.',
} satisfies Question

export const chemistry = {
  id: 'chemistry',
  course: '고등학교 화학',
  chapter: '반응식으로 분자 수 세기',
  sections: [
    {
      id: 'ratio',
      title: '화학 반응식의 계수비',
      source: {
        location: '화학 노트 · 1쪽',
        quote: '화학 반응식에서 각 물질의 계수비는 반응하거나 생성되는 입자 수의 비와 같다.',
      },
      rule: '2H₂ + O₂ → 2H₂O에서 수소, 산소, 물의 분자 수 비는 2 : 1 : 2입니다.',
      explanation: '화학식 앞의 큰 숫자는 분자 수를 나타내요. 앞에 숫자가 없으면 1로 읽어요.',
      enrichment: {
        comparison:
          '물 분자 두 개를 만들 때마다 수소 분자 두 개와 산소 분자 한 개를 묶어 보세요. 수소 네 개를 다 쓰면 산소가 한 개 남아도 더는 물을 만들 수 없어요.',
        introduction:
          '각 분자 수를 반응식 앞의 계수로 나눠 보세요. 질소는 2 ÷ 1 = 2묶음, 수소는 9 ÷ 3 = 3묶음입니다. 둘 중 더 적은 두 묶음만 반응할 수 있어요.',
      },
      followUp: ammonia,
    },
  ],
  questions: [water],
} satisfies Lesson
