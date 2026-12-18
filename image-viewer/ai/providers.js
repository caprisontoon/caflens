// 앱에 들어 있는 AI API 목록
//
// 환경설정 > AI 연결의 카드, 패널의 엔진 고르기, 버튼 잠금·안내, 네트워크 허용 주소가 모두 이 목록에서 만들어진다.
// 목록에 없는 API 는 사용자가 환경설정에서 '다른 API 추가'로 직접 붙인다 (custom.js 가 같은 모양의 항목으로 바꿔 줌).
//
// [앱에 새 API 를 기본으로 넣기]
//  1) ai/<이름>.js 에 실행 함수를 만든다
//       translate: async ({ key, options, image, lang, signal, onProgress }) => Blob   번역된 이미지
//       nukki    : async ({ key, options, image, signal, onProgress }) => Blob         배경이 투명한 PNG
//     - lang: { en, code, label, from? } — en 은 번역할 언어, from 은 이미지 속 글자의 언어(중국어를 골랐을 때만)
//     - image 는 디코딩이 끝난 <img>, signal 은 취소 신호
//     - onProgress({ step: 2|3, text, count, note }) 로 진행 상황을 알림 (안 불러도 됨). note 는 끝난 뒤 결과와 함께 보여 줄 말
//     - 실패하면 common.js 의 AiError 를 던짐. 키가 틀린 경우는 { badKey: true }
//  2) 아래 PROVIDERS 에 항목을 더한다
//     - hosts: 화면에서 바로 부르는 서버 (CSP) / relayHosts: 본체가 대신 부르는 서버 (common.js 의 relay — CORS 를 막은 API)
//     - test: 키가 맞는지 돈을 쓰지 않고 확인하는 함수 (없으면 '연결 확인' 버튼이 안 보임)
//     - note · foot · steps 는 글 또는 (options) => 글

export const FEATURES = {
  translate: { label: '이미지 번역', short: '번역' },
  nukki: { label: '누끼 따기', short: '누끼' },
};

// Gemini 는 모델에 따라 방식이 다름: 이미지 모델은 그림을 새로 만들고(유료), 나머지는 글자 위치나 윤곽만 받아 원본에 적용(무료 등급 가능)
export const isGeminiImageModel = (m) => /image|banana/i.test(m || '');

export const PROVIDERS = [
  {
    id: 'claude',
    name: 'Claude',
    vendor: 'Anthropic',
    hosts: ['https://api.anthropic.com'],
    keyPlaceholder: 'sk-ant-...',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    test: async (a) => (await import('./claude.js')).test(a),
    features: {
      translate: {
        tag: '정확',
        note: '글자를 찾아 번역한 뒤 원본 위에 다시 그려요. 원본 해상도가 그대로 유지됩니다.',
        steps: ['Claude가 글자를 찾고 번역하는 중…', '번역한 글자 다시 그리기'],
        load: async () => (await import('./claude.js')).translate,
      },
    },
  },
  {
    id: 'gemini',
    name: 'Gemini',
    vendor: 'Google',
    hosts: ['https://generativelanguage.googleapis.com'],
    keyPlaceholder: 'Google AI Studio 키',
    keyUrl: 'https://aistudio.google.com/apikey',
    cardNote: '무료 등급 키도 쓸 수 있어요. 단, 무료 등급으로 보낸 이미지는 Google이 서비스 개선에 쓰고 사람이 볼 수도 있으니 민감한 이미지는 피하세요.',
    options: [{
      id: 'model', label: '번역 모델', default: 'gemini-3.8-flash',
      choices: [
        ['gemini-3.8-flash', '무료 등급 가능 · 원본 위에 다시 쓰기'],
        ['gemini-4-hydrogen', '무료 등급 가능 · 원본 위에 다시 쓰기'],
        ['gemini-3.1-flash-image', '유료 · 이미지를 새로 그리기'],
      ],
    }, {
      id: 'nukkiModel', label: '누끼 모델', default: 'gemini-4-hydrogen',
      choices: [
        ['gemini-4-hydrogen', '무료 등급 가능 · 가장자리가 거칠 수 있음'],
        ['gemini-3.8-flash', '무료 등급 가능 · 가장자리가 거칠 수 있음'],
        ['gemini-nano-banana-3', '유료 · 머리카락까지 깔끔하게'],
      ],
    }],
    test: async (a) => (await import('./gemini.js')).test(a),
    features: {
      translate: {
        tag: '무료 등급 가능',
        note: (o) => (isGeminiImageModel(o.model)
          ? '이미지 자체를 새로 그려요. 자연스럽지만 세부 모양이 원본과 달라질 수 있어요. 유료 키가 필요해요.'
          : '글자를 찾아 번역한 뒤 원본 위에 다시 그려요. 무료 등급 키도 쓸 수 있어요.'),
        foot: '이미지는 Google API로 전송됩니다. 무료 등급 키로 보내면 Google이 서비스 개선에 쓸 수 있고, 유료 키는 요금이 청구됩니다.',
        steps: (o) => (isGeminiImageModel(o.model)
          ? ['Gemini가 번역된 이미지를 만드는 중…', '번역된 이미지 받기']
          : ['Gemini가 글자를 찾고 번역하는 중…', '번역한 글자 다시 그리기']),
        load: async () => (await import('./gemini.js')).translate,
      },
      nukki: {
        tag: '무료 등급 가능',
        note: (o) => (isGeminiImageModel(o.nukkiModel)
          ? '주인공만 남긴 투명 이미지를 새로 만들어요. 결과 크기가 원본과 다를 수 있고, 유료 키가 필요해요.'
          : '주인공의 윤곽을 찾아 원본에서 오려 내요. 무료 등급 키도 쓸 수 있지만, 머리카락 같은 가장자리는 거칠 수 있어요.'),
        foot: '이미지는 Google API로 전송됩니다. 무료 등급 키로 보내면 Google이 서비스 개선에 쓸 수 있고, 유료 키는 요금이 청구됩니다.',
        steps: (o) => [isGeminiImageModel(o.nukkiModel) ? 'Gemini가 배경을 지우는 중…' : 'Gemini가 윤곽을 찾는 중…', '배경 지우기'],
        load: async () => (await import('./gemini.js')).nukki,
      },
    },
  },
  {
    id: 'photoroom',
    name: 'Photoroom',
    vendor: 'Photoroom',
    relayHosts: ['https://sdk.photoroom.com'],
    keyPlaceholder: 'Photoroom API 키',
    keyUrl: 'https://app.photoroom.com/api-dashboard',
    cardNote: '유료 서비스예요(한 장에 약 $0.02). 키 앞에 sandbox_ 를 붙이면 워터마크가 찍힌 결과로 시험해 볼 수 있어요.',
    features: {
      nukki: {
        tag: '배경 제거 전문',
        note: '사진의 주인공만 남기고 배경을 투명하게 지워요.',
        steps: ['Photoroom이 배경을 지우는 중…', '결과 적용'],
        load: async () => (await import('./photoroom.js')).nukki,
      },
    },
  },
];
