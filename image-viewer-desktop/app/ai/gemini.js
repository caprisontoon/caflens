// Gemini (Google)
//  - 일반 모델(gemini-3.8-flash 등): 글자 위치와 번역문을 받아 원본 위에 다시 씀 — 무료 등급 키로 가능
//    누끼는 주인공의 윤곽을 받아 원본에서 오려 냄 (cutout.js)
//  - 이미지 모델(이름에 image · banana): 번역된 이미지나 배경이 투명한 이미지를 새로 만들어 줌 — 유료 키만 가능
import { AiError, encodeJpeg, base64ToBlob } from './common.js';
import { isGeminiImageModel } from './providers.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models/';

// 붐비거나(503 등) 한도를 넘었을 때(429) 대신 써 볼 무료 등급 모델 — 위에서부터
const SPARE = ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const RETRY_MS = [2000, 5000]; // 고른 모델로 다시 해 보기 전에 기다리는 시간
const sleep = (ms, signal) => new Promise((ok, no) => {
  const stop = () => { clearTimeout(t); no(signal.reason); }, t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

async function request(path, { key, model, body, signal }) {
  let res;
  try {
    res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
      signal,
    });
  } catch (e) {
    signal?.throwIfAborted();
    throw new AiError('Gemini 서버에 연결하지 못했습니다.\n인터넷 연결을 확인해 주세요.');
  }
  const j = await res.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (res.ok) return j;
  const msg = j?.error?.message || res.statusText;
  if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(msg))) throw new AiError('Google API 키가 올바르지 않거나 권한이 없습니다.', { badKey: true });
  if (res.status === 404) throw new AiError(`'${model}' 모델을 찾을 수 없어요.\n환경설정 > AI 연결에서 모델을 확인해 주세요.`);
  if (res.status === 429) {
    throw Object.assign(new AiError(isGeminiImageModel(model)
      ? '이 모델의 사용 한도를 넘었습니다.\n이 모델은 유료 키만 쓸 수 있어요. 무료 키라면 환경설정 > AI 연결에서 "무료 등급 가능" 모델로 바꿔 주세요.'
      : '사용 한도를 넘었습니다.\n무료 등급은 분당·하루 횟수가 정해져 있어요. 잠시 후나 내일 다시 시도해 주세요.'), { status: 429 });
  }
  if ([500, 502, 503, 504].includes(res.status)) throw Object.assign(new AiError('지금 Gemini 서버가 붐벼요.\n여러 번 다시 해 봤지만 안 됐어요. 몇 분 뒤에 다시 시도하거나, 환경설정 > AI 연결에서 다른 API를 골라 보세요.'), { status: 503 });
  throw Object.assign(new AiError(`Gemini 오류 (${res.status})\n${msg}`), { status: res.status });
}

/** 붐비면 고른 모델로 두 번 더, 그래도 안 되면 다른 무료 등급 모델로. 이미지를 새로 만드는 유료 모델은 다른 모델로 바꾸지 않음 */
async function generate({ onProgress, ...a }) {
  let first;
  for (let i = 0; ; i++) {
    try { return await generateOnce(a); }
    catch (e) {
      a.signal?.throwIfAborted();
      if (e?.status !== 503 && e?.status !== 429) throw e;
      first = e;
      if (e.status === 429 || i >= RETRY_MS.length) break; // 한도는 기다려도 그대로라 바로 다른 모델로
    }
    onProgress?.({ step: 2, text: `Gemini 서버가 붐벼서 다시 시도하는 중… (${i + 1}/${RETRY_MS.length})` });
    await sleep(RETRY_MS[i], a.signal);
  }
  if (isGeminiImageModel(a.model)) throw first;
  for (const model of SPARE.filter((m) => m !== a.model)) {
    onProgress?.({ step: 2, text: `${first.status === 429 ? '한도를 넘어서' : '서버가 붐벼서'} 다른 모델로 시도하는 중… (${model})` });
    try {
      const r = await generateOnce({ ...a, model });
      onProgress?.({ note: `${a.model} ${first.status === 429 ? '한도를 넘어' : '서버가 붐벼'} ${model} 모델로 했어요.` });
      return r;
    } catch (e) { a.signal?.throwIfAborted(); if (e?.badKey) throw e; } // 이 모델도 안 되면 다음 모델로
  }
  throw first;
}

