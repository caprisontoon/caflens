// 사용자가 환경설정에서 직접 추가한 API
//  - 번역: OpenAI 호환 API (이미지를 읽는 모델). OpenAI, OpenRouter, 이 PC 의 LM Studio · Ollama 등
//  - 누끼: 이미지를 올리면 배경을 지운 이미지를 돌려주는 API
//  - 앱에 든 API 를 하나 더: { id, base, name }
// 저장 모양: { id, feature, name, url, needsKey, keyHeader?, field? }
import { PROVIDERS } from './providers.js';
import { AiError, relay, imageUpload, encodeJpeg, fitCutout, errorText, base64ToBlob } from './common.js';

const bearer = (key) => (key ? { Authorization: `Bearer ${key}` } : {});
const apiBase = (url) => url.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
function fail(res, name) {
  if (res.status === 401 || res.status === 403) return new AiError(`${name} API 키가 올바르지 않거나 권한이 없습니다.`, { badKey: true });
  if (res.status === 402) return new AiError(`${name} 크레딧이 부족해요.`);
  if (res.status === 404) return new AiError(`${name} 주소나 모델 이름을 찾을 수 없어요.\n환경설정 > AI 연결에서 주소와 모델을 확인해 주세요.`);
  if (res.status === 429) return new AiError('요청이 너무 많거나 한도를 넘었습니다.\n잠시 후 다시 시도하세요.');
  return new AiError(`${name} 오류 (${res.status})\n${errorText(res)}`);
}

/** 저장된 항목을 providers.js 와 같은 모양으로 */
export function customProvider(c) {
  if (c.base) { // 앱에 든 API 를 키 · 모델만 따로 하나 더
    const b = PROVIDERS.find((p) => p.id === c.base);
    return b ? { ...b, id: c.id, name: c.name, cardNote: '', custom: true } : null;
  }
  let host = c.url;
  try { host = new URL(c.url).host; } catch {}
  const base = { id: c.id, name: c.name, vendor: host, custom: true, keyOptional: !c.needsKey, keyPlaceholder: '키가 필요 없으면 비워 두세요' };
  if (c.feature === 'nukki') {
    return { ...base, features: { nukki: {
      tag: '직접 추가', note: `${host} 로 이미지를 보내 배경을 지워요.`, steps: [`${c.name}에서 배경을 지우는 중…`, '결과 적용'],
      load: async () => (a) => uploadNukki(c, a),
    } } };
  }
  return { ...base,
    options: [{ id: 'model', label: '모델', default: '' }],
    test: (a) => testChat(c, a),
    features: { translate: {
      tag: '직접 추가', note: '글자를 찾아 번역한 뒤 원본 위에 다시 그려요. 이미지를 읽을 수 있는 모델이어야 해요.', steps: [`${c.name}에서 글자를 찾고 번역하는 중…`, '번역한 글자 다시 그리기'],
      load: async () => (a) => chatTranslate(c, a),
    } } };
}

async function testChat(c, { key, options, signal }) {
  const res = await relay(apiBase(c.url) + '/models', { method: 'GET', headers: bearer(key), signal });
  if (!res.ok) throw fail(res, c.name);
  const ids = (res.json()?.data || []).map((m) => m.id);
  if (ids.length && options.model && !ids.includes(options.model)) throw new AiError(`'${options.model}' 모델이 목록에 없어요.\n예: ${ids.slice(0, 3).join(', ')}`);
}

async function chatTranslate(c, { key, options, image, lang, signal, onProgress }) {
  const { regionPrompt, drawRegions } = await import('./regions.js');
  if (!options.model) throw new AiError('모델 이름이 비어 있어요.\n환경설정 > AI 연결에서 모델을 입력해 주세요.');
  const k = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  const data = await encodeJpeg(image, Math.round(image.naturalWidth * k), Math.round(image.naturalHeight * k));
  const res = await relay(apiBase(c.url) + '/chat/completions', {
    headers: bearer(key), signal,
    json: { model: options.model, messages: [{ role: 'user', content: [
      { type: 'text', text: regionPrompt(lang) },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + data } },
    ] }] },
  });
  if (!res.ok) throw fail(res, c.name);
  const m = res.json()?.choices?.[0]?.message?.content;
  const text = Array.isArray(m) ? m.map((x) => x.text || '').join('') : m;
  return drawRegions(image, text, lang, c.name, onProgress);
}

async function uploadNukki(c, { key, image, signal, onProgress }) {
  const header = c.keyHeader || 'x-api-key';
  const value = /^authorization$/i.test(header) && !/\s/.test(key) ? `Bearer ${key}` : key;
  const res = await relay(c.url, { headers: key ? { [header]: value } : {}, form: [await imageUpload(image, c.field || 'image_file', 6000)], signal });
  if (!res.ok) throw fail(res, c.name);
  onProgress?.({ step: 3 });
  return fitCutout(image, /^image\//i.test(res.type) ? res.blob() : imageInJson(res, c.name));
}
// JSON 으로 주는 API: 안에 든 가장 긴 base64 이미지를 씀
function imageInJson(res, name) {
  let best = '';
  const walk = (v) => {
    if (typeof v === 'string') { const s = v.replace(/^data:[^,]*,/, ''); if (s.length > best.length && s.length > 100 && /^[A-Za-z0-9+/=\s]+$/.test(s)) best = s; }
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(res.json());
  if (!best) throw new AiError(`${name} 응답에서 이미지를 찾지 못했어요.\n배경을 지운 이미지를 바로 돌려주는 주소인지 확인해 주세요.`);
  return base64ToBlob(best, 'image/png');
}
