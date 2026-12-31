export class BadInput extends Error {}

export function fields(
  value: unknown,
  ...names: string[]
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== names.length ||
    names.some((k) => !Object.hasOwn(value, k))
  )
    throw new BadInput()
}
export function text(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 2000 ||
    !value.isWellFormed() ||
    value.includes('\0')
  )
    throw new BadInput()
  return value
}
export function index(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new BadInput()
  return value
}
