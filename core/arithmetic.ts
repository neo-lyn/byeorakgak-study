// Check only explicit binary equalities. Skip parts of longer expressions.
const decimal = String.raw`(-?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))`
const units = '점|명|개|원|kg|g|km|cm|mm|m'
const quantity = decimal + '(?:\\s*(' + units + '))?'
const previousQuantity = new RegExp('\\d\\s*(?:' + units + '|%)?\\s*$')
const equality = new RegExp(
  quantity + String.raw`\s*([×*÷/+-])\s*` + quantity + '\\s*=\\s*' + quantity,
  'g',
)

export function comparableChoice(value: string) {
  return numericChoice(value) ?? value.trim().normalize('NFKC')
}

export function numericChoice(value: string) {
  const normalized = value
    .trim()
    .normalize('NFKC')
    .replace(/^([+-]?)\.(?=\d)/, '$10.')
  const parsed = normalized.match(
    /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?\s*([가-힣]{1,3}|%|cm|mm|km|m|kg|g)?$/i,
  )
  if (!parsed) return
  const whole = parsed[2]!.replaceAll(',', '').replace(/^0+(?=\d)/, '')
  const fraction = (parsed[3] ?? '').replace(/0+$/, '')
  const sign = parsed[1] === '-' && (whole !== '0' || fraction) ? '-' : ''
  return sign + whole + (fraction ? '.' + fraction : '') + (parsed[4] ?? '')
}

// 가까운 두 소수의 차이는 결과에 대한 상대 오차가 커질 수 있어 자릿수를 맞춰 비교한다.
function validSum(a: string, op: string, b: string, result: string) {
  const places = Math.max(...[a, b, result].map((s) => s.split('.')[1]?.length ?? 0))
  function scaled(value: string) {
    const [whole, fraction = ''] = value.split('.')
    return BigInt(whole + fraction.padEnd(places, '0'))
  }
  return scaled(a) + (op === '+' ? scaled(b) : -scaled(b)) === scaled(result)
}

function* equations(text: string) {
  const normalized = text
    // NFKC가 2²를 22로 바꾸기 전에 지수임을 남긴다.
    .replace(/[⁰¹²³⁴-⁹]+/g, (digits) => '^' + digits)
    .normalize('NFKC')
    .replace(/^[ \t]*[-*][ \t]+/gm, '• ')
    .replaceAll('−', '-')
  for (const match of normalized.matchAll(equality)) {
    const left = normalized.slice(0, match.index)
    const right = normalized.slice(match.index + match[0].length).trimStart()
    if (
      (match[0].startsWith('-') && previousQuantity.test(left)) ||
      /(?:\d[.,eE]?|[×*÷/+^⁄√∛-]\s*)$/.test(left) ||
      /^(?:[×*÷/+^%-]|[.,]\d|[eE][+-]?\d|[만억천]\s*원|\.{2,}|·{2,}|나머지)/.test(right)
    )
      continue
    const [, lhs, first, op, rhs, second, total, unit] = match
    const sum = op === '+' || op === '-'
    // 길이와 무게는 단위 환산이 필요 없는 덧셈과 뺄셈만 판정한다.
    if (
      [first, second].some((u) => u && /^[a-z]/.test(u)) &&
      (!sum || first !== second || second !== unit)
    )
      continue
    const a = lhs!.replaceAll(',', '')
    const b = rhs!.replaceAll(',', '')
    const shown = total!.replaceAll(',', '')
    const result = Number(shown)
    if (sum) {
      yield { invalid: !validSum(a, op, b, shown), result, unit }
      continue
    }
    const expected = op === '×' || op === '*' ? Number(a) * Number(b) : Number(a) / Number(b)
    const invalid =
      !Number.isFinite(expected) ||
      !Number.isFinite(result) ||
      Math.abs(expected - result) >
        Number.EPSILON * 4 * Math.max(Math.abs(expected), Math.abs(result))
    yield { invalid, result, unit }
  }
}
export function hasFalseEquation(text: string) {
  return [...equations(text)].some((row) => row.invalid)
}

/** Numeric alternatives can be compared directly, without guessing the learner's mistake. */
export function numericReasons(choices: string[], correct: number, solution: string) {
  const values = choices.map((s) => s.trim().match(/^(-?\d{1,9}(?:\.\d{1,4})?)\s*(점|명|개|원)?$/))
  const answer = values[correct]
  if (!answer || !values.every((v) => v && v[2] === answer[2])) return
  const rows = [...equations(solution)]
  if (
    rows.some((r) => r.invalid) ||
    !rows.some(
      (r) => r.result === Number(answer[1]) && (!r.unit || !answer[2] || r.unit === answer[2]),
    )
  )
    return
  const scaled = values.map((v) => Math.round(Number(v![1]) * 10000))
  if (new Set(scaled).size !== scaled.length) return
  const expected = scaled[correct]!
  return scaled.map((v) => {
    if (v === expected) return '위 식의 계산 결과는 ' + choices[correct] + '입니다.'
    const gap = Math.abs(v - expected) / 10000
    return (
      '계산 결과인 ' +
      choices[correct] +
      '보다 ' +
      gap +
      (answer[2] ?? '') +
      '만큼 ' +
      (v > expected ? '큽니다.' : '작습니다.')
    )
  })
}
