import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../web/theme.css'
import { Shell } from '../web/Shell.tsx'
import { Welcome } from '../web/Welcome.tsx'
import { Reader } from '../web/Reader.tsx'
import { Exam } from '../web/Exam.tsx'
import { Review } from '../web/Review.tsx'
import { Library } from '../web/Library.tsx'
import { Confirm } from '../web/Confirm.tsx'
import { Imports } from '../web/Imports.tsx'
import { blank, type Draft } from '../web/import/draft.ts'
import { splitNotes } from '../../core/notes.ts'
import { lesson } from './session.ts'
import { Coach, type Step, type Navigate } from './Coach.tsx'
import '../web/study.css'
import '../web/base.css'
import './tour.css'

const note = document.getElementById('note')!.textContent!
const text = new TextDecoder().decode(
  Uint8Array.from(atob(note.split(',')[1]!), (ch) => ch.charCodeAt(0)),
)
function ExampleImport({ stage, go }: { stage: Step; go: Navigate }) {
  const [form, setForm] = useState<Draft>(() => {
    if (stage === 'openNote') return blank
    const source = {
      ...blank,
      text,
      name: 'chemistry.md',
      course: '고등학교 화학',
      chapter: '반응식과 분자 수',
    }
    if (stage === 'moveQuestions') return source
    const notes = splitNotes(text)
    return { ...source, text: notes.source, workbook: notes.items }
  })
  return (
    <div
      className="example-import"
      onDropCapture={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onClickCapture={(event) => {
        if (!(event.target instanceof Element)) return
        if (event.target.closest('.drop-file,.make-book .primary')) {
          event.stopPropagation()
          go(stage === 'openNote' ? 'moveQuestions' : 'finish')
        }
      }}
    >
      <Imports
        tabs={null}
        home={() => go('library')}
        open={() => go('finish')}
        draft={{
          form,
          dirty: false,
          update: (change) => {
            if (change.workbook) setForm({ ...form, ...change })
          },
        }}
      />
    </div>
  )
}
function Finish({ restart }: { restart: () => void }) {
  const name = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1]
  const repo = location.pathname.split('/')[1]
  return (
    <article className="finish sheet">
      <small>벼락각　/　따라 하기 완료</small>
      <h1>내 노트로 시작하기</h1>
      <p>
        노트에서 문제 6개와 정답을 분리했어요. 설치형 앱에서는 이렇게 만든 교재가 서재에 남아요.
        체험판에는 저장되지 않아요.
      </p>
      <ol>
        <li>
          <b>설치형 앱을 여세요.</b>
          <p>
            처음이라면 <strong>내 자료로 만들기</strong>, 교재가 있다면 서재의{' '}
            <strong>자료 가져오기</strong>를 누르세요.
          </p>
        </li>
        <li>
          <b>노트와 정답표를 넣으세요.</b>
          <p>
            아래 화학 노트를 열어 ‘문제 6개를 옮기기’를 누르세요. 과목을 입력하고 단원과 정답을
            확인하세요.
          </p>
        </li>
        <li>
          <b>교재를 만들고 풀어 보세요.</b>
          <p>
            정답표로 바로 채점할 수 있어요. 내 노트에서 새 설명과 응용 문제를 만들려면 앱에서 AI를
            연결하세요.
          </p>
        </li>
      </ol>
      <div className="actions">
        <a className="primary" download="chemistry.md" href={note}>
          화학 노트 6문항 받기
        </a>
        {name && repo && (
          <a href={'https://github.com/' + name + '/' + repo + '#readme'}>설치 방법 보기</a>
        )}
        <button className="link" onClick={restart}>
          처음부터 다시 보기
        </button>
      </div>
    </article>
  )
}
function Tour() {
  const [scene, setScene] = useState<Step | 'finish'>('welcome')
  const [importFrom, setImportFrom] = useState<'welcome' | 'library'>('welcome')
  const [visit, setVisit] = useState(0)
  const go: Navigate = (n) => {
    window.scrollTo(0, 0)
    setScene(n)
    setVisit((value) => value + 1)
  }
  const restart = () => go('welcome')
  function openNote() {
    setImportFrom(scene === 'library' ? 'library' : 'welcome')
    go('openNote')
  }
  const { first, water, revised, ammonia } = lesson
  function view() {
    if (scene === 'welcome') return <Welcome add={openNote} load={() => go('read')} />
    if (scene === 'read' || scene === 'start' || scene === 'revised') {
      const changed = scene === 'revised'
      return (
        <>
          <Reader
            {...(changed ? revised : first)}
            actions={() => null}
            start={() => go('ammonia')}
            recent={changed ? water.result.data.changes[0] : undefined}
            showResult={() => go('mistake')}
            onJump={() => go('read')}
          >
            <button className="primary" onClick={() => go('start')}>
              풀어 보기
            </button>
          </Reader>
          {scene === 'start' && (
            <Confirm
              title="문제를 풀어 볼까요?"
              accept="시험 시작"
              yes={() => go('water')}
              no={() => go('read')}
            >
              총 1문항이에요. 풀이 중에는 교재와 해설이 닫혀요. 체험판의 답안은 이 화면에서만
              유지돼요.
            </Confirm>
          )}
        </>
      )
    }
    if (
      scene === 'water' ||
      scene === 'submitWater' ||
      scene === 'ammonia' ||
      scene === 'submitAmmonia'
    ) {
      const firstTry = scene === 'water' || scene === 'submitWater'
      const attempt = firstTry ? water : ammonia
      return (
        <Exam
          initial={scene === 'water' || scene === 'ammonia' ? attempt.blank : attempt.selected}
          home={restart}
          review={() => go(firstTry ? 'mistake' : 'score')}
          ended={restart}
        />
      )
    }
    if (scene === 'mistake' || scene === 'compare' || scene === 'score')
      return (
        <Review
          {...(scene === 'score' ? ammonia : water).result}
          {...(scene === 'compare' ? { comparison: water.result.data.changes[0]!.conceptId } : {})}
          read={() => go('revised')}
          openBook={() => go('revised')}
          practice={() => go('ammonia')}
          retake={() => go('water')}
          invalidate={restart}
        />
      )
    if (scene === 'library')
      return (
        <Library
          books={[ammonia.result.book]}
          filters={{ term: '', onlyTrouble: false }}
          setFilters={() => {}}
          demo={() => go('read')}
          go={openNote}
          start={() => go('ammonia')}
          remove={restart}
        />
      )
    if (scene !== 'finish') return <ExampleImport stage={scene} go={go} />
    return <Finish restart={restart} />
  }
  return (
    <>
      <Shell
        busy={false}
        home={() => go(scene === 'score' ? 'library' : 'welcome')}
        files={{
          license: document.getElementById('license')!.textContent!,
          notices: document.getElementById('notices')!.textContent!,
        }}
      >
        <div key={visit} className="tour-view">
          {view()}
        </div>
      </Shell>
      {scene !== 'finish' && <Coach key={visit} scene={scene} go={go} importFrom={importFrom} />}
    </>
  )
}
document.addEventListener('DOMContentLoaded', () =>
  createRoot(document.getElementById('app')!).render(<Tour />),
)
