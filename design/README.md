# 이미지 뷰어 디자인 전달 패키지

Claude Code가 이 폴더만 보고 웹·데스크톱 버전에 디자인을 반영할 수 있도록 정리한 파일 묶음입니다.

```
design/
├─ README.md            ← 지금 이 파일 (전달 방법 + 붙여넣을 지시문)
├─ DESIGN_SPEC.md       ← 화면·상태별 치수, 색, 문구 (개발 기준 문서)
├─ tokens/
│  ├─ tokens.css        ← CSS 변수 (:root) — 그대로 import
│  └─ tokens.json
├─ icons/
│  ├─ app/              ← 앱 아이콘: .ico, PNG 16~1024, maskable, SVG 원본
│  ├─ file/             ← 탐색기 이미지 파일 아이콘: .ico, PNG, SVG (+ labeled/ 형식 이름 버전)
│  └─ ui/               ← 버튼 아이콘 33개 SVG + sprite.svg
├─ installer/           ← NSIS 설치 마법사 BMP 164×314, 150×57 (+ SVG)
├─ reference/canvas/    ← 디자인 캔버스 원본(.dc.html). 정확한 스타일 값 확인용
└─ screens/             ← (선택) 캔버스에서 내보낸 PNG를 여기에 넣어 주세요
```

---

## Claude Code에 전달하는 방법 (3단계)

### 1단계 — 폴더를 프로젝트 안에 넣기
1. 받은 `image-viewer-design.zip`의 압축을 풉니다.
2. 나온 `design` 폴더를 **이미지 뷰어 프로젝트 폴더 맨 위**(package.json 등이 있는 곳)에 통째로 복사합니다.
   - 예: `C:\dev\image-viewer\design\README.md` 가 되도록

### 2단계 — (선택, 권장) 화면 그림도 넣기
Claude Code는 claude.ai 디자인 캔버스 링크를 열 수 없습니다. 눈으로 비교하게 하려면:
1. 디자인 캔버스를 열고 공유(Share) 메뉴의 내보내기(Export)에서 아트보드를 이미지(PNG)로 내려받습니다. (메뉴 이름은 조금 다를 수 있어요)
2. 내려받은 PNG를 `design/screens/` 폴더에 넣습니다. 파일 이름은 아무거나 괜찮습니다.

> 그림이 없어도 `DESIGN_SPEC.md`와 `reference/canvas/` 에 수치가 전부 있어서 작업은 됩니다.

### 3단계 — Claude Code에 아래 지시문 붙여넣기
프로젝트 폴더에서 Claude Code를 열고(터미널이면 프로젝트 폴더에서 `claude` 실행) 아래 내용을 그대로 붙여넣으세요.
한 번에 다 하지 말고 **단계별로 확인하며** 진행하도록 적어 두었습니다.

```text
design/ 폴더에 이미지 뷰어의 새 디자인이 있어. design/README.md 와 design/DESIGN_SPEC.md 를 먼저 끝까지 읽고,
지금 코드 구조(웹 PWA + Windows 데스크톱 빌드)를 파악한 다음, 아래 순서대로 작업 계획을 먼저 보여줘. 내가 확인하면 단계별로 진행해.

1) 디자인 토큰: design/tokens/tokens.css 를 앱에 추가하고, 기존 색·간격·모서리 값을 DESIGN_SPEC.md 10장 표대로 새 변수로 바꿔.
   하드코딩된 색이 남지 않게 정리해 줘. 강조색이 파랑(#4c8dff) → 앰버(#FFB23F)로 바뀌고, 앰버 위 글자는 --color-accent-ink 야.
2) 아이콘: 이모지 아이콘을 전부 design/icons/ui/*.svg 로 교체해 (24px 격자, currentColor, 도구 막대에선 18px).
3) 레이아웃·컴포넌트: DESIGN_SPEC.md 2~8장대로 상단 도구 막대, 상태 막대, 빈 화면, 이미지 영역 상태(로딩·오류·가장자리 이전/다음 버튼·미니맵),
   번역 패널(4상태), 누끼 패널(5상태), 삭제 확인 창(웹/데스크톱 문구 차이), 단축키 도움말 창, 토스트, 상단 배너, 끌어 놓기 표시, 업데이트 알림을 맞춰 줘.
   정확한 값이 애매하면 design/reference/canvas/ 의 같은 이름 .dc.html 파일의 inline style 값을 기준으로 해
   ({{ }} 와 sc-if / sc-for / dc-import 는 디자인 도구의 템플릿 문법이니 구조와 스타일만 참고).
   design/screens/ 에 PNG가 있으면 결과와 눈으로 비교해 줘.
4) 데스크톱(Windows):
   - 제목 표시줄을 상단 도구 막대(44px)와 합쳐 줘. Electron이면 titleBarStyle:'hidden' + titleBarOverlay {color:'#141518', symbolColor:'#C9CACF', height:44} 로 네이티브 창 버튼을 쓰고,
     드래그 영역(-webkit-app-region)을 설정해. 다른 프레임워크면 같은 결과가 나오는 방법을 제안해 줘.
   - 앱 아이콘: design/icons/app/app-icon.ico (빌드 설정과 창 아이콘 모두)
   - 이미지 파일 형식 연결 아이콘: design/icons/file/file-icon.ico (JPG JPEG JFIF PNG APNG GIF WEBP AVIF BMP ICO CUR SVG TIF TIFF HEIC HEIF)
   - 설치 마법사 이미지: design/installer/wizard-164x314.bmp, header-150x57.bmp (NSIS면 사이드바/헤더 이미지 설정)
   - 웹 전용 요소(앱 설치 버튼, 폴더 허용 배너)는 숨기고, 삭제 경고는 "휴지통으로 이동" 문구로.
5) 웹(PWA): manifest 아이콘을 design/icons/app 의 192/512 PNG와 maskable-192/512 PNG로 교체하고, favicon도 바꿔 줘.
6) 마지막 확인: 1920×1080 과 최소 창 800×600 에서 글자 넘침·겹침이 없는지, 웹/데스크톱 양쪽에서 각 상태가 DESIGN_SPEC 대로 나오는지 점검하고 결과를 요약해 줘.

기능 동작(단축키, 번역·누끼 로직, 삭제 방식 등)은 바꾸지 말고 보이는 것만 바꿔. 단, DESIGN_SPEC 1장의 "추가" 항목
(가장자리 이전/다음 버튼, 미니맵, 확대 안내 칩, 누끼 단축키 B)은 새로 구현해 줘.
```

### 진행 팁
- Claude Code가 계획을 보여주면 "좋아, 1단계부터 진행해" 처럼 답하면 됩니다.
- 단계마다 앱을 실행해서 화면을 확인해 보세요. 다르게 보이는 곳은 "번역 패널 완료 상태가 DESIGN_SPEC 6-1과 달라" 처럼 **장(章) 번호와 상태 이름**으로 말하면 정확하게 고칩니다.
- 아이콘이 탐색기에 바로 안 바뀌면 Windows 아이콘 캐시 때문일 수 있어요. 재설치 후 로그아웃/재부팅하면 반영됩니다.

---

## 디자인 요약
- 테마 이름: **Darkroom** — 사진이 주인공인 중립 다크 + 암실 안전등 앰버(#FFB23F) 하나.
- 앱 아이콘 "현상된 한 장": 겹친 사진 카드(빠르게 넘겨보기) + 체크무늬(투명 배경 = 누끼) + 반짝임(AI).
- 디자인 캔버스: https://claude.ai/artifact/PVcB2GK8AY8dSyD9jYnHiQ
