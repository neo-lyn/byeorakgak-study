import { useLayoutEffect, useRef, type ReactNode } from 'react'
export function Confirm({
  title,
  accept,
  cancel = '취소',
  children,
  disabled,
  yes,
  no,
}: {
  title: string
  accept: string
  cancel?: string
  children: ReactNode
  disabled?: boolean
  yes: () => void
  no: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    node.showModal()
    node.querySelector<HTMLButtonElement>('footer button')?.focus({ preventScroll: true })
    return () => node.close()
  }, [])
  return (
    <dialog
      className="confirm"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        no()
      }}
    >
      <h2>{title}</h2>
      <div>{children}</div>
      <footer>
        <button type="button" className="secondary" onClick={no}>
          {cancel}
        </button>
        <button type="button" className="primary" disabled={disabled} onClick={yes}>
          {accept}
        </button>
      </footer>
    </dialog>
  )
}
