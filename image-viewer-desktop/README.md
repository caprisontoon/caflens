# CafLens — Windows 데스크톱 이미지 뷰어 (Cafein AI Labs)

화면 원본은 `../image-viewer` 폴더에 있고(이름만 웹 시절 그대로), Electron으로 감싼 설치형 앱입니다. 웹 버전은 더 이상 배포하지 않습니다.

## 빌드

```powershell
npm install
npm run dist        # dist\CafLens-Setup-<버전>.exe 생성
npm start           # 설치 없이 바로 실행(개발용)
```

- 빌드할 때 `../image-viewer`의 화면 파일이 `app/`으로 복사됩니다. TIFF·HEIC 변환기(utif, pako, heic2any)와 Anthropic SDK는 `app/vendor/`로 들어가고, `../brand`(CafLens 브랜드 자료)의 앱 아이콘·설치 마법사 그림과 `../design`의 이미지 파일 아이콘은 `build/`로 복사됩니다.
- 프로젝트 경로가 길면 `%TEMP%\image-viewer-build`에 복사해서 빌드합니다. NSIS가 260자 넘는 경로를 못 읽기 때문입니다.
- 설치파일에는 한국어·영어 언어 파일만 넣고(`electronLanguages`), 최대 압축을 씁니다.

## 구성

| 파일 | 역할 |
|---|---|
| `main.js` | 창, `app://` 화면 제공, 파일 다루기(허용 폴더 안에서만), 한 번만 실행, 자동 업데이트(지연 로드) |
| `preload.js` | 화면에 `window.desktop` API 제공 |
| `api-relay.js` | AI API 중계: 화면에서 바로 못 부르는 API와 사용자가 추가한 주소를 대신 호출 (허용한 서버만) |
| `assoc-main.js` | 파일 연결: 사용자가 고른 형식만 HKCU 에 등록 (처음 실행 · 환경설정 > 파일 연결) |
| `build/installer.nsh` | 앱 정보(기본 앱 설정용) 등록, 제거할 때 파일 연결 정리 |
| `../image-viewer/app.js` | 화면 동작 전부 |
| `../image-viewer/ai/providers.js` | 붙일 수 있는 AI API 목록 (엔진 선택·설정 카드·잠금·CSP가 모두 여기서 만들어짐) |
| `../image-viewer/ai/claude.js`, `gemini.js`, `photoroom.js` | API별 실행 코드 (처음 쓸 때만 불러옴) |

## AI 기능과 새 API 붙이기

AI 기능은 모두 사용자의 API 키로 동작합니다. 온디바이스 모델(BEN2, TranslateGemma, LaMa, llama.cpp)은 1.0.12에서 뺐습니다.

API는 모두 환경설정 > AI 연결에서 연결합니다.

| 기능 | 기본으로 들어 있는 API | 직접 추가할 수 있는 API |
|---|---|---|
| 이미지 번역 | Claude, Gemini(무료 등급 가능) | OpenAI 방식(Chat Completions) |
| 누끼 따기 | Gemini(무료 등급 가능), Photoroom | 이미지를 올리면 결과 이미지를 돌려주는 API |

- 번역은 이미지 속 글자에 따라 영어용과 중국어용 API를 따로 고릅니다. 같은 API도 키와 모델을 달리해 하나 더 등록할 수 있습니다.
- 직접 추가한 주소는 본체의 확인 창에서 허용해야 하고, `%APPDATA%\CafLens\api-hosts.json`에 저장됩니다.
- 앱에 새 API를 기본으로 넣는 방법은 `../image-viewer/ai/providers.js` 맨 위 설명에 있습니다.

## 보안

- 화면은 **사용자가 연 폴더 안의 파일만** 읽기·목록·저장·휴지통으로 보낼 수 있습니다. 연 폴더는 파일·폴더 선택 창, 실행 인자(더블 클릭), 끌어 놓기로 정해집니다.
- 번역본·누끼를 저장할 때 같은 이름이 있으면 덮어쓰지 않고 `이름 (2).png`처럼 저장합니다.
- 콘텐츠 보안 정책(CSP): 스크립트는 앱 파일만(Anthropic SDK도 빌드할 때 묶어 넣음), 네트워크는 `providers.js`에 적힌 API 서버만 허용합니다.
- API 키는 "API 키 저장"이 켜져 있을 때 이 PC의 앱 저장소(localStorage)에 암호화 없이 저장됩니다.

