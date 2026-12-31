import { reversesPermission } from './permission.ts'
import { choiceLabels } from './choices.ts'
function compact(text: string) {
  return text.normalize('NFKC').replace(/[\s“”‘’"'()[\]「」]/g, '')
}

const answerList = /정답[은이]?[:=]?(?:[A-E]|[1-5]번)(?:(?:또는|와|과|,|\/|및)(?:[A-E]|[1-5]번))+/
const assertedList = new RegExp(answerList.source + '(?:입니다|이에요|예요|이다)?$')
const deniedList = new RegExp(answerList.source + '[이가]?(?:아닙니다|아니에요|아니다|아니라)', 'g')

export function hasAmbiguousConclusion(text: string) {
  const normalized = text.replace(/[①-⑤]/g, (token) => token.normalize('NFKC') + '번')
  for (const sentence of compact(normalized).split(/[.!?。]/)) {
    if (
      assertedList.test(sentence) ||
      /(?:모두|둘다|복수|(?:[A-E]|[1-5]번|보기|선지|선택지)(?:도|역시)|[A-E](?:또는|와|과|,|\/)[A-E][이가]?)정답(?:입니다|이에요|이다)?$/.test(
        sentence,
      ) ||
      /정답[을은이]?(?:하나로)?(?:(?:결정|확정|특정|정)할수없|없|여러개|두개)(?:습니다|어요|다|입니다|예요)?$/.test(
        sentence,
      )
    )
      return true
  }
  return false
}

// 부정형 문제에서 '옳은 설명'과 '정답'은 다르므로 명시적인 채점 결론만 본다.
export function disputesSingleAnswer(
  solution: string,
  reason: string,
  explanations: string[],
  correct: number,
) {
  const sentences = (text: string) => compact(text).split(/[.!?。]/)
  if ([solution, reason, ...explanations].some(hasAmbiguousConclusion)) return true
  return explanations.some((explanation, index) =>
    sentences(explanation).some((sentence) =>
      index === correct
        ? /^(?:이(?:보기|선지|선택지)는)?(?:오답(?:입니다|이에요|이다)?|정답이아닙니다)$/.test(
            sentence,
          )
        : /^(?:이(?:보기|선지|선택지)는)?정답(?:입니다|이에요|이다)?$/.test(sentence),
    ),
  )
}

const rejected =
  /^(?:하는것|한것|할것|하기|인것|라는것|는것)?[은는이가]?(?:정답[이가은는]?)?(?:아니|아닙|아님|아닌(?!것[이은]아[니닙])|오답|틀|잘못|맞지않|옳지않|하지않|하지못|할수없(?!지않)|불가)/
const asserted =
  /^(?:하는것|한것|할것|하기|인것)?[은는이가]?(?:정답|맞[다습아]|옳[다습아]|(?:입니다|이에요|예요|이다|한다|합니다|해요)?[.!?。]*$)/

function embeddedChoice(text: string, at: number, choice: string, choices: string[]) {
  return choices.some((other) => {
    const offset = other.indexOf(choice)
    return other !== choice && offset >= 0 && offset <= at && text.startsWith(other, at - offset)
  })
}

function contradictsKey(text: string, choices: string[], correct: number, prompt: string) {
  // '정답은 A와 B가 아닙니다'의 첫 보기만 떼어 긍정문으로 읽지 않는다.
  for (const [list] of text.matchAll(deniedList)) {
    if (list.includes(choiceLabels[correct]!) || list.includes(String(correct + 1) + '번'))
      return true
  }
  text = text.replace(deniedList, '.')
  for (const [i, choice] of choices.entries()) {
    const label = choiceLabels[i]!
    for (const term of [label, String(i + 1) + '번', choice]) {
      if (!term) continue
      for (let at = text.indexOf(term); at !== -1; at = text.indexOf(term, at + term.length)) {
        const before = text.slice(0, at)
        const after = text.slice(at + term.length).replace(/^번/, '')
        if (term === label && /[a-zA-Z]$/.test(before)) continue
        if (/^\d/.test(term) && /\d\.?$/.test(before)) continue
        if (term === choice && embeddedChoice(text, at, choice, choices)) continue
        // 역산해서 지문의 수치로 돌아온 문장을 다른 정답을 단정한 것으로 읽지 않는다.
        if (
          term === choice &&
          /^-?\d+(?:\.\d+)?[가-힣a-z%]*$/i.test(choice) &&
          new RegExp('(?<![\\d.,-])' + choice.replace('.', '\\.') + '(?!\\d|\\.\\d)').test(
            compact(prompt),
          ) &&
          /(?:나누면|곱하면|더하면|빼면)(?:문제|지문)에(?:나온|제시된|주어진)[가-힣]{0,12}$/.test(
            before,
          ) &&
          !/(?:정답|결론|오답)/.test(before.slice(-18))
        )
          continue
        const negative = rejected.test(after)
        if (i === correct) {
          if (negative) return true
        } else if (
          !negative &&
          (asserted.test(after) || /(?:정답|답|결론)[은는이가]?[:=]?(?:보기|선지)?$/.test(before))
        )
          return true
      }
    }
  }
  return false
}

function terms(text: string) {
  return (text.normalize('NFKC').match(/[가-힣]+|[a-zA-Z]+|\d+(?:\.\d+)?/g) ?? [])
    .map((word) =>
      word.length <= 2
        ? word
        : word.replace(
            /(?:으로는|으로|에게|에서|이라면|이면|라면|한다|할|해|하는|해야|하면|은|는|이|가|을|를|에|로|의|만|된|이다|입니다|이에요|예요)$/,
            '',
          ),
    )
    .filter(
      (word) =>
        (word.length >= 2 || /^\d/.test(word)) &&
        !/^(?:다른|다음|없이|여부|관계없이|경우|있다|없다|있는|없는|한다|된다|합니다)$/.test(word),
    )
}

function ruleTrace(text: string) {
  // A factor explicitly declared immaterial cannot stand in for a separate condition.
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[가-힣]{2,20}\s*여부[에와과]?\s*관계없이/g, '')
    .replace(/곱하|곱해|\*/g, '×')
  const tokens = new Set(normalized.match(/[a-z]+|\d+(?:\.\d+)?|[\p{Sm}%/-]|[α-ω]/gu))
  for (const match of normalized.matchAll(/(?<![가-힣])([가-힣])[이가을를은는](?![가-힣])/g))
    tokens.add(match[1]!)
  const words = [
    ...tokens,
    ...terms(normalized).filter(
      (word) => /^[가-힣]/.test(word) && !/^(?:때문|[있없]으면)$/.test(word),
    ),
  ]
  const uses = (word: string) =>
    /^[가-힣]{2}/.test(word) ? normalized.includes(word) : tokens.has(word)
  return { words, uses }
}

function coversRules(solution: string, rules: string[], reason: string) {
  const evidence = ruleTrace(solution)
  // Keep paraphrases local so a separate finding cannot supply a missing rule.
  const linked = reason
    .split(/(?<!\d)\.|\.(?!\d)|[!?。]|(?<=[하있없않이]고)\s+/)
    .map(ruleTrace)
    .filter((clause) => clause.words.some(evidence.uses))
  return rules.every((rule) => {
    const { words } = ruleTrace(rule)
    return words.some(evidence.uses) || linked.some((clause) => words.some(clause.uses))
  })
}

function caseFacts(text: string) {
  const facts = new Map<string, Set<boolean>>()
  const record = (predicate: string, positive: boolean) => {
    const values = facts.get(predicate) ?? new Set<boolean>()
    values.add(positive)
    facts.set(predicate, values)
  }
  // Only sentence endings and explicit causes assert facts. Keep word boundaries
  // until the predicate is identified, including in "수정할 수 없다".
  const clauses = text
    .normalize('NFKC')
    .replace(/다[가는]\s*(?:정답|답)(?:입니다|이에요|이다)(?=[.!?。]|$)/g, '다')
    .split(/[.!?。]|(?<=므로|아서|어서|니까|때문에)[,\s]+/)
    // Coordinated causes can share an ending, as in "불가하고 휴관일이므로".
    .flatMap((clause) =>
      /(?:므로|아서|어서|니까|때문에)$/.test(clause) ? clause.split(/(?<=하)고\s+/) : [clause],
    )
  for (const clause of clauses) {
    const stem = clause
      .trim()
      .replace(/(?:한다|합니다|해요)$/, '하')
      .replace(/(?:으?므로|아서|어서|으?니까|기\s*때문에|습니다|어요|아요|는다|다)$/, '')
    const cause = stem.match(/(\S+)\s+때문에$/)
    if (cause) {
      record(cause[1]! + ' 있다', true)
      record(cause[1]! + '자 있다', true)
    }
    const fact = stem.match(
      /(?:^|\s)([가-힣a-zA-Z0-9]+?)[을를이가은는도]?\s*(할\s*수\s*[있없]|[있없]|하지\s*않|하|(?:불가능|불가|가능)하?)$/,
    )
    if (!fact || fact[1] === '수') continue
    const [, word, verb] = fact
    if (stem.includes(word + '하고')) continue
    if (verb === '있' || verb === '없') record(word + ' 있다', verb === '있')
    else record(word + ' 하다', !/없|않|불가/.test(verb!))
  }
  return facts
}

function reversesCondition(solution: string, reason: string) {
  const reference = caseFacts(reason)
  for (const [predicate, shown] of caseFacts(solution)) {
    const expected = reference.get(predicate)
    if (shown.size === 1 && expected?.size === 1 && shown.has(true) !== expected.has(true))
      return true
  }
  return false
}

function negatesAction(shown: string, answer: string, action: string | undefined) {
  if (!action || !/^[가-힣]+$/.test(action) || answer.includes(action + '하지않')) return false
  const context = answer
    .slice(0, answer.lastIndexOf(action))
    .split(/없이|않고/)
    .at(-1)!
    .replace(/에$/, '')
  if (!context) return false
  return shown
    .split(action)
    .some(
      (before, i, parts) =>
        i + 1 < parts.length &&
        before.replace(/에[는도]?$/, '').endsWith(context) &&
        rejected.test(parts[i + 1]!),
    )
}

export function supportsSolution(
  solution: string,
  options: string[],
  correct: number,
  reason: string,
  rules: string[],
  prompt = '',
) {
  const shown = compact(solution)
  const reference = compact(reason)
  const choices = options.map((option) =>
    compact(option)
      .replace(/[.!?。]+$/, '')
      .replace(/(?:한다|합니다|해요)$/, ''),
  )
  const answer = choices[correct]!
  const answerTerms = terms(options[correct]!)
  const outcome = answerTerms.filter(
    (word) =>
      reference.includes(word) &&
      !choices.some((choice, i) => i !== correct && choice.includes(word)),
  )
  if (
    outcome.length &&
    !outcome.some((word) => shown.includes(word)) &&
    !shown.includes(choiceLabels[correct]!)
  )
    return false
  return (
    !contradictsKey(shown, choices, correct, prompt) &&
    !contradictsKey(reference, choices, correct, prompt) &&
    !(
      choices.every((choice) => /^-?[\d,.]+[가-힣a-z%]*$/i.test(choice)) &&
      /가장(?:가까운|근접한)(?:보기|선지|선택지|값|\d)/.test(shown + ' ' + reference) &&
      !/가까|근접|근사|반올림|어림|대략|약\s*(?:몇|얼마)/.test(prompt)
    ) &&
    !negatesAction(shown, answer, answerTerms.at(-1)) &&
    !reversesCondition(solution, reason) &&
    coversRules(solution, rules, reason) &&
    !reversesPermission(rules, [solution, reason], prompt, options[correct]!)
  )
}

export function contrastEvidence(
  prompt: string,
  choices: string[],
  correct: number,
  rules: string[],
  citations: string[][],
  numeric: string[] | undefined,
) {
  const conclusion = choices[correct]!
  return choices.map((choice, i) => {
    const citation = citations[i]!.map((rule) => '“' + rule + '”').join(' ')
    if (numeric) return citation + ' ' + numeric[i]
    if (i === correct) return citation + ' 이 조건을 적용한 결과와 일치해요.'
    const notes = new Set<string>()
    for (const match of choice.matchAll(
      /(?:^|\s)([가-힣]{2,})(?:한다|합니다|하고|한다면|할|하지|해도|해서)(?=\s|[.,!?]|$)/g,
    )) {
      const term = match[1]!
      if (
        !conclusion.includes(term) &&
        !rules.some((rule) => rule.includes(term)) &&
        !prompt.includes(term)
      )
        notes.add(
          '자료와 지문에는 ‘' + term + '’ 표현이 없어요. 추가한 조건의 근거를 확인해 보세요.',
        )
    }
    return [
      citation,
      ...notes,
      '이 사례에서 자료로 뒷받침되는 결론은 ‘' + conclusion + '’이에요.',
    ].join(' ')
  })
}
