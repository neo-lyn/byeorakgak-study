import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { command, type Chapter, type Volume } from '../client.ts'

export function usePosition(
  book: Volume,
  chapter: Chapter,
  initial: number | undefined,
  changed: boolean,
) {
  const saved = initial === undefined ? chapter.findIndex((s) => s.id === book.place?.concept) : -1
  const [resume, setResume] = useState(saved)
  const [current, setCurrent] = useState(initial ?? Math.max(0, saved))
  const passages = useRef<(HTMLElement | null)[]>([])
  const concept = chapter[current]!.id
  function jump(index: number) {
    const section = passages.current[index]
    if (!section) return
    setCurrent(index)
    section.querySelector('h2')?.focus({ preventScroll: true })
    section.scrollIntoView({ block: 'start' })
  }
  useLayoutEffect(() => {
    const target = initial ?? saved
    if (target < 0) return
    if (initial === undefined && saved === 0) return
    jump(target)
    if (changed) {
      const addition = passages.current[target]?.querySelector('.addition')
      if (addition && addition.getBoundingClientRect().bottom > window.innerHeight - 24)
        addition.scrollIntoView({ block: 'start' })
    }
  }, [initial, saved, changed])

  useEffect(() => {
    function observe() {
      // Track a narrow band below the sticky header, including long paragraphs.
      const line = Math.min(128, Math.floor(window.innerHeight / 3))
      const observer = new IntersectionObserver(
        () => {
          const index = passages.current.findLastIndex(
            (el) => el && el.getBoundingClientRect().top <= line + 1,
          )
          setCurrent(Math.max(0, index))
        },
        { rootMargin: '-' + line + 'px 0px -' + (window.innerHeight - line - 2) + 'px 0px' },
      )
      for (const element of passages.current) if (element) observer.observe(element)
      return observer
    }
    let observer = observe()
    function resize() {
      observer.disconnect()
      observer = observe()
    }
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [])
  const save = useEffectEvent(() => {
    void command('place', { lesson: book.id, concept }).catch(() => {})
  })
  useEffect(() => {
    const timer = setTimeout(() => save(), 2000)
    return () => clearTimeout(timer)
  }, [book.id, concept])
  useEffect(() => {
    const leave = () => save()
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [])
  return { current, passages, jump, resume, dismiss: () => setResume(-1) }
}
