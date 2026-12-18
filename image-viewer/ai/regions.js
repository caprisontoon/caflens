// 글자 위치를 0~1000 비율 좌표로 돌려주는 모델(Gemini, OpenAI 호환)용 지시문과 결과 그리기
import { AiError } from './common.js';
import { renderRegions } from './render.js';

export const REGION_SCHEMA = {
  type: 'object',
  required: ['regions'],
  properties: {
    regions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['box_2d', 'translated', 'text_color', 'bold', 'align'],
        properties: {
          box_2d: { type: 'array', items: { type: 'integer' }, minItems: 4, maxItems: 4, description: '[ymin, xmin, ymax, xmax], each 0-1000 relative to the image size' },
          translated: { type: 'string' },
          text_color: { type: 'string', description: '#RRGGBB' },
          bold: { type: 'boolean' },
          align: { type: 'string', enum: ['left', 'center', 'right'] },
        },
      },
    },
  },
};

export const regionPrompt = (lang) =>
`Find every piece of readable text in this image and translate it into ${lang.en}.${lang.from ? ` The text is mainly in ${lang.from}.` : ''}

Return only JSON in this form, with no other text:
{"regions":[{"box_2d":[ymin,xmin,ymax,xmax],"translated":"...","text_color":"#RRGGBB","bold":false,"align":"left"}]}

- One region per paragraph or label; group the lines of one paragraph together.
- box_2d: a tight box around the text, in integers from 0 to 1000 relative to the image height and width.
- translated: natural ${lang.en} that fits the context (UI label, sign, comic speech, menu, etc.), short enough to fit roughly the same space. Use \\n where a line break should go.
- text_color, bold and align as they appear in the image. align is left, center or right.

Leave out text that is already in ${lang.en}, and text that should not be translated (brand logos, URLs, codes, numbers on their own).
If there is no text to translate, return {"regions":[]}.`;

/** 모델이 돌려준 글(JSON)을 읽어 원본 위에 그림 */
export async function drawRegions(image, text, lang, name, onProgress) {
  const s = String(text || ''), from = s.indexOf('{'), to = s.lastIndexOf('}');
  let list;
  try { list = JSON.parse(s.slice(from, to + 1)).regions; } catch {}
  if (!Array.isArray(list)) throw new AiError(`${name} 응답을 해석하지 못했습니다.\n다시 시도하거나 다른 모델을 골라 보세요.`);
  const regions = [];
  for (const r of list) {
    const b = r?.box_2d;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite) || !String(r.translated || '').trim()) continue;
    const [y0, x0, y1, x1] = b.map((v) => Math.max(0, Math.min(1000, v)));
    if (x1 > x0 && y1 > y0) regions.push({ ...r, translated: String(r.translated), x: x0, y: y0, width: x1 - x0, height: y1 - y0, align: ['left', 'center', 'right'].includes(r.align) ? r.align : 'left' });
  }
  if (!regions.length) throw new AiError('번역할 글자를 찾지 못했습니다.\n이미 고른 언어이거나 글자가 없는 이미지예요.');
  onProgress?.({ step: 3, text: `글자 ${regions.length}곳을 다시 그리는 중…`, count: regions.length });
  return renderRegions(image, regions, image.naturalWidth / 1000, image.naturalHeight / 1000, lang);
}
