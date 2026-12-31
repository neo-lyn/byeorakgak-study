import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, RotateCcw, Minimize2, Maximize2, MousePointerClick } from 'lucide-react'

const accept = 'dialog.confirm[open] .primary'
const submit = '.exam-nav .primary'
// Each step shows one short title. The second line appears only when it adds something.
const steps = {
  welcome: ['.intro .secondary', '예시 교재를 열어 보세요', '노란 테두리만 따라 누르면 돼요.'],
  read: [
    '.screen-tools .primary',
    '수소 2개와 산소 1개가 한 묶음',
    '다 읽었으면 ‘풀어 보기’를 누르세요.',
  ],
  start: [accept, '시험을 시작해요'],
  water: [
    '.exam-option:nth-child(2) .pick',
    '일부러 ‘3개’를 골라 보세요',
    '틀리면 교재가 어떻게 바뀌는지 볼게요.',
  ],
  submitWater: [submit, '이제 제출해요'],
  confirmWater: [accept, '채점해 볼까요?'],
  mistake: ['.change .text-action', '정답은 4개였어요', '왜 틀렸는지 열어 보세요.'],
  compare: ['.comparison footer .primary', '노란 문단이 새 설명이에요', '읽고 교재에 넣어 주세요.'],
  revised: ['.reading-note button', '교재에 설명이 남았어요', '같은 원리로 새 문제를 풀어요.'],
  ammonia: ['.exam-option:nth-child(3) .pick', '두 묶음이니까 ‘4개’예요'],
  submitAmmonia: [submit, '이번에도 제출해요'],
  confirmAmmonia: [accept, '채점해 볼까요?'],
  score: ['.topbar .brand', '내일 한 번 더 풀어요', '이제 로고를 눌러 서재로 가세요.'],
  library: ['.add-book', '이제 내 노트 차례예요'],
  openNote: ['.drop-file', '화학 노트를 열어 보세요', '체험판에서는 예시 노트가 열려요.'],
  moveQuestions: ['#move-questions', '문제 6개를 찾았어요', '눌러서 본문과 나눠 주세요.'],
  makeBook: ['.make-book .primary', '교재 만들기, 마지막이에요', '정답이 있어 AI 없이 채점돼요.'],
} satisfies Record<string, [string, string, string?]>
const parts: [string, Step[]][] = [
  ['첫 문제 풀기', ['welcome', 'read', 'start', 'water', 'submitWater', 'confirmWater']],
  ['오답 고치기', ['mistake', 'compare', 'revised']],
  ['새 문제 풀기', ['ammonia', 'submitAmmonia', 'confirmAmmonia', 'score']],
  ['내 노트 넣기', ['library', 'openNote', 'moveQuestions', 'makeBook']],
]
export type Step = keyof typeof steps
export type Navigate = (step: Step | 'finish') => void
const order = Object.keys(steps) as Step[]
function current(scene: Step): Step {
  if (document.querySelector('#added-questions')) return 'makeBook'
  const water = scene === 'water' || scene === 'submitWater'
  if (document.querySelector('dialog.confirm[open]'))
    return scene === 'start' ? scene : water ? 'confirmWater' : 'confirmAmmonia'
  if (document.querySelector('.comparison')) return 'compare'
  if (document.querySelector('.exam')) {
    const answered = document.querySelector('.pick[aria-pressed=true]')
    if (water) return answered ? 'submitWater' : 'water'
    return answered ? 'submitAmmonia' : 'ammonia'
  }
  return scene
}
// Text the bubble should leave readable while it points at a button.
const reading =
  '#prompt,.molecules,.exam-option,.change p,.comparison mark,.chapter .addition,.summary h1,.confirm h2,.confirm p,.detected-questions'
