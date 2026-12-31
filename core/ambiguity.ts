import { hasAmbiguousConclusion } from './contrast.ts'
import { numericChoice } from './arithmetic.ts'
import { choiceLabels } from './choices.ts'

const multiple =
  /(?:모두|전부|해당하는\s*대로|(?:두|세|네|다섯|[2-5])\s*개)(?:를|씩)?\s*(?:고르(?:시오|세요|십시오|라)|골라\s*(?:보세요|주세요|내세요|라)|선택(?:하(?:시오|세요|십시오|라)|해\s*주세요)|택하(?:시오|세요))|\b(?:select|choose|pick)\s+(?:all\s+(?:that|which)\s+apply|(?:two|three|[2-5])\s+(?:answers?|options?|choices?)\b)/i

// Compare small, exact values. Never equate two rounded floating point approximations.
function ratio(text: string) {
  const raw = text.trim().normalize('NFKC').replaceAll('−', '-')
  const fraction = /^([+-]?\d{1,18})\s*[/⁄]\s*([1-9]\d{0,17})$/.exec(raw)
  if (fraction) return { n: BigInt(fraction[1]!), d: BigInt(fraction[2]!) }
  const plain = numericChoice(raw)?.match(/^(-?\d{1,18})(?:\.(\d{1,18}))?(%?)$/)
  if (!plain) return
  const places = plain[2] ?? ''
  return { n: BigInt(plain[1]! + places), d: 10n ** BigInt(places.length + (plain[3] ? 2 : 0)) }
}

const threshold =
  /^(?:다음 중 )?(-?\d+(?:\.\d+)?)\s*(보다 ?큰|보다 ?작은|이상인|이하인|초과인|미만인|에 ?가장 ?가까운) (?:수|값)(?:는|은|인가요|입니까)?[?？.]?$/

const multipleLabel =
  /(?:복수|중복|다중)\s*(?:응답|정답|선택)(?:이|을)?\s*(?:(?:가능|허용)(?:함|합니다|됩니다|하다)?|하세요|시오)?\s*(?:[.!):\]]|$)/

type Ambiguity = { kind: 'multiple' | 'condition' | 'note' } | { kind: 'equivalent'; index: number }

export function ambiguityReason(
  prompt: string,
  options: readonly string[],
  key?: string,
  note?: string,
): Ambiguity | undefined {
  const ask = prompt.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (multiple.test(ask) || multipleLabel.test(ask)) return { kind: 'multiple' }
  if (note && hasAmbiguousConclusion(note)) return { kind: 'note' }
  // A requested representation can make 1/2 and 2/4 distinct choices.
  const representation =
    /(?:분수|소수|퍼센트|백분율|%)(?:로|으로| 형태| 표기)|표현 방식|표기법/.test(ask)
  const values = options.map(ratio)
  if (!representation) {
    for (const [index, a] of values.entries()) {
      if (a && values.some((b, j) => j < index && b && a.n * b.d === b.n * a.d))
        return { kind: 'equivalent', index }
    }
  }
  if (!values.every((v) => v !== undefined)) return
  // Only a complete, standalone comparison is safe to evaluate without the source.
  const match = threshold.exec(ask)
  if (!match) return
  const target = ratio(match[1]!)
  if (!target) return
  const diffs = values.map((v) => ({ n: v.n * target.d - target.n * v.d, d: v.d }))
  const op = match[2]!.replaceAll(' ', '')
  const candidates = diffs.flatMap(({ n, d }, i) => {
    const ok =
      op === '에가장가까운'
        ? diffs.every((b) => n * n * b.d * b.d <= b.n * b.n * d * d)
        : op === '이상인'
          ? n >= 0
          : op === '이하인'
            ? n <= 0
            : op === '보다큰' || op === '초과인'
              ? n > 0
              : n < 0
    return ok ? [i] : []
  })
  if (candidates.length !== 1 || (key && choiceLabels[candidates[0]!] !== key))
    return { kind: 'condition' }
  return undefined
}
