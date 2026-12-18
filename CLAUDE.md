# CLAUDE.md

CafLens (Cafein AI Labs): Windows용 이미지 뷰어. Electron 설치형 앱이며, 사용자 한 명(저장소 주인)만 쓴다.
구조·빌드는 `image-viewer-desktop/README.md`를 먼저 읽는다.

## 폴더

| 폴더 | 내용 |
|---|---|
| `image-viewer/` | 화면 원본 (HTML·CSS·JS, AI API 연결 `ai/`). 화면은 여기서 고친다 |
| `image-viewer-desktop/` | Electron 앱 (본체 `main.js`, 빌드 설정 `package.json`). `app/`은 빌드할 때 `../image-viewer`에서 다시 만들어지므로 직접 고치지 않는다 |
| `brand/`, `design/` | 브랜드 자료(아이콘·설치 그림)와 디자인 원본. 빌드할 때 아이콘이 `image-viewer-desktop/build/`로 복사된다 |
| `image-viewer-test/` | 시험용 이미지 |

## 소통

- 사용자는 개발자가 아니다. 답변·보고·커밋 메시지·PR·릴리스 설명은 **쉬운 한국어**로 짧게 쓴다.
- "대답만해줘", "질문이야"로 시작하면 코드를 바꾸지 않고 답만 한다.
- API 키·토큰은 채팅·커밋·로그에 적지 않는다.

## 브랜치·릴리스 (리모컨과 같은 방식)

- 작업 브랜치(`claude/...`)에서 작업하고 푸시한다. 푸시하면 Actions의 `build`가 Windows 설치 파일을 시험으로 만든다
  (실행 화면 아래 Artifacts `CafLens-Setup-test`).
- **릴리스는 사용자가 "릴리스해줘"라고 할 때만 한다.** "더 모아서 나중에"라고 하면 버전을 올리지 않고 브랜치에 모아 둔다.
- 릴리스 순서:
  1. `image-viewer-desktop/package.json`의 `version`과 `package-lock.json`의 루트 버전 2곳(3번째 줄, `packages[""]`)을 함께 올린다.
  2. `.github/release-notes/v<버전>.md`에 바뀐 점을 쓴다 (사용자가 읽는 글. 예전 릴리스처럼 "## 새 기능 / ## 고친 문제 / ## 바뀐 점").
  3. PR을 만들어 main에 병합한다 (`merge_method=merge`). main에 새 버전이 들어가면 Actions의 `release`가
     Windows에서 설치 파일을 만들어 이 저장소 릴리스 `v<버전>`에 올린다.
  4. `gh api repos/caprisontoon/caflens/actions/runs?head_sha=<SHA>`로 끝날 때까지 기다리고,
     `https://github.com/caprisontoon/caflens/releases/tag/v<버전>` 링크를 알려 준다.
- 설치된 CafLens는 이 저장소의 최신 릴리스(`latest.yml`)를 보고 업데이트 팝업을 띄운다.
  1.0.21 이하는 옛 저장소 `caprisontoon/image-viewer-releases`를 보므로, 그 저장소에는 1.0.22까지만 올렸다 (다리 역할).

## 지켜야 할 것

- **중국 AI 모델은 쓰지 않는다** (누끼·번역·글자 인식 어디에도).
- **웹 버전은 배포하지 않는다.** 데스크톱 앱만.
- AI 기능은 사용자의 API 키로만 동작한다 (온디바이스 모델은 1.0.12에서 뺐다). API 연결은 모두 환경설정 > AI 연결에서 한다.
- 업데이트는 가운데 팝업에서, 사용자가 [업데이트]를 눌러야 받는다 (1.0.18).
- 설정·데이터 위치: `%APPDATA%\CafLens`, 레지스트리 `HKCU\Software\CafLens`. 레지스트리를 지우는 코드를 넣을 때는 백업·되돌리기를 생각한다.

## 확인 (푸시 전)

```bash
cd image-viewer-desktop
npm ci
npm run prepare-app        # 화면 파일 복사·SDK 묶기가 오류 없이 끝나는지
node --check main.js preload.js api-relay.js assoc-main.js
```

- 화면을 바꿨으면 `image-viewer/index.html`을 Playwright로 열어 스크린샷으로 직접 확인한다.
- 클라우드는 리눅스라 Windows 전용 부분(파일 연결·레지스트리·설치 프로그램·업데이트 설치)은 확인할 수 없다.
  그런 부분을 고쳤으면 "실제 PC에서 확인 필요"라고 알린다.
- 리눅스에서 설치 파일까지 만들어 보려면 도커 `electronuserland/builder:wine` 안에서
  `node node_modules/electron-builder/cli.js --win nsis --x64 --publish never`를 실행한다 (보통은 Actions의 `build`로 충분하다).

## 보고

무엇을 고쳤는지, 확인한 것과 확인하지 못한 것, 아직 릴리스하지 않은 변경이 있는지를 짧게 알린다.
