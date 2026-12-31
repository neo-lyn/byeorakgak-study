export type Route =
  | { type: 'library' }
  | { type: 'import' }
  | { type: 'book'; lesson: string; concept?: string }
  | { type: 'exam' | 'result'; id: string }

export function parseRoute(hash: string): Route {
  const library = { type: 'library' } as const
  if (hash === '#/import') return { type: 'import' }
  const match = /^#\/(book|exam|result)\/([^/]+)(?:\/([^/]+))?$/.exec(hash)
  if (!match) return library
  const [, kind, raw, extra] = match
  try {
    const id = decodeURIComponent(raw!)
    const concept = extra && decodeURIComponent(extra)
    for (const segment of [id, concept]) {
      if (
        segment !== undefined &&
        (!/^[\p{L}\p{N}\p{M}_.:-]+$/u.test(segment) || segment === '.' || segment === '..')
      )
        return library
    }
    if (kind === 'book') return { type: 'book', lesson: id, ...(concept ? { concept } : {}) }
    if ((kind === 'exam' || kind === 'result') && !concept) return { type: kind, id }
  } catch {
    return library
  }
  return library
}

export function address(route: Route) {
  switch (route.type) {
    case 'library':
      return '#/'
    case 'import':
      return '#/import'
    case 'book':
      return (
        '#/book/' +
        encodeURIComponent(route.lesson) +
        (route.concept ? '/' + encodeURIComponent(route.concept) : '')
      )
    default:
      return '#/' + route.type + '/' + encodeURIComponent(route.id)
  }
}
