// Claude (Anthropic) — 글자 위치·색·번역문을 JSON 으로 받아 원본 위에 다시 그림
import { AiError, encodeJpeg } from './common.js';
import { renderRegions } from './render.js';

const CLAUDE_MODEL = 'claude-opus-5-5';

// Claude가 이미지를 내부적으로 줄이는 크기 (고해상도 모델: 긴 변 2576px, 4784 비주얼 토큰).
// 미리 이 크기로 줄여 보내면 돌려받는 좌표를 그대로 쓸 수 있다.
function roundHalfEven(x) {
  const f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
function resizedSize(width, height, maxEdge = 2576, maxTokens = 4784) {
  const fits = (w, h) =>
    Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge &&
    Math.ceil(w / 28) * Math.ceil(h / 28) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) {
    const [h, w] = resizedSize(height, width, maxEdge, maxTokens);
    return [w, h];
  }
  const aspect = width / height;
  let lo = 1, hi = width;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid; else hi = mid;
  }
  return [lo, Math.max(roundHalfEven(lo / aspect), 1)];
}

const REGION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['regions'],
  properties: {
    regions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['x', 'y', 'width', 'height', 'original', 'translated', 'text_color', 'background_color', 'bold', 'align'],
        properties: {
          x: { type: 'integer', description: 'left edge of the text box, in pixels' },
          y: { type: 'integer', description: 'top edge of the text box, in pixels' },
          width: { type: 'integer', description: 'box width in pixels' },
          height: { type: 'integer', description: 'box height in pixels' },
          original: { type: 'string' },
          translated: { type: 'string', description: 'translation; use \\n where a line break should go' },
          text_color: { type: 'string', description: 'text color as #RRGGBB' },
          background_color: { type: 'string', description: 'color directly behind the text as #RRGGBB' },
          bold: { type: 'boolean' },
          align: { type: 'string', enum: ['left', 'center', 'right'] },
        },
      },
    },
  },
};

// 공식 Anthropic SDK — 빌드할 때 vendor/ 로 묶어 앱에 넣음 (scripts/copy-web.js)
const loadAnthropicSdk = () => import('../vendor/anthropic.js');

/** 키 확인 (모델 정보만 읽어서 요금이 들지 않음) */
export async function test({ key, signal }) {
  const { default: Anthropic } = await loadAnthropicSdk();
  try { await new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true }).models.retrieve(CLAUDE_MODEL, {}, { signal }); }
  catch (e) { signal?.throwIfAborted(); throw claudeError(e, Anthropic); }
}

export async function translate({ key, image, lang, signal, onProgress }) {
  const W = image.naturalWidth, H = image.naturalHeight;
  const [rw, rh] = resizedSize(W, H);
  const data = await encodeJpeg(image, rw, rh);

  const mod = await loadAnthropicSdk();
  const Anthropic = mod.default;
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });

  const prompt =
`This image is ${rw}x${rh} pixels. Find every piece of readable text in it and translate it into ${lang.en}.${lang.from ? ` The text is mainly in ${lang.from}.` : ''}

For each text block return one region:
- x, y, width, height: a tight box around the text, in absolute pixels of this ${rw}x${rh} image (origin top-left). Group the lines of one paragraph or label into one region.
- original: the text as written.
- translated: natural ${lang.en} that fits the context (UI label, sign, comic speech, menu, etc.). Keep the meaning short enough to fit roughly the same space. Insert \\n where line breaks should go.
- text_color and background_color as #RRGGBB. background_color is the color directly behind the text, used to paint over the original text.
- bold and align as they appear.

Leave out text that is already in ${lang.en}, and text that should not be translated (brand logos, URLs, codes, numbers on their own).
If there is no text to translate, return an empty regions array.`;

  let resp;
  try {
    resp = await client.beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: {
        effort: 'medium',
        format: { type: 'json_schema', schema: REGION_SCHEMA },
      },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
          { type: 'text', text: prompt },
        ],
      }],
    }, { signal });
  } catch (e) {
    signal?.throwIfAborted();
    throw claudeError(e, Anthropic);
  }

  if (resp.stop_reason === 'refusal') {
    throw new AiError('Claude가 이 이미지의 처리를 거절했습니다.' + (resp.stop_details?.explanation ? `\n${resp.stop_details.explanation}` : ''));
  }
  if (resp.stop_reason === 'max_tokens') throw new AiError('글자가 너무 많아 응답이 잘렸습니다.');
  const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new AiError('Claude 응답을 해석하지 못했습니다.'); }
  const regions = parsed.regions || [];
  if (!regions.length) throw new AiError('번역할 글자를 찾지 못했습니다.\n이미 고른 언어이거나 글자가 없는 이미지예요.');

  onProgress?.({ step: 3, text: `글자 ${regions.length}곳을 다시 그리는 중…`, count: regions.length });
  return renderRegions(image, regions, W / rw, H / rh, lang);
}

function claudeError(e, A) {
  const detail = e?.error?.error?.message || e?.message || String(e);
  if (e instanceof A.AuthenticationError) return new AiError('Anthropic API 키가 올바르지 않습니다.', { badKey: true });
  if (e instanceof A.PermissionDeniedError) return new AiError('이 API 키로는 해당 모델을 사용할 권한이 없습니다.', { badKey: true });
  if (e instanceof A.RateLimitError) return new AiError('요청이 너무 많습니다.\n잠시 후 다시 시도하세요.');
  if (e instanceof A.APIConnectionError) return new AiError('Anthropic 서버에 연결하지 못했습니다.\n인터넷 연결을 확인해 주세요.');
  if (e instanceof A.BadRequestError) return new AiError('요청 오류\n' + detail);
  if (e instanceof A.APIError) return new AiError(`API 오류 (${e.status ?? '?'})\n${detail}`);
  return new AiError(detail);
}
