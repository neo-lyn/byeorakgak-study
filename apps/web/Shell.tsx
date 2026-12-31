import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Monitor, Moon, SlidersHorizontal, Sun } from 'lucide-react'
import { command, type Volume } from './client.ts'

export async function downloadMarkdown(book: Volume) {
  const text = await command<string>('export', { lesson: book.id })
  const link = document.createElement('a')
  link.download = book.chapter + '.md'
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

const themes = { system: '기기 설정 따르기', light: '밝게', dark: '어둡게' }
const sizes = { '18': '보통', '20': '크게', '23': '아주 크게' }
const device = matchMedia('(prefers-color-scheme: dark)')
function preference(name: string, options: object, fallback: string) {
  try {
    const value = localStorage.getItem(name)
    if (value && Object.hasOwn(options, value)) return value
  } catch {}
  return fallback
}
let theme = preference('bg.theme.v1', themes, 'system')
let reading = preference('bg.reading.v1', sizes, '18')
function applySettings() {
  const root = document.documentElement
  root.dataset.theme = theme === 'system' ? (device.matches ? 'dark' : 'light') : theme
  root.dataset.reading = reading
}
applySettings()
device.addEventListener('change', applySettings)

export function Menu({
  label,
  icon,
  children,
}: {
  label: string
  icon: ReactNode
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const button = trigger.current
    const menu = panel.current
    if (!open || !button || !menu) return
    const bar = document.querySelector('.topbar')
    const position = () => {
      const rect = button.getBoundingClientRect()
      const top = bar?.getBoundingClientRect().bottom ?? 0
      const above = rect.top - top - 12
      const below = window.innerHeight - rect.bottom - 12
      const flip = below < menu.scrollHeight + 2 && above > below
      menu.dataset.side = flip ? 'above' : 'below'
      menu.style.maxHeight = Math.max(88, flip ? above : below) + 'px'
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position)
    }
  }, [open])
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return
    wrapper.current
      ?.querySelector<HTMLElement>('.menu input:checked, .menu button:enabled')
      ?.focus({ preventScroll: true })
    function outside(event: Event) {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return (
    <div
      className="menu-anchor"
      ref={wrapper}
      onKeyDown={(e) => {
        if (!open) return
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
      }}
    >
      <button
        ref={trigger}
        className="icon"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {icon}
      </button>
      {open && (
        <div ref={panel} className="menu" role="group" aria-label={label}>
          {children(close)}
        </div>
      )}
    </div>
  )
}

type Notices = { license: string; notices: string }
function Settings({ files }: { files: Notices | undefined }) {
  const groups = [
    { title: '글자 크기', key: 'bg.reading.v1', options: sizes },
    { title: '화면', key: 'bg.theme.v1', options: themes },
  ]
  return (
    <Menu
      label="보기 설정"
      icon={
        <>
          <SlidersHorizontal size={18} aria-hidden="true" />
          <span className="settings-label">보기 설정</span>
        </>
      }
    >
      {() => (
        <>
          {groups.map((group) => (
            <fieldset key={group.key} className="view-options">
              <legend>{group.title}</legend>
              <div>
                {Object.entries(group.options).map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      aria-label={label}
                      name={group.key}
                      value={value}
                      defaultChecked={(group.options === themes ? theme : reading) === value}
                      onChange={() => {
                        if (group.options === themes) theme = value
                        else reading = value
                        applySettings()
                        try {
                          localStorage.setItem(group.key, value)
                        } catch {}
                      }}
                    />
                    {value === 'system' && <Monitor size={16} aria-hidden="true" />}
                    {value === 'light' && <Sun size={16} aria-hidden="true" />}
                    {value === 'dark' && <Moon size={16} aria-hidden="true" />}
                    {value === 'system' ? '기기 설정' : label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <p className="notices">
            <a
              href={files?.license ?? '/LICENSE'}
              download={files ? 'LICENSE.txt' : undefined}
              target="_blank"
              rel="noreferrer"
            >
              벼락각 라이선스
            </a>
            <a
              href={files?.notices ?? '/THIRD_PARTY_NOTICES.md'}
              download={files ? 'THIRD_PARTY_NOTICES.txt' : undefined}
              target="_blank"
              rel="noreferrer"
            >
              외부 소프트웨어·글꼴 고지
            </a>
          </p>
        </>
      )}
    </Menu>
  )
}

const Slot = createContext<HTMLDivElement | null>(null)
export function ScreenTools({ children, className }: { children: ReactNode; className?: string }) {
  const slot = useContext(Slot)
  return (
    slot && createPortal(className ? <div className={className}>{children}</div> : children, slot)
  )
}

export function Shell({
  children,
  home,
  busy,
  files,
}: {
  children: ReactNode
  home: () => void
  busy: boolean
  files?: Notices
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!busy) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), 150)
    return () => clearTimeout(timer)
  }, [busy])
  return (
    <>
      <button className="skip" onClick={() => document.getElementById('content')?.focus()}>
        본문으로 이동
      </button>
      <header className="topbar">
        <button className="brand" onClick={home} aria-label="벼락각 서재">
          <svg aria-hidden="true" width="32" height="32" viewBox="0 0 64 64" strokeLinejoin="round">
            <path
              fill="var(--flag)"
              d="M14 0H50A14 14 0 0 1 64 14V50A14 14 0 0 1 50 64H14A14 14 0 0 1 0 50V14A14 14 0 0 1 14 0Z"
            />
            <path
              fill="#1c1f24"
              stroke="#1c1f24"
              strokeWidth="4"
              d="M10 14L32 20L54 14V46L32 52L10 46Z"
            />
            <path
              fill="var(--flag)"
              stroke="var(--flag)"
              strokeWidth="3.5"
              d="M40 5L21 35H30.5L28.5 61L44 28H35Z"
            />
          </svg>
          <span>벼락각</span>
        </button>
        <div className="screen-tools" ref={setSlot} />
        <Settings files={files} />
        {busy && slow && (
          <div className="progress-line" role="progressbar" aria-label="불러오는 중" />
        )}
      </header>
      <main id="content" tabIndex={-1} aria-busy={busy}>
        <Slot.Provider value={slot}>{children}</Slot.Provider>
      </main>
    </>
  )
}
