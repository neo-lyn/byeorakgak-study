import type { chemistryTour } from '../../scripts/chemistry-tour.ts'
import { nextReview, reviewStatus } from '../../core/review-schedule.ts'

export const isDemo = true
export const lesson: ReturnType<typeof chemistryTour> = JSON.parse(
  document.getElementById('lesson')!.textContent!,
)
const now = Date.now()
const tomorrow = reviewStatus(nextReview(undefined, now, 'uncertain'), now)
for (const { result } of [lesson.water, lesson.ammonia]) {
  result.book.sections[0]!.review = tomorrow
  result.chapter[0]!.review = tomorrow
}
lesson.revised.chapter[0]!.review = tomorrow

// This module replaces the HTTP client only in the standalone tour.
export async function command(name: string, data: { id?: string } = {}) {
  switch (name) {
    case 'place':
    case 'submit':
    case 'apply':
      return
    case 'localAI':
      return { configured: false }
    case 'library':
      return [lesson.ammonia.result.book]
    case 'imports':
      return { jobs: [], local: { configured: false }, cloud: false }
    case 'save':
      return data.id === lesson.water.blank.id ? lesson.water.selected : lesson.ammonia.selected
    case 'book':
      return lesson.revised.chapter
    default:
      throw new Error('안내에 표시된 기능만 체험할 수 있어요.')
  }
}
export async function uploadPdf() {
  throw new Error('체험판에서는 예시 노트만 사용합니다.')
}