function overlap(a: DOMRect, b: DOMRect) {
  return (
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  )
}
function position(button: HTMLElement, tip: HTMLElement) {
  const rect = button.getBoundingClientRect()
  const bar = button.closest('.topbar,dialog') ? null : document.querySelector('.topbar')
  const ceiling = bar?.getBoundingClientRect().bottom ?? 0
  const outOfView = rect.bottom <= ceiling || rect.top >= innerHeight
  tip.style.visibility = outOfView ? 'hidden' : ''
  if (outOfView) return
  const width = tip.offsetWidth,
    height = tip.offsetHeight
  const pad = 12,
    gap = 21
  const maxX = innerWidth - width - pad,
    maxY = innerHeight - height - pad
  const cx = rect.left + rect.width / 2,
    cy = rect.top + rect.height / 2
  const constrain = (n: number, max: number) => Math.max(pad, Math.min(n, max))
  const x = constrain(cx - width / 2, maxX),
    y = constrain(cy - height / 2, maxY)
  // The edge is the side of the bubble that carries the pointer.
  const beside = [
    { edge: 'left', left: rect.right + gap, top: y },
    { edge: 'right', left: rect.left - gap - width, top: y },
  ]
  const stacked = [
    { edge: 'top', left: x, top: rect.bottom + gap },
    { edge: 'bottom', left: x, top: rect.top - gap - height },
  ]
  const wide = innerWidth >= 1050 && !button.closest('.welcome,.reading-note,.topbar')
  const near = wide ? [...beside, ...stacked] : [...stacked, ...beside]
  const docked = [maxY, ceiling + pad].flatMap((top) =>
    [maxX, pad].map((left) => ({ edge: 'none', left, top })),
  )
  const texts = [...(button.closest('dialog') ?? document).querySelectorAll(reading)]
    .filter((element) => !element.contains(button))
    .map((element) => element.getBoundingClientRect())
  const target = new DOMRect(rect.x - 14, rect.y - 14, rect.width + 28, rect.height + 28)
  let best = { edge: 'none', left: x, top: cy < innerHeight / 2 ? maxY : pad }
  let least = Infinity
  for (const place of [...near, ...docked]) {
    const box = new DOMRect(place.left, place.top, width, height)
    const fits =
      place.left >= pad && place.left <= maxX && place.top >= pad && place.top <= maxY + 1
    if (!fits || overlap(box, target)) continue
    // Stay beside the button unless moving away uncovers a meaningful amount of text.
    const cost =
      texts.reduce((sum, text) => sum + overlap(box, text), 0) + (place.edge === 'none' ? 1500 : 0)
    if (cost < least) {
      least = cost
      best = place
    }
  }
  const pin =
    best.edge === 'left' || best.edge === 'right'
      ? Math.max(19, Math.min(height - 19, cy - best.top))
      : Math.max(20, Math.min(width - 20, cx - best.left))
  tip.style.setProperty('--pin', pin + 'px')
  tip.style.left = best.left + 'px'
  tip.style.top = best.top + 'px'
  tip.dataset.edge = best.edge
}
export function Coach({
  scene,
  go,
  importFrom,
}: {
  scene: Step
  go: Navigate
  importFrom: 'welcome' | 'library'
}) {
  const [stage, setStage] = useState(scene)
  const index = order.indexOf(stage)
  const [compact, setCompact] = useState(false)
  const coach = useRef<HTMLElement>(null)
  const [selector, title, detail]: [string, string, string?] = steps[stage]
  const part = parts.findIndex(([, stages]) => stages.includes(stage))
  const [partName, stages] = parts[part]!
  const [host, setHost] = useState<Element>(document.body)
  useLayoutEffect(() => {
    const root = document.getElementById('app')!
    function sync() {
      setStage(current(scene))
      setHost(document.querySelector('dialog.confirm[open]') ?? document.body)
    }
    sync()
    const observe = new MutationObserver(sync)
    observe.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-pressed', 'open'],
    })
    return () => observe.disconnect()
  }, [scene])
  useLayoutEffect(() => {
    let target: HTMLElement | null = null
    let frame = 0
    const tip = coach.current!
    const root = document.getElementById('app')!
    root.dataset.guide = stage
    const space = () => root.style.setProperty('--coach-space', tip.offsetHeight + 28 + 'px')
    function align() {
      if (target) {
        space()
        position(target, tip)
      }
    }
    function focus() {
      target = document.querySelector<HTMLElement>(selector)
      if (!target) return
      space()
      target.dataset.focus = 'true'
      target.setAttribute('aria-describedby', 'guide-detail')
      target.focus({ preventScroll: true })
      const rect = target.getBoundingClientRect()
      const sticky = target.closest('.topbar,dialog')
      const gap = tip.offsetHeight + 40 + (target.matches('.pick') ? 70 : 0)
      const reserve =
        target.matches('.make-book .primary') ||
        (innerWidth < 1050 &&
          target.matches(
            '.pick,.change button,.reading-note button,.drop-file,#move-questions,.intro .secondary',
          ))
      if (reserve && innerHeight > gap + 200) {
        window.scrollBy(
          0,
          Math.min(rect.top - 125, Math.max(0, Math.ceil(rect.bottom + gap - innerHeight))),
        )
      } else if (
        !sticky &&
        (rect.top < 72 ||
          rect.bottom > innerHeight - 18 ||
          (innerWidth < 900 &&
            rect.top < tip.offsetHeight + 24 &&
            innerHeight - rect.bottom < tip.offsetHeight + 24))
      ) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
      align()
    }
    frame = requestAnimationFrame(focus)
    const pending = new MutationObserver(() => {
      if (!target?.isConnected && document.querySelector(selector)) {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(focus)
      }
    })
    pending.observe(root, { childList: true, subtree: true })
    const resize = new ResizeObserver(align)
    resize.observe(tip)
    resize.observe(root)
    const resizeWindow = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(focus)
    }
    window.addEventListener('resize', resizeWindow)
    window.addEventListener('scroll', align, true)
    function limit(e: Event) {
      if (!(e.target instanceof Element) || !target) return
      const control = e.target.closest('button,input,label,a,summary')
      if (
        !control ||
        control === target ||
        control.closest('.coach,.topbar .menu-anchor,.demo,dialog .secondary,.comparison .pair') ||
        control.matches('summary')
      )
        return
      if (stage === 'welcome' && control.closest('.intro')) return
      e.stopPropagation()
      e.preventDefault()
      focus()
    }
    function keys(event: KeyboardEvent) {
      if (!target || event.metaKey || event.altKey || event.ctrlKey) return
      if (event.key === 'Escape' && !document.querySelector('dialog[open],.menu') && index > 0) {
        event.stopPropagation()
        back()
      }
      if (document.querySelector('.exam') && /^[a-eg]$/i.test(event.key)) {
        event.stopPropagation()
        if (
          (stage === 'water' && event.key.toLowerCase() === 'b') ||
          (stage === 'ammonia' && event.key.toLowerCase() === 'c')
        )
          target.click()
      }
    }
    document.addEventListener('click', limit, true)
    document.addEventListener('keydown', keys, true)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      pending.disconnect()
      root.removeAttribute('data-guide')
      root.style.removeProperty('--coach-space')
      window.removeEventListener('resize', resizeWindow)
      window.removeEventListener('scroll', align, true)
      document.removeEventListener('click', limit, true)
      document.removeEventListener('keydown', keys, true)
      target?.removeAttribute('data-focus')
      target?.removeAttribute('aria-describedby')
    }
  }, [stage, selector, go, host, importFrom])
  function back() {
    if (selector === accept) document.querySelector<HTMLButtonElement>('dialog .secondary')?.click()
    else if (stage === 'mistake') go('submitWater')
    else if (stage === 'score') go('submitAmmonia')
    else if (stage === 'openNote') go(importFrom)
    else go(order[index - 1] ?? 'welcome')
  }
  return createPortal(
    <aside className="coach" ref={coach} aria-label="사용법 따라 하기">
      <header>
        <b>
          <MousePointerClick size={17} />
          {partName}
        </b>
        <span>
          {part + 1} / {parts.length}
        </span>
        <button
          aria-label={compact ? '안내 펼치기' : '안내 접기'}
          onClick={() => setCompact(!compact)}
        >
          {compact ? <Maximize2 size={16} /> : <Minimize2 size={16} />}
        </button>
      </header>
      <div id="guide-detail" role="status" aria-atomic="true">
        <strong>{title}</strong>
        {!compact && detail && <p>{detail}</p>}
      </div>
      {!compact && (
        <div className="guide-nav">
          <button onClick={back} disabled={stage === 'welcome'} aria-label="이전 단계">
            <ArrowLeft size={15} />
            이전
          </button>
          <div className="guide-progress">
            {parts.map(([name], i) => {
              const done = i < part ? 1 : i > part ? 0 : (stages.indexOf(stage) + 1) / stages.length
              return (
                <span key={name}>
                  <i style={{ width: done * 100 + '%' }} />
                </span>
              )
            })}
          </div>
          <button onClick={() => go('welcome')}>
            <RotateCcw size={14} />
            처음부터
          </button>
        </div>
      )}
    </aside>,
    host,
  )
}
