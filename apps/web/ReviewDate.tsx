import type { ReviewSchedule } from '../../core/review-schedule.ts'

function monthDay(due: string) {
  const [, month, day] = due.split('-')
  return Number(month) + '월 ' + Number(day) + '일'
}

export function reviewLabel({ days, due }: ReviewSchedule) {
  if (days < 0) return -days + '일 밀린 복습'
  if (days === 0) return '오늘 복습'
  return '다음 복습 ' + monthDay(due)
}

export function ReviewDate({
  review,
  absolute = false,
}: {
  review: ReviewSchedule | null | undefined
  absolute?: boolean
}) {
  if (!review) return null
  return (
    <time dateTime={review.due}>
      {absolute ? '복습일 ' + monthDay(review.due) : reviewLabel(review)}
    </time>
  )
}
