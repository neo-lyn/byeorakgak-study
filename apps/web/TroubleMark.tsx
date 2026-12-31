import { CircleQuestionMark } from 'lucide-react'

export function TroubleMark({ size = 18 }: { size?: number }) {
  return (
    <CircleQuestionMark className="trouble-mark" size={size} aria-label="헷갈린 곳" role="img" />
  )
}
