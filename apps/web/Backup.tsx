import { useEffect, useRef, useState } from 'react'
import { HardDriveDownload } from 'lucide-react'
import { command } from './client.ts'
import { Confirm } from './Confirm.tsx'

type State =
  | { kind: 'idle' | 'cancelled' | 'confirm' | 'saving' }
  | { kind: 'saved'; filename: string }
  | { kind: 'failed'; message: string }

export function Backup() {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (state.kind === 'cancelled' || state.kind === 'saving') trigger.current?.focus()
  }, [state.kind])
  async function save() {
    setState({ kind: 'saving' })
    try {
      const { filename } = await command<{ filename: string }>('backup')
      setState({ kind: 'saved', filename })
    } catch (error) {
      setState({
        kind: 'failed',
        message: error instanceof Error ? error.message : '백업을 확인하지 못했어요.',
      })
    }
  }
  return (
    <div className="library-backup">
      <button
        className="link"
        ref={trigger}
        aria-disabled={state.kind === 'saving'}
        onClick={() => state.kind !== 'saving' && setState({ kind: 'confirm' })}
      >
        <HardDriveDownload size={18} />
        서재 백업
      </button>
      {state.kind === 'confirm' && (
        <Confirm
          title="서재를 백업할까요?"
          accept="백업 만들기"
          no={() => setState({ kind: 'cancelled' })}
          yes={() => void save()}
        >
          <p>이 기기의 데이터 폴더 안에 있는 backups 폴더에 새 파일을 만들어요.</p>
          <p>
            원문, 교재, 풀이 중인 답안과 학습 기록이 모두 들어 있어요. 암호화되지 않으니 파일을
            공유할 때 주의해 주세요.
          </p>
        </Confirm>
      )}
      {state.kind === 'saving' && <p role="status">복사한 서재를 확인하고 있어요.</p>}
      {state.kind === 'saved' && (
        <p role="status">
          backups 폴더에 백업을 저장하고 확인했어요. <bdi>{state.filename}</bdi>
        </p>
      )}
      {state.kind === 'failed' && (
        <p role="alert" className="warning">
          {state.message}
        </p>
      )}
    </div>
  )
}
