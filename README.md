# 벼락각 · Byeorakgak

**내 강의 노트와 기출문제로 시험을 보고, 헷갈린 부분을 골라 복습하는 PC용 공부 앱입니다.**

벼락각은 각 문제를 강의 노트의 해당 부분과 연결합니다. 시험을 마치면 틀린 문제와 찍어서 맞힌 문제를 모아 다시 읽을 곳과 다음 복습일을 보여 줍니다. AI를 연결하면 오답에 맞춘 설명을 교재에 추가하고, 같은 개념을 새 문제로 확인할 수 있습니다.

**[설치 없이 체험하기](https://neo-lyn.github.io/byeorakgak-study/)** · [내 PC에서 시작하기](#실행) · [내 노트로 시험 만들기](#내-노트로-시험-만들기) · [사용 가이드](docs/guide.md) · [English](#english)

<a href="https://neo-lyn.github.io/byeorakgak-study/">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/chemistry-dark.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/chemistry.png">
    <img src="docs/images/promo.webp" alt="벼락각 체험판 열기. 시험 전날 밤, 또 틀린 문제를 보고 헷갈린 부분에 설명을 더한 뒤 새 문제로 복습합니다." width="100%">
  </picture>
</a>

[홍보 영상 소리와 함께 보기 · 46초](https://neo-lyn.github.io/byeorakgak-study/videos/promo.mp4) · [앱 시연 · 1분 40초](https://neo-lyn.github.io/byeorakgak-study/videos/intro.mp4) · [설치형 앱 사용법 · 3분 23초](https://neo-lyn.github.io/byeorakgak-study/videos/guide.mp4)

## 시험을 보고 나면 무엇이 달라지나요?

영어 시험에서 `borrow`와 `lend`가 헷갈려 찍은 답이 맞았습니다. 점수만 보면 이 문제를 다시 공부해야 한다는 걸 알기 어렵습니다.

벼락각에서는 답을 고른 뒤 **찍었어요**를 누르면 됩니다. 맞힌 점수는 그대로 두고, 두 단어의 쓰임을 다음 날 복습할 내용으로 남깁니다. 결과 화면에서 **교재에서 읽기**를 누르면 두 단어를 설명한 문단이 열립니다.

![영어 한 문제를 맞혔지만 찍었다고 표시해 내일 다시 볼 개념에 borrow와 lend가 남은 화면](docs/images/review-guess.png)

### 공부하는 순서

1. **교재를 만듭니다.** 노트를 가져오면 벼락각이 본문을 절로 나눕니다. 노트에 섞인 문제와 정답을 따로 옮기고, 각 문제를 풀 때 근거가 되는 절을 확인합니다.
2. **교재를 덮고 시험을 봅니다.** 시험 중에는 같은 자료의 원문과 해설, 지난 채점 결과가 가려집니다. 답은 자동 저장되므로 창을 닫아도 서재에서 **이어서 풀기**를 누를 수 있습니다.
3. **답을 확인하고 교재로 돌아갑니다.** 제출하면 문제별 해설을 볼 수 있습니다. 헷갈린 문제가 있다면 **교재에서 다시 볼 곳**에서 관련 문단을 읽거나 **틀린 문제만 다시 풀기**를 선택하세요.
4. **복습할 날에 서재를 엽니다.** **이 절 복습하기**를 누르면 오늘 볼 문제를 풀 수 있습니다. 복습할 곳이 여럿이라면 **복습할 절**을 펼쳐 순서를 고르세요.

| 처음 풀었을 때 | 다음 복습 |
| --- | --- |
| 틀렸거나 **모르겠음**을 선택함 | 다음 날 |
| **찍었어요**를 표시하고 맞힘 | 다음 날 |
| 찍었다는 표시 없이 맞힘 | 사흘 뒤 |

오늘 틀린 문제를 바로 고쳐 맞혀도 내일 일정은 남습니다. 이후 복습일에 처음 보는 응용 문제를 확실히 맞히면 간격이 7일, 14일, 30일로 늘어납니다. [복습 일정과 예외](docs/guide.md#사흘-뒤의-서재)

## 실행

[웹 체험판](https://neo-lyn.github.io/byeorakgak-study/)은 고등학교 화학 예시로 사용법을 익히는 공간입니다. **예시 교재 열기**를 누르고 노란 테두리를 따라가세요. **내 자료로 만들기**를 누르면 예시 노트에서 문제를 옮기는 과정부터 볼 수 있습니다. 체험판은 개인 파일을 열거나 풀이 기록을 저장하지 않습니다.

**내 파일을 불러오고 공부한 기록을 남기려면 PC에서 실행하세요.** 노트와 문제, 정답표가 있으면 계정이나 AI 연결 없이 시험을 보고 복습할 수 있습니다.

1. [Node.js](https://nodejs.org/) 24.13.1 이상을 설치하세요.
2. [벼락각 ZIP 파일](https://github.com/neo-lyn/byeorakgak-study/archive/refs/heads/main.zip)을 내려받아 압축을 풀고 `byeorakgak-study-main` 폴더를 여세요.
3. Windows에서는 `start.cmd`를 두 번 누르세요. 처음에는 인터넷으로 필요한 패키지를 설치한 뒤 브라우저에 벼락각이 열립니다.

<details>
<summary>macOS, Linux 또는 터미널에서 실행하기</summary>

`package.json`이 있는 폴더에서 처음 한 번 패키지를 설치하세요.

~~~sh
npm ci --ignore-scripts
~~~

앱을 열 때마다 같은 폴더에서 다음 명령을 실행하세요.

~~~sh
npm start
~~~

터미널에 표시된 주소를 브라우저에서 여세요. 기본 주소는 `http://127.0.0.1:4173`입니다. 종료하려면 터미널에서 Ctrl+C를 누르세요.

</details>

## 내 노트로 시험 만들기

[사용법 영상에서 자료 가져오기부터 보기 · 2분 16초](https://neo-lyn.github.io/byeorakgak-study/videos/guide.mp4#t=136) · [파일 형식과 문제 입력 방법](docs/guide.md#내-노트로-시작하기)

설치형 앱에서 아래 노트를 복사해 한 문제짜리 시험을 만들어 보세요. 계정이나 AI가 필요 없습니다.

~~~text
# borrow와 lend

borrow는 물건을 빌릴 때, lend는 물건을 빌려줄 때 쓴다.

### 문항 1. ‘네 우산을 빌려도 될까?’라는 뜻이 되도록 빈칸을 채우세요.

Can I ___ your umbrella?

① lend ② borrow ③ bring ④ keep

정답 ②. 주어인 내가 우산을 빌리는 사람이므로 borrow를 쓴다.
~~~

1. 첫 화면에서 **내 자료로 만들기**를 누르세요. 이미 교재가 있다면 서재에서 **자료 가져오기**를 누르세요.
2. **강의 원문**에 위 내용을 붙여 넣으세요. **문제 1개를 옮기기**를 누르면 본문에는 단어 설명이 남고 문제 목록에 문항과 정답이 나타납니다.
3. 과목에 `영어`, 단원에 `빌리다와 빌려주다`를 입력하세요. **바로 만들기**를 선택한 상태에서 **교재 만들기**를 누르세요.
4. 교재에서 **풀어 보기**를 누르고 **시험 시작**을 선택하세요. **B borrow**를 고르고 **찍었어요**를 누르세요.
5. **제출하기**를 누르고 **제출 확정**을 선택하세요. 한 문제를 맞혔어도 **교재에서 다시 볼 곳**에 `borrow와 lend`가 남고 다음 복습일은 내일로 잡힙니다.

### 가지고 있는 자료에 맞춰 시작하기

| 준비한 자료 | 사용 방법 |
| --- | --- |
| 강의 노트와 기출문제가 따로 있음 | 노트를 **강의 원문**에 넣고 **문제 붙여넣기** 또는 **하나씩 입력**으로 문항을 추가하세요. 각 문제의 **근거 절**을 확인하세요. |
| 문제와 정답이 섞인 필기 | 위 예시처럼 문제를 옮긴 뒤 인식한 보기와 정답을 확인하세요. 4지선다와 5지선다를 섞을 수 있습니다. **바로 만들기**에는 문항마다 정답 하나가 필요합니다. |
| 문제 없이 강의 자료만 있음 | **바로 만들기**로 읽기용 교재를 만드세요. 원문을 바탕으로 문제와 해설을 만들려면 [AI 연결 방법](#ai로-설명과-문제-만들기)을 확인하세요. |

파일을 가져오려면 **자료 가져오기**에서 Markdown, TXT 또는 텍스트를 선택할 수 있는 PDF를 여세요. 스캔한 이미지의 글자 인식과 서술형 채점은 지원하지 않습니다.

자료별 작성 예시를 확인하세요. [표와 코드가 있는 SQL 노트](examples/query-lab.md) · [수식과 공통 지문이 있는 물리 노트](examples/note.md) · [영상에서 사용한 화학 노트](examples/chemistry.md)

## AI로 설명과 문제 만들기

**바로 만들기**에서는 직접 넣은 원문과 정답표, 해설을 사용합니다. 새 설명이나 응용 문제를 생성하려면 AI를 연결하세요. 체험판과 설치형의 기본 예시 교재에는 보충 설명과 새 문제가 미리 준비돼 있습니다.

채점 후 설명이 준비되면 **바뀐 설명 보기**에서 현재 문단과 제안을 비교합니다. **교재에 넣기**를 눌러야 설명이 추가됩니다. 원문과 정답표는 그대로 남고 이전 설명으로 되돌릴 수 있습니다. **새 사례 풀기**가 보이면 같은 원리를 다른 문제에 적용해 보세요.

![현재 설명과 새 설명을 나란히 비교하고 추가할 문단을 결정하는 화면](docs/images/change.png)

- [로컬 AI](docs/local-ai.md)는 Ollama, LM Studio, llama.cpp를 통해 내 컴퓨터에서 자료를 처리합니다.
- [Ollama Cloud](docs/cloud.md)는 교재 생성, 한 개념의 설명 보강, 새 문제 요청을 각각 승인한 뒤 처리합니다.
- [ChatGPT 플랜](docs/chatgpt.md)은 한 권씩 교재를 만드는 실험 기능입니다. 제출 후 설명을 보강하려면 별도 설정이 필요합니다.

클라우드를 쓰면 승인한 자료가 외부로 전송되며 사용량에 따라 비용이 발생할 수 있습니다. AI가 제시한 근거와 해설은 원문과 대조하세요.

## 저장과 복구

서재는 기본적으로 내 PC의 `data/study.sqlite`에 저장됩니다. 원문과 풀이 기록은 암호화되지 않습니다. 앱 폴더를 옮기거나 지우기 전에 **서재 백업**을 누르고 `data/backups`에 생긴 복사본을 다른 위치에 보관하세요. [새 폴더에 복원하기](docs/guide.md#저장과-복구)

<details>
<summary>영상과 체험판 사용법</summary>

| [앱 시연 · 1분 40초](https://neo-lyn.github.io/byeorakgak-study/videos/intro.mp4) | [설치형 앱 사용법 · 3분 23초](https://neo-lyn.github.io/byeorakgak-study/videos/guide.mp4) |
| --- | --- |
| [![교재에 보충 설명을 추가하는 과정](docs/videos/intro.jpg)](https://neo-lyn.github.io/byeorakgak-study/videos/intro.mp4) | [![설치와 노트 가져오기](docs/videos/guide.jpg)](https://neo-lyn.github.io/byeorakgak-study/videos/guide.mp4) |

[영상 구간 안내](docs/guide.md#사용법-영상에서-찾기) · [화학 예시 교재 따라 하기](docs/guide.md#화학-예시-교재-열기)

![웹 체험판에서 다음에 누를 버튼을 표시하는 안내](docs/images/guided-exam.png)

</details>

<details>
<summary>명령으로 노트 검사하기와 오프라인 체험판 만들기</summary>

앱을 켜 둔 채 다른 터미널에서 아래 명령을 실행하세요. [예제 노트](examples/chemistry.md)의 여섯 문항을 서재에 저장하지 않고 확인합니다. [명령과 에이전트로 가져오기](docs/guide.md#명령이나-에이전트로-넣기)

~~~sh
node scripts/import.ts examples/chemistry.md --course 화학 --check
~~~

패키지를 설치한 폴더에서 다음 명령을 실행하면 `site/index.html`이 생깁니다. 이 파일 하나로 인터넷 연결 없이 체험판을 열 수 있습니다.

~~~sh
npm run build:demo
~~~

</details>

<details>
<summary>개발과 검증</summary>

React와 TypeScript로 화면을 구성하고 Node.js 내장 HTTP 서버와 SQLite로 교재와 답안을 관리합니다.

| 확인할 동작 | 구현과 회귀 검사 |
| --- | --- |
| 제출 전에는 같은 자료의 정답과 해설을 숨김 | [저장소](adapters/study-store.ts) · [서버 검사](tests/server.test.ts) |
| 노트에서 문항과 정답표를 분리하고 충돌한 답을 표시 | [문항 추출](core/notes.ts) · [합성 입력](tests/notes.test.ts) |
| 제출 응답이 끊기면 저장된 결과를 다시 읽음 | [풀이 화면](apps/web/Exam.tsx) · [브라우저 검사](tests/browser/study.spec.ts) |
| 복습일에 같은 문제를 다시 맞혀도 간격을 늘리지 않음 | [복습 규칙](core/review-schedule.ts) · [사흘 뒤 재개](tests/browser/return.spec.ts) |

~~~sh
npm run check
npm run test:web
~~~

첫 명령은 타입, 린트, 빌드, 단위·통합 테스트와 형식을 검사합니다. 두 번째 명령은 설치된 Chrome을 격리 프로필로 엽니다.

AI로 교재를 만들 때는 인용문이 답의 근거가 되는지, 정답 후보가 하나인지 확인합니다. 근거가 부족하거나 여러 답이 가능하면 등록을 보류합니다.

- `npm run demo:verify`로 [원문과 정답을 대조하는 과정](examples/verify-loop.ts)을 확인할 수 있습니다.
- `npm run demo:transfer`로 [며칠 뒤 새 문제를 풀고 설명을 보강하는 과정](examples/transfer.ts)을 재현할 수 있습니다.

두 명령은 임시 서재와 준비한 예제를 사용합니다. 모델을 호출하지 않습니다. [코드 구조와 기여 안내](CONTRIBUTING.md)

</details>

## 문의

사용 중 궁금한 점이나 개선 제안은 [neolyn.contact@gmail.com](mailto:neolyn.contact@gmail.com)으로 보내 주세요.

오류를 제보할 때는 운영체제와 브라우저, 문제가 생기기 직전에 누른 버튼을 알려 주세요. 개인 노트, 서재 백업, API 키는 보내지 마세요.

## 라이선스

자체 코드는 [MIT](LICENSE)로 배포합니다. 글꼴, 아이콘, 라이브러리와 영상 속 음원은 [제3자 고지](THIRD_PARTY_NOTICES.md)의 조건을 따릅니다. 사용자가 가져온 자료와 학습 기록에는 이 라이선스가 적용되지 않습니다.

## English

Byeorakgak is a Korean-language study app that runs on your computer. Import your notes and multiple-choice questions, take a test, then reopen the section behind each mistake. Mark a lucky guess and the app schedules it for tomorrow, even if you got it right.

[Try the guided demo](https://neo-lyn.github.io/byeorakgak-study/) or [download the app source](https://github.com/neo-lyn/byeorakgak-study/archive/refs/heads/main.zip). Install Node.js 24.13.1 or later, extract the ZIP and open `start.cmd` on Windows. In a terminal, run `npm ci --ignore-scripts` once and `npm start` to launch the app.

Your own answer key is enough for offline grading. Optional AI connections can generate explanations and practice questions. You review each suggested addition before it goes into your book. The app stores your library locally in SQLite. Cloud features ask for permission before sending study materials.
