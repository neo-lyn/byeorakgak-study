// Match only explicit permission statements. Conditional, quoted and reported
// claims do not assert the permission themselves.
function permission(sentence: string) {
  const text = sentence
    .trim()
    .replace(/(?:^|\s)예외\s*없이\s+/g, ' ')
    .trimStart()
    .replace(/(?:입니다|이에요|예요)$/, '')
  const match =
    /(?:^|\s)([가-힣]{2,16}?)(?:할\s*수\s*([있없])(?:다|습니다|어요|으므로)|[이가은는을를]?\s*(불가능|가능|불가|금지|허용)(?:하다|한다|합니다|해요|된다|됩니다|이다)?)$/.exec(
      text,
    )
  if (!match) return
  return {
    subject: text
      .slice(0, match.index)
      .replace(/\s+자유롭게$/, '')
      .replace(/(?:[은는]|(?<!어)도)$/, ''),
    action: match[1]!,
    allowed: match[2] === '있' || match[3] === '가능' || match[3] === '허용',
  }
}

// Only a negative selection request changes the meaning of the chosen answer.
// A negative condition earlier in the question is still part of the facts.
export function reversesPermission(
  rules: string[],
  statements: string[],
  prompt = '',
  option = '',
) {
  const question = prompt
    .trim()
    .replace(/[.?!？。]+$/, '')
    .trimEnd()
  if (
    /(?:잘못된|틀린|아닌|않은|거리가\s*먼|부적절한|예외에\s*해당하는)\s*(?:것|설명|내용|문장|선지|보기|항목|사례|경우)(?:은|는|인가요|입니까|[을를]\s*\S+)?$/.test(
      question,
    )
  )
    return false
  const sources = rules.map((rule) => permission(rule.trim().replace(/[.。]$/, '')))
  const asked = permission(
    prompt.replace(/있나요[?？]$/, '있다').replace(/가능한가요[?？]$/, '가능하다'),
  )
  return sources.some((source) => {
    if (!source?.subject) return false
    const opposite = sources.filter(
      (other) => other?.action === source.action && other.allowed !== source.allowed,
    )
    if (opposite.some((other) => other?.subject === source.subject)) return false
    const direct = asked?.subject === source.subject && asked.action === source.action
    // A short option may rely on a separate exception in the question. The
    // explanation must still respect any condition it restates explicitly.
    return (
      statements.some((text) => conflicts(source, text, direct, !opposite.length)) ||
      (!!option && (direct || !opposite.length) && conflicts(source, option, direct, false))
    )
  })
}

function conflicts(
  source: NonNullable<ReturnType<typeof permission>>,
  text: string,
  direct: boolean,
  allowAbbreviation: boolean,
) {
  const sentences = text.split(/[.!。]\s*/)
  for (const [i, sentence] of sentences.entries()) {
    const claim = permission(sentence)
    if (!claim || source.action !== claim.action || source.allowed === claim.allowed) continue
    // In "…할 수 있으므로 … 가능", use the premise only when the final
    // assertion repeats its action and polarity, not when correcting a misconception.
    if (claim.subject.endsWith('으므로')) {
      const premise = permission(claim.subject)
      if (
        premise?.action === claim.action &&
        premise.allowed === claim.allowed &&
        premise.subject === source.subject
      )
        return true
    }
    if (claim.subject && claim.subject === source.subject) return true
    // A bare option can inherit the subject only from a direct permission question.
    if (!claim.subject && direct) return true
    if (!allowAbbreviation) continue
    // Allow an abbreviated concessive only when the preceding sentence
    // explicitly identifies the whole subject of the cited rule.
    const prior = sentences[i - 1]
    if (
      prior?.includes(source.subject + '인지') &&
      !/다른|별도|대신|경우|예외|에만|한해|제외/.test(claim.subject)
    ) {
      const condition =
        /^([가-힣]+[이가]) ([있없])어도(?: (?:[가-힣]{2,8} )?[가-힣]{1,8}[을를])?$/.exec(
          claim.subject,
        )
      if (condition && source.subject.includes(condition[1]! + ' ' + condition[2]! + '는 '))
        return true
    }
  }
  return false
}
