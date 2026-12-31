import assert from 'node:assert/strict'
import { test } from 'node:test'
import { comparableChoice, hasFalseEquation, numericReasons } from '../core/arithmetic.ts'

test('decimal addition and subtraction do not lose the difference between close values', () => {
  for (const formula of [
    '1.001 − 1 = 0.001',
    '0.3001점 - 0.3점 = 0.0001점',
    '-1.001 + 1 = -0.001',
    '.5 + 1 = 1.5',
    '1 × .75 = .75',
  ])
    assert.equal(hasFalseEquation(formula), false, formula)
  for (const formula of ['2 × .3 = .7', '1000000000.0001 - 1000000000 = 0.0002'])
    assert.equal(hasFalseEquation(formula), true, formula)
  assert.match(
    numericReasons(['0.001점', '0.002점'], 0, '1.001점 - 1점 = 0.001점')![1]!,
    /0\.001점만큼/,
  )
})

test('thousands separators and same-unit quantities cannot conceal clear mistakes', () => {
  for (const formula of [
    '1,200원 + 300원 = 1,600원',
    '500원 × 3개 = 1,400원',
    '1,234.50 + 1,000.25 = 2,234.74',
    '1.2kg + 0.3kg = 1.6kg',
    '20 cm - 3 cm = 16 cm',
    '2 × 3 = 4kg',
  ])
    assert.equal(hasFalseEquation(formula), true, formula)
  assert.equal(hasFalseEquation('1,234.50 + 1,000.25 = 2,234.75'), false)
})

test('partial expressions, unit conversions and scientific notation are not binary decimal equations', () => {
  for (const formula of [
    '1.2kg + 300g = 1.5kg',
    '100cm + 200cm = 3m',
    '2 × 3 = 4kg + 2kg',
    '10원 × 4개 = 0.004만원',
    '9 × 10 = 9e1',
    '1e3 + 2 = 1002',
    '5 + 3 × 2 = 11',
    '2 × 3 = 4 + 2',
  ])
    assert.equal(hasFalseEquation(formula), false, formula)
})

test('an unrelated result with a different unit cannot substantiate a numerical choice', () => {
  assert.equal(numericReasons(['2점', '3점'], 0, '1kg + 1kg = 2kg'), undefined)
  assert.equal(numericReasons(['12원', '13원'], 0, '3 × 4 = 12개'), undefined)
})

test('the numeric practice result and its four choices share unit and decimal normalization', () => {
  for (const [a, b] of [
    ['1,250.0원', '1250원'],
    ['.50kg', '0.5 kg'],
    ['30.00 세', '30세'],
    ['-0.0권', '0권'],
  ] as const)
    assert.equal(comparableChoice(a), comparableChoice(b))
  for (const [a, b] of [
    ['1,00원', '100원'],
    ['1kg', '1g'],
    ['1,2', '12'],
    ['20cm', '20m'],
  ] as const)
    assert.notEqual(comparableChoice(a), comparableChoice(b))
})

test('a list marker must not obscure an arithmetic error on either side of a newline', () => {
  for (const formula of [
    '- 1 + 2 = 4',
    '  * 1 + 2 = 4',
    '1 + 2 = 4\n- 설명',
    '근거\n- 3개 + 2개 = 4개',
  ])
    assert.equal(hasFalseEquation(formula), true, formula)
  assert.equal(hasFalseEquation('-1 + 2 = 1'), false)
})

test('a subtracted quantity in a longer expression is not a standalone negative operand', () => {
  for (const formula of ['3개-1개+2개=4개', '3cm -1cm + 2cm = 4cm', '3점-1점×2=1점'])
    assert.equal(hasFalseEquation(formula), false, formula)
  assert.equal(hasFalseEquation('이때 -1개+2개=4개'), true)
})

test('remainders, superscripts, fractions and roots are not misread as two-operand equations', () => {
  for (const formula of [
    '7 ÷ 2 = 3 … 1',
    '7 ÷ 2 = 3 ... 1',
    '7 ÷ 2 = 3 나머지 1',
    '2² + 1 = 5',
    '3 × 2² = 12',
    '½ × 4 = 2',
    '√9 + 1 = 4',
  ])
    assert.equal(hasFalseEquation(formula), false, formula)
  for (const formula of ['7 ÷ 2 = 4', '2 + 1 = 5', '3 × 2 = 12'])
    assert.equal(hasFalseEquation(formula), true, formula)
})
