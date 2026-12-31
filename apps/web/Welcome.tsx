import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BookOpen, HardDrive, Plus, RotateCcw } from 'lucide-react'
import { TroubleMark } from './TroubleMark.tsx'
import { ScreenTools } from './Shell.tsx'
import { Molecules } from './Molecules.tsx'
import { isDemo } from './client.ts'

const choices = [
  { text: '2개', reason: '물 분자 하나에 수소 원자가 2개예요. 물 분자는 두 개 있어요.' },
  {
    text: '3개',
    reason: '물 분자 하나에는 수소 원자 2개와 산소 원자 1개가 있어요. H만 세어 보세요.',
  },
  { text: '4개', reason: '맨 앞의 2는 물 분자 수, H 뒤의 작은 2는 한 분자에 든 수소 원자 수예요.' },
  { text: '6개', reason: '6개는 산소 원자까지 합친 수예요. O를 빼고 H만 세어 보세요.' },
]
const solution = choices[2]!

export function Welcome({ add, load }: { add: () => void; load: () => void }) {
  const [answer, choose] = useState<typeof solution>()
  const [before, compare] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const diagram = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (answer) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [answer])
  const correct = answer === solution
  return (
    <div className="welcome">
      <ScreenTools>
        <small className="local-note">
          <HardDrive size={16} />
          {isDemo ? '체험판 · 기록 안 함' : '이 기기에 저장'}
        </small>
      </ScreenTools>
      <div className="intro">
        <h1>
          <span>틀린 문제</span>로<br />
          교재를 고쳐요.
        </h1>
        <p>
          내 노트로 시험을 보고, 헷갈린 곳에 설명을 더하세요. 같은 개념을 새 문제로 다시 풀어 볼 수
          있어요.
        </p>
        <div className="actions">
          <button className="button" onClick={add}>
            <Plus size={19} />내 자료로 만들기
          </button>
          <button
            className="secondary"
            aria-describedby={isDemo ? undefined : 'sample-description'}
            onClick={load}
          >
            <BookOpen size={18} />
            예시 교재 열기
          </button>
        </div>
        {!isDemo && (
          <small id="sample-description">
            고등학교 화학 예시 교재 한 권이 이 기기의 서재에 추가돼요.
          </small>
        )}
      </div>
      <section className="sheet demo" aria-label="교재 미리보기">
        <div className="demo-head">
          <b>한 문제 체험</b>
          <span>고등학교 화학 · 분자와 원자</span>
        </div>
        <h2 id="demo-question">물 분자 두 개에 수소 원자는 몇 개일까요?</h2>
        <p>반응 전과 후에 수소 원자 수는 같아요.</p>
        <div className="reaction-formula">
          <mark>2</mark>H₂　+　O₂　→　<mark>2</mark>H₂O
        </div>
        <div ref={diagram}>
          <Molecules reaction="pair" after={!!answer && !before} />
        </div>
        <div role="group" aria-labelledby="demo-question" className="demo-choices">
          {choices.map((option, i) => (
            <button
              key={option.text}
              ref={i === 0 ? first : undefined}
              aria-pressed={answer === option}
              className="button quiet"
              onClick={() => {
                choose(option)
                compare(false)
              }}
            >
              <span aria-hidden="true">{'ABCD'[i]}</span>
              {option.text}
            </button>
          ))}
        </div>
        <div ref={feedback} className="demo-feedback">
          <div role="status" aria-atomic="true">
            {answer ? (
              <div className={correct ? 'demo-sum' : 'demo-change'}>
                {!correct && <TroubleMark />}
                <strong>
                  {correct ? '맞았어요!' : '내 답 ' + answer.text + ' · 정답 ' + solution.text}
                </strong>
                <p>{answer.reason}</p>
                <b>물 분자 2개 × 수소 원자 2개씩 = 4개</b>
              </div>
            ) : (
              <p className="demo-hint">답을 고르면 반응 후의 모습이 보여요. 점수는 남지 않아요.</p>
            )}
          </div>
          {answer && (
            <div className="demo-actions">
              <button
                className="link"
                onClick={() => {
                  choose(undefined)
                  compare(false)
                  first.current?.focus()
                }}
              >
                <RotateCcw size={15} />
                다시 해 보기
              </button>
              <button
                className="link"
                onClick={() => {
                  compare(!before)
                  diagram.current?.scrollIntoView({ block: 'center' })
                }}
              >
                {before ? '반응 후 보기' : '반응 전과 비교'}
              </button>
              <button
                className="link"
                aria-describedby={isDemo ? undefined : 'sample-description'}
                onClick={load}
              >
                예시 교재에서 더 풀기 <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