## 새 버전 내기 (자동 업데이트 — GitHub Releases)

릴리스는 GitHub Actions가 합니다 (리모컨과 같은 방식). 자세한 순서는 저장소 맨 위 `CLAUDE.md`에 있습니다.

1. `package.json`의 `version`과 `package-lock.json`의 루트 버전 2곳을 올립니다.
2. `.github/release-notes/v<버전>.md`에 바뀐 점을 씁니다.
3. main에 병합하면 `.github/workflows/release.yml`이 Windows에서 설치 파일을 만들어 https://github.com/caprisontoon/caflens/releases 에 올립니다.

- 1.0.22부터 업데이트는 이 저장소(`caprisontoon/caflens`)의 릴리스에서 받습니다. 1.0.21 이하가 보던 `caprisontoon/image-viewer-releases`에는 1.0.22까지만 올라가 있습니다 (옮겨 오기 위한 다리).
- 작업 브랜치(`claude/...`)에 푸시하면 `.github/workflows/build.yml`이 시험용 설치 파일을 만듭니다 (Actions 실행 화면의 Artifacts).

- 설치된 앱은 시작하고 8초 뒤, 그리고 6시간마다 새 버전을 확인해 가운데 팝업으로 알립니다. "업데이트"를 누르면 바뀐 부분만 내려받고(blockmap 차등 다운로드), "지금 다시 시작"을 누르거나 앱을 닫을 때 적용합니다. 자동 확인은 환경설정에서 끌 수 있습니다.
- 팝업의 "바뀐 점"은 GitHub 릴리스 노트에서 가져옵니다(제목·목록·글자만).
- 개발용 시험:
  - `$env:IV_TEST_UPDATER='1.0.0'; npx electron .` 를 실행하면 현재 버전을 1.0.0으로 가정하고 업데이트 흐름을 시험합니다. 이때 `dev-app-update.yml`이 필요합니다. `IV_TEST_UPDATE_CONFIG`로 다른 설정 파일(시험용 서버)을 쓸 수 있고, 개발 실행에서는 설치파일을 실행하지 않습니다.
  - `$env:IV_USER_DATA='<폴더>'` 를 지정하면 설치된 앱과 따로 실행됩니다.

## 디자인

`../design/` (Darkroom 테마). 화면 색·크기는 `../image-viewer/tokens.css` 변수를 씁니다.

## 이름 변경 (1.0.20: 썬뷰어 → CafLens)

- 제품 이름 CafLens, 회사 Cafein AI Labs. 앱 ID `com.cafeinailabs.caflens`, 실행 파일 `CafLens.exe`, 설치 폴더 `%LOCALAPPDATA%\Programs\CafLens`, 설정 폴더 `%APPDATA%\CafLens`, 파일 연결 ProgID `CafLens.Image`, 레지스트리 `HKCU\Software\CafLens`.
- 앱 ID가 바뀌어 1.0.19 이하에서는 자동 업데이트로 넘어오지 않습니다. 예전 버전을 제거하고 새로 설치합니다.
- 처음 실행할 때 `%APPDATA%\CafLens`에 설정이 없으면 `%APPDATA%\썬뷰어`(없으면 `%APPDATA%\이미지 뷰어`)의 `Local Storage`(설정·API 키)와 `api-hosts.json`을 복사합니다. 예전 폴더는 지우지 않습니다.
- 앱 안의 저장 이름(localStorage `image-viewer.*`)과 릴리스 저장소는 그대로입니다.
- 브랜드 자료와 작업 명세: `../brand/` (BRAND_SPEC.md).

## 이름 변경 (1.0.5)

- 1.0.4까지는 "이미지 뷰어"였습니다. 설정 폴더 `%APPDATA%\이미지 뷰어`는 처음 실행할 때 `%APPDATA%\썬뷰어`로 자동으로 옮겨집니다.
- 실행 파일 이름(ImageViewer.exe), appId, 파일 연결 ProgID(ImageViewer.Image), 릴리스 저장소는 업데이트가 이어지도록 그대로 둡니다.
- package.json 은 한글이 들어 있으니 PowerShell `Get-Content`(기본 ANSI)로 읽어 고치지 마세요. 1.0.4 가 이 문제로 이름이 깨져 실행되지 않았습니다.