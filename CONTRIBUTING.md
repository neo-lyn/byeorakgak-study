# 벼락각에 기여하기

문항 추출 오류를 제보할 때는 같은 현상이 나타나는 짧은 예제를 새로 만들어 주세요. 예를 들어 아래 문제에서 두 정답이 다르면 앱이 어느 쪽으로도 채점하지 않아야 합니다.

```text
1. 가장 더운 계절은?
① 봄 ② 여름 ③ 가을 ④ 겨울
정답 ②
Answer: A
```

기대한 동작과 실제 결과, 운영체제, Node.js와 브라우저 버전을 함께 적어 주세요. 원본 교재, 개인 노트, 로그인 정보, 서재와 백업 파일은 첨부하지 마세요.

## 어디부터 살펴볼까?

| 동작 | 코드 | 확인 방법 |
| --- | --- | --- |
| 노트에서 문제와 정답 분리 | [문항 추출](core/notes.ts) → [직접 등록](core/direct.ts) | [정답 충돌과 원문 보존](tests/notes.test.ts) |
| 시험 채점과 다음 복습일 계산 | [채점](core/assessment.ts) → [복습 일정](core/review-schedule.ts) | [복습일에 서재 다시 열기](tests/browser/return.spec.ts) |
| 내 답과 해설 저장 | [로컬 명령](apps/local/commands.ts) → [SQLite](adapters/study-store.ts) | [제출과 복구](tests/browser/study.spec.ts) |
| 체험판 배포 파일 생성 | [체험판](apps/demo/main.tsx) → [정적 파일 빌드](scripts/demo.ts) | [파일 목록과 고지](tests/demo-page.test.ts) |

학습 규칙은 `core/`에서 관리합니다. 데이터베이스와 모델 연결은 `adapters/`, 로컬 HTTP 요청은 `apps/local/`, 화면은 `apps/web/`에서 처리합니다. 채점 규칙을 바꿀 때는 저장된 교재를 다시 열 수 있는지도 확인하세요.

## 로컬에서 확인하기

Node.js 24.13.1 이상과 Chrome을 준비합니다. 기본 테스트는 예시 자료와 가상 모델을 사용합니다. 계정이나 API 키가 필요하지 않습니다.

```sh
npm ci --ignore-scripts
node --test tests/notes.test.ts
npm run check
npm run test:web
```

오류를 재현하는 테스트를 먼저 추가하고 수정 전후 결과를 비교하세요. 화면을 바꿨다면 좁은 화면, 어두운 테마와 키보드 이동도 확인해 주세요.

`npm run build:demo`는 [화학 체험판](apps/demo/main.tsx)을 `site/index.html` 한 파일로 만듭니다. 설치형 앱의 화면을 함께 쓰며 [예시 풀이](scripts/chemistry-tour.ts)는 빌드할 때 메모리에서 채점합니다. 체험판은 로컬 서재와 연결되지 않습니다. [버튼 안내](apps/demo/Coach.tsx)를 수정하면 [브라우저 검사](tests/browser/demo.spec.ts)로 클릭 순서와 작은 화면의 배치를 확인하세요. 문제나 풀이를 수정하면 [예시 교재](examples/chemistry.ts)와 화면의 분자 수가 일치하는지 확인하세요. 새 글꼴이나 라이브러리를 추가할 때는 [제3자 고지](THIRD_PARTY_NOTICES.md)와 배포 파일을 함께 확인해 주세요.
