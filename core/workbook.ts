import { splitNotes } from './notes.ts'

export function parseWorkbook(text: string) {
  const { items, problems } = splitNotes(text, 'workbook')
  return { items, problems }
}