/** 키와 모델 이름 확인 (모델 정보만 읽어서 사용량이 들지 않음) */
export async function test({ key, options, signal }) {
  for (const model of new Set([options.model, options.nukkiModel])) await request(encodeURIComponent(model), { key, model, signal });
}

// 이미지 한 장과 지시문을 보내고 { text, image } 를 받음
async function generateOnce({ key, model, image, prompt, config, maxSide = 2048, signal }) {
  const W = image.naturalWidth, H = image.naturalHeight, k = Math.min(1, maxSide / Math.max(W, H));
  const data = await encodeJpeg(image, Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)), 14 * 1024 * 1024);
  const j = await request(encodeURIComponent(model) + ':generateContent', {
    key, model, signal,
    body: { contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data } }] }], generationConfig: config },
  });
  const cand = j?.candidates?.[0], parts = (cand?.content?.parts || []).filter((p) => !p.thought);
  const text = parts.map((p) => p.text || '').join(''), inl = parts.map((p) => p.inlineData || p.inline_data).filter(Boolean).pop();
  const reason = cand?.finishReason || j?.promptFeedback?.blockReason || '';
  if (isGeminiImageModel(model)) {
    if (!inl) throw new AiError('Gemini가 이미지를 돌려주지 않았습니다.' + (reason ? ` (${reason})` : '') + (text ? `\n${text.slice(0, 300)}` : ''));
    return { image: base64ToBlob(inl.data, inl.mimeType || inl.mime_type || 'image/png') };
  }
  if (reason === 'MAX_TOKENS') throw new AiError('내용이 너무 많아 응답이 잘렸습니다.');
  if (!text) throw new AiError('Gemini가 답을 돌려주지 않았습니다.' + (reason ? ` (${reason})` : ''));
  return { text };
}
const jsonOut = (schema) => ({ responseMimeType: 'application/json', responseJsonSchema: schema });

export async function nukki({ key, options, image, signal, onProgress }) {
  const { MASK_PROMPT, MASK_SCHEMA, cutWithMask, cleanTransparent } = await import('./cutout.js');
  const model = options.nukkiModel;
  if (isGeminiImageModel(model)) {
    const big = Math.max(image.naturalWidth, image.naturalHeight) > 1200;
    const r = await generate({ key, model, image, signal, onProgress,
      prompt: 'Segment and extract only the main subject onto a transparent background. Keep the subject at its original canvas position, scale, lighting, and edge detail, including fine hair. Do not change the subject in any way. Remove everything else, including shadows and background.',
      config: { responseModalities: ['IMAGE'], imageConfig: { background: 'TRANSPARENT', imageSize: big ? '2K' : '1K' } } });
    onProgress?.({ step: 3 });
    return cleanTransparent(r.image);
  }
  const r = await generate({ key, model, image, signal, onProgress, prompt: MASK_PROMPT, config: jsonOut(MASK_SCHEMA), maxSide: 1536 });
  onProgress?.({ step: 3 });
  return cutWithMask(image, r.text, 'Gemini');
}

export async function translate({ key, options, image, lang, signal, onProgress }) {
  const { model } = options;
  if (isGeminiImageModel(model)) {
    const prompt = `Translate all readable text in this image into ${lang.en}.${lang.from ? ` The text is mainly in ${lang.from}.` : ''}
Replace only the text: keep everything else exactly the same — layout, composition, colors, illustrations, photos, and the overall style of the lettering (font style, size, weight, color, effects).
Leave brand logos, URLs and numbers unchanged. Return the edited image.`;
    return (await generate({ key, model, image, signal, onProgress, prompt, config: { responseModalities: ['TEXT', 'IMAGE'] } })).image;
  }
  const { regionPrompt, drawRegions, REGION_SCHEMA } = await import('./regions.js');
  const r = await generate({ key, model, image, signal, onProgress, prompt: regionPrompt(lang), config: jsonOut(REGION_SCHEMA) });
  return drawRegions(image, r.text, lang, 'Gemini', onProgress);
}
