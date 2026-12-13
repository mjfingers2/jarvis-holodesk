# JARVIS 홀로데스크

말을 걸면 대답하는 **자비스**와, 자비스가 불러 주는 **홀로데스크**(웹캠으로 손을 추적하고, 물건을
오려 내 3D로 만들고, 둘을 합쳐 `.glb` 로 내보내는 작업대)가 들어 있는 브라우저 앱.
안내 사이트(`/`)와 앱(`/app/`)이 한 프로젝트 안에 같이 있다.

## 실행 / 확인

```bash
npm run dev        # http://localhost:5261
npm run typecheck
npm run lint       # oxlint (TS 7 이라 ESLint 대신)
npm test           # vitest
npm run build      # dist/ 에 사이트 + 앱 + 내려받기용 zip
npm run smoke      # 진짜 브라우저로 처음부터 끝까지 (playwright 필요)
```

`npm run smoke` 는 playwright 가 있어야 한다: `npm i -D playwright && npx playwright install chromium`.
dev 서버를 켜 둔 채로 돌린다.

## 구조 규칙

- `src/core/` 는 **순수 함수만**. three·mediapipe·DOM 을 import 하지 않는다. 테스트는 전부 여기 있다.
- `src/vision/`, `src/render/`, `src/ui/`, `src/voice.ts` 는 바깥 세상을 만지는 얇은 껍질.
- `src/main.ts` 가 이 둘을 연결한다. 규칙 계산을 main.ts 안에 쓰지 말 것.

## 꼭 기억할 것

- 상태가 셋이다: **잠듦**(깨우기 전) → **대기**(`awake && !camera`, 자비스만 듣고 있음) → **홀로데스크**(`camera !== null`).
  "자비스 깨우기" 는 대기까지만 간다. 작업대는 **"홀로데스크 열어"** 라고 해야 열린다.
  홀로데스크를 꺼도 귀는 안 닫는다 — 대기로 돌아갈 뿐이다.
- 작업대가 있어야 하는 명령인지는 `core/command.ts` 의 `needsHolodesk` 가 판단한다.
  대기 중에 그런 명령이 오면 홀로데스크를 먼저 띄우고 이어서 실행한다.
- "자비스" 하고 부를 때마다 큰 J.A.R.V.I.S. 화면(`#bootStage`)이 딱 떴다가 삭 걷히고
  (`flashIdentity` → `dismissIdentity`), 가운데 원래 화면(맥 앱은 투명 오버레이 뒤의 내 맥 화면,
  웹은 밝은 카메라 화면)은 비워 둔 채 양옆·위아래 파란 테두리와 네 모서리 파란 계기판 글자(`core/cornerHud.ts`)만 남는다.
  큰 화면이 떠 있는 동안 모서리 UI 는 `.hushed` 로 안쪽으로 모이며 비켜 준다.
- **박수 두 번**도 "자비스" 와 같은 호출이다. 판단은 `core/clap.ts` (소리 세기 흐름만 본다),
  마이크는 깨어날 때 한 번 켜서 계속 쓴다. 자비스가 말하는 동안에는 `hushClaps` 로 귀를 막아
  제 목소리에 스스로 불리지 않게 한다 — 이걸 빼면 말할 때마다 다시 불리는 고리가 생긴다.
- **웹캠 화면은 하나뿐이다.** `#room` 이 스트림을 가지고(`startCamera(room)`), `#cam` 은
  `srcObject` 를 넘겨받아 같은 화면을 쓴다. 홀로데스크를 닫아도 끄지 않는다(대기 배경으로 계속 쓴다).
  진짜로 끄는 곳은 `pagehide` 하나뿐이다. 카메라를 두 번 켜지 말 것.
- 손 landmark 는 **거울 반전 전** 좌표로 온다. main.ts 에서 `x → 1 - x` 로 뒤집은 뒤에 core 로 넘긴다.
- 스캔은 **배경 사진이 먼저** 있어야 한다. 홀로데스크를 열 때 한 번 찍고, "배경 다시 찍기" 로 다시 찍는다.
- 3D 는 **회전체**(옆모습을 한 바퀴 돌림)다. 네모난 물건은 둥글게 나온다 — 버그가 아니라 지금의 방식.
- `public/mediapipe/` 는 `scripts/assets.mjs` 가 만든다(.gitignore). `npm install` 뒤 `npm run dev` 하면 자동.
- 빛 번짐(블룸)·떠다니는 입자는 **GPU 가 있을 때만** 켠다 (`isSoftwareGpu` 로 판별). 헤드리스 소프트웨어 렌더링에서 켜면 1 fps 로 떨어져 `npm run smoke` 의 스캔 검사가 깨진다.
- 손 모양·동작(주먹·보자기·가리키기·브이·엄지척, 쓸기·밀기·당기기)은 `core/handpose.ts` 가 전부 판단한다. 집기(엄지+검지)는 `core/pinch.ts` 로 따로다.
- 화면·그림은 전부 직접 만든 것이다. 남의 작품에서 가져온 그림·로고·캐릭터는 쓰지 않는다.

## 영감

손안대(@sonandae.ai) 「자비스와 아이언맨처럼 제품 개발하기」 영상.
그 영상은 연출이 섞여 있다고 본인이 밝혔고, 여기서는 브라우저만으로 **실제로 동작하게** 다시 만들었다.
