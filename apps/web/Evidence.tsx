import { choiceDifference, choiceLabels } from '../../core/choices.ts'
import type { Answer, Question } from '../../core/assessment.ts'
import { Prose } from './Prose.tsx'

// 예전 교재는 보기별 설명 앞에도 똑같은 원문을 붙였다. 정확히 일치하는 인용만 아래로 옮긴다.
export function optionEvidence(q: Question, answer: Answer | undefined) {
  const quotes = new Map<string, number[]>()
  const reasons = q.options.map((option, i) => {
    const entry = q.verification?.citations[i]
    const refs = Array.isArray(entry) ? entry : entry ? [entry] : []
    for (const text of new Set(refs)) {
      if (!text.trim()) continue
      const indexes = quotes.get(text) ?? []
      indexes.push(i)
      quotes.set(text, indexes)
    }
    const prefix = refs.map((text) => '“' + text + '”').join(' ')
    if (prefix && option.reason === prefix) return ''
    return prefix && option.reason.startsWith(prefix + ' ')
      ? option.reason.slice(prefix.length + 1)
      : option.reason
  })
  const correct = q.options.find((o) => o.id === q.correctId)
  const ending = '이 사례에서 자료로 뒷받침되는 결론은 ‘' + correct?.text + '’이에요.'
  const repeated = quotes.size > 0 && reasons.filter((text) => text.endsWith(ending)).length > 1
  if (repeated)
    reasons.forEach((text, i) => {
      if (text.endsWith(ending)) reasons[i] = text.slice(0, -ending.length).trimEnd()
    })
  const selected =
    answer?.kind === 'choice' && answer.optionId !== q.correctId
      ? q.options.find((o) => o.id === answer.optionId)
      : undefined
  const difference = selected && correct ? choiceDifference(selected.text, correct.text) : undefined
  return { quotes, reasons, conclusion: repeated ? ending : '', difference }
}

export function SourceQuote({ text }: { text: string }) {
  const row = text.trim()
  if (/^\|[^\n]+\|$/.test(row) && !/[\\`$]/.test(row)) {
    const cells = row.slice(1, -1).split('|')
    if (cells.length > 1 && cells.length <= 30)
      return (
        <div className="prose evidence-row" tabIndex={0} role="region" aria-label="원문 표의 한 행">
          <table>
            <tbody>
              <tr>
                {cells.map((cell, i) => (
                  <td key={i}>
                    <Prose inline text={cell.trim()} />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )
  }
  return <Prose text={text} />
}

export function Evidence({
  question,
  answer,
  quotes,
  location,
}: {
  question: Question
  answer: Answer | undefined
  quotes: Map<string, number[]>
  location: string | undefined
}) {
  const check = question.verification
  if (!check) return null
  const reason = check.reason.trim()
  const key =
    check.keySource === 'provided'
      ? reason
        ? '제공한 정답표와 대조했어요.'
        : '제공한 정답표를 기준으로 채점해요.'
      : check.keySource === 'inferred'
        ? '정답표가 없어 자료에서 답을 추론했어요.'
        : '별도 풀이와 대조했어요.'
  if (!reason && !quotes.size) return <small>{key}</small>
  return (
    <section className="verification" aria-label="정답 확인 근거">
      <div className="evidence-head">
        <strong>{reason ? 'AI의 검토 근거' : '정답 확인'}</strong>
        <small>{key}</small>
      </div>
      {reason && reason !== question.solution.trim() && <Prose text={reason} />}
      {quotes.size > 0 && (
        <>
          <div className="evidence-head">
            <strong>보기별 원문 인용</strong>
            {location && <small>{location}</small>}
          </div>
          {[...quotes].map(([text, indices]) => (
            <figure key={text}>
              <figcaption>
                {indices.map((i) => {
                  const option = question.options[i]!
                  const chosen = answer?.kind === 'choice' && answer.optionId === option.id
                  const correct = question.correctId === option.id
                  return (
                    <span
                      key={i}
                      data-chosen={chosen || undefined}
                      data-correct={correct || undefined}
                    >
                      {choiceLabels[i]}
                      {chosen && ' 내 답'}
                      {correct && ' 정답'}
                    </span>
                  )
                })}
              </figcaption>
              <blockquote>
                <SourceQuote text={text} />
              </blockquote>
            </figure>
          ))}
        </>
      )}
    </section>
  )
}
