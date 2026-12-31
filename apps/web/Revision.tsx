import { Prose } from './Prose.tsx'

export function Revision({
  before,
  after,
  highlight,
  inBook = false,
}: {
  before: string
  after: string
  highlight?: string | undefined
  inBook?: boolean
}) {
  before = before.trim()
  after = after.trim()
  const suffix = after.startsWith(before)
  const prefix = !suffix && after.endsWith(before)
  const text = (
    suffix ? after.slice(before.length) : prefix ? after.slice(0, -before.length) : after
  ).trim()
  return (
    <>
      {suffix ? <Prose text={before} /> : null}
      <mark className="addition">
        <strong>
          {inBook ? '헷갈린 곳 때문에 추가됐어요' : suffix || prefix ? '추가' : '수정'}
        </strong>
        <Prose text={text} highlight={highlight} />
      </mark>
      {prefix ? <Prose text={before} /> : null}
    </>
  )
}
