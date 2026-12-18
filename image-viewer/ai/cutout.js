// 윤곽(마스크)을 글로 돌려주는 모델의 답으로 배경 지우기
//  1) 윤곽을 흑백 마스크로 그림 (다각형 좌표 또는 base64 PNG — 모델마다 다르게 줄 수 있어 둘 다 읽음)
//  2) 원본 사진의 경계에 맞춰 가장자리를 다듬음 (가이디드 필터)
//  3) 원본 해상도 그대로 투명도만 적용
import { AiError, canvasToBlob, base64ToBlob } from './common.js';

export const MASK_SCHEMA = {
  type: 'object',
  required: ['subjects'],
  properties: {
    subjects: {
      type: 'array',
      items: {
        type: 'object',
        required: ['box_2d', 'mask', 'label'],
        properties: {
          box_2d: { type: 'array', items: { type: 'integer' }, description: '[ymin, xmin, ymax, xmax] normalized to 0-1000' },
          mask: { type: 'array', items: { type: 'array', items: { type: 'integer' } }, description: 'The segmentation mask of the item as a polygon of [x,y] coordinates, normalized to 0-1000' },
          label: { type: 'string' },
        },
      },
    },
  },
};
export const MASK_PROMPT =
`Give the segmentation masks for the main subject of this image, so that the background can be removed.
Include everything that belongs to the subject: hair, clothes, and objects being held or worn. If several people or things are equally the main subject, return one entry for each. Do not include the background, the floor, or shadows.
Trace each outline closely, with many points where it curves.
Output JSON: {"subjects":[{"box_2d":[ymin,xmin,ymax,xmax],"mask":[[x,y],...],"label":"..."}]}. All coordinates are integers from 0 to 1000 relative to the whole image.
If there is no clear subject, return {"subjects":[]}.`;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pairs = (flat) => { const o = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; };
/** [[x,y]…] · [x,y,x,y…] · [[x,y,x,y…]…] · [[[x,y]…]…] 를 모두 다각형 목록으로 */
function polygons(m) {
  if (!Array.isArray(m) || !m.length) return [];
  if (m.every(isNum)) return [pairs(m)];
  if (m.every((p) => Array.isArray(p) && p.length === 2 && p.every(isNum))) return [m];
  return m.flatMap(polygons);
}
const boundsOf = (pts) => pts.reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [1e9, 1e9, -1e9, -1e9]);
function iou(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  const i = w > 0 && h > 0 ? w * h : 0, s = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
  return i / (s(a) + s(b) - i || 1);
}
/** 좌표 순서(x,y / y,x)와 기준(이미지 전체 / 칸 안)이 헷갈린 답은 box_2d 와 가장 잘 맞는 쪽으로 읽음 */
function alignToBox(polys, box) {
  if (!box) return polys;
  const [x0, y0, x1, y1] = box, inBox = ([x, y]) => [x0 + (x / 1000) * (x1 - x0), y0 + (y / 1000) * (y1 - y0)], flip = ([x, y]) => [y, x];
  const tries = [(p) => p, flip, inBox, (p) => inBox(flip(p))].map((f) => polys.map((pl) => pl.map(f)));
  const score = (t) => iou(boundsOf(t.flat()), box);
  // 원래 읽기가 충분히 맞으면 그대로, 아니면 뚜렷하게 더 맞는 것으로
  return tries.reduce((best, t) => (score(t) > score(best) + 0.1 ? t : best));
}

async function drawMask(g, S, T, item) {
  const b = item?.box_2d;
  const box = Array.isArray(b) && b.length === 4 && b.every(isNum) && b[2] > b[0] && b[3] > b[1] ? [b[1], b[0], b[3], b[2]] : null;
  if (typeof item?.mask === 'string') {
    if (!box) return false;
    let bmp;
    try { bmp = await createImageBitmap(base64ToBlob(item.mask.replace(/^data:[^,]*,/, ''), 'image/png')); } catch { return false; }
    // 밝기 = 확률 → 투명도로
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const q = c.getContext('2d'); q.drawImage(bmp, 0, 0); bmp.close();
    const im = q.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < im.data.length; i += 4) { im.data[i + 3] = im.data[i]; im.data[i] = im.data[i + 1] = im.data[i + 2] = 255; }
    q.putImageData(im, 0, 0);
    g.drawImage(c, (box[0] / 1000) * S, (box[1] / 1000) * T, ((box[2] - box[0]) / 1000) * S, ((box[3] - box[1]) / 1000) * T);
    return true;
  }
  const polys = alignToBox(polygons(item?.mask).filter((p) => p.length >= 3), box);
  if (!polys.length) return false;
  g.beginPath();
  for (const p of polys) { p.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo']((x / 1000) * S, (y / 1000) * T)); g.closePath(); }
  g.fill('evenodd');
  return true;
}

// 반지름 r 네모 평균 (가로·세로 누적합)
function boxMean(src, w, h, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const pass = (a, b, n, m, step, jump) => {
    for (let j = 0; j < m; j++) {
      const o = j * jump; let sum = 0, cnt = 0;
      for (let i = 0; i < Math.min(r, n); i++) { sum += a[o + i * step]; cnt++; }
      for (let i = 0; i < n; i++) {
        if (i + r < n) { sum += a[o + (i + r) * step]; cnt++; }
        if (i - r - 1 >= 0) { sum -= a[o + (i - r - 1) * step]; cnt--; }
        b[o + i * step] = sum / cnt;
      }
    }
  };
  pass(src, tmp, w, h, 1, w); pass(tmp, out, h, w, w, 1);
  return out;
}
/** 가이디드 필터: 마스크의 경계를 사진의 실제 경계 쪽으로 옮김. 사진에 경계가 없는 곳은 번지기만 하므로 원래 윤곽을 씀 */
export function refineMask(gray, mask, w, h, r, eps = 1e-3) {
  const mul = (a, b) => { const o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = a[i] * b[i]; return o; };
  const mI = boxMean(gray, w, h, r), mP = boxMean(mask, w, h, r), mIP = boxMean(mul(gray, mask), w, h, r), mII = boxMean(mul(gray, gray), w, h, r);
  const a = new Float32Array(gray.length), b = new Float32Array(gray.length);
  for (let i = 0; i < a.length; i++) { a[i] = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + eps); b[i] = mP[i] - a[i] * mI[i]; }
  const mA = boxMean(a, w, h, r), mB = boxMean(b, w, h, r), out = new Float32Array(gray.length);
  for (let i = 0; i < out.length; i++) {
    const q = Math.max(0, Math.min(1, (mA[i] * gray[i] + mB[i] - 0.5) * 2 + 0.5));
    const v = Math.max(0, mII[i] - mI[i] * mI[i]), k = v / (v + 0.0015); // 둘레의 밝기 변화가 클수록 다듬은 쪽
    out[i] = k * q + (1 - k) * mask[i];
  }
  return out;
}

/** 모델이 돌려준 JSON 글로 배경을 지운 PNG 를 만듦 */
export async function cutWithMask(image, text, name) {
  const s = String(text || '');
  let list;
  try { const j = JSON.parse(s.slice(s.search(/[[{]/), Math.max(s.lastIndexOf('}'), s.lastIndexOf(']')) + 1)); list = Array.isArray(j) ? j : j.subjects; } catch {}
  if (!Array.isArray(list)) throw new AiError(`${name} 응답을 해석하지 못했습니다.\n다시 시도하거나 다른 모델을 골라 보세요.`);
  if (!list.length) throw new AiError('오려 낼 주인공을 찾지 못했습니다.\n사람이나 물건이 뚜렷한 사진으로 해 보세요.');
  const W = image.naturalWidth, H = image.naturalHeight, k = Math.min(1, 1536 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  let drawn = 0;
  for (const it of list) if (await drawMask(g, w, h, it)) drawn++;
  const m = g.getImageData(0, 0, w, h), mask = new Float32Array(w * h);
  let area = 0;
  for (let i = 0; i < mask.length; i++) area += mask[i] = m.data[i * 4 + 3] / 255;
  if (!drawn || area < mask.length * 0.001) throw new AiError('주인공의 윤곽을 받지 못했습니다.\n다시 시도하거나 다른 모델을 골라 보세요.');
  g.clearRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
  const alpha = refineMask(gray, mask, w, h, Math.max(3, Math.round(Math.max(w, h) * 0.008)));
  for (let i = 0; i < alpha.length; i++) { m.data[i * 4] = m.data[i * 4 + 1] = m.data[i * 4 + 2] = 255; m.data[i * 4 + 3] = Math.round(alpha[i] * 255); }
  g.putImageData(m, 0, 0);
  const o = document.createElement('canvas'); o.width = W; o.height = H;
  const q = o.getContext('2d');
  q.drawImage(image, 0, 0);
  q.globalCompositeOperation = 'destination-in';
  q.imageSmoothingQuality = 'high';
  q.drawImage(c, 0, 0, W, H);
  return canvasToBlob(o, 'image/png');
}

/** 투명 배경 이미지를 새로 만들어 주는 모델의 결과: 빈 곳에 남은 아주 옅은 점을 지움 */
export async function cleanTransparent(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0); bmp.close();
  const im = g.getImageData(0, 0, c.width, c.height);
  let clear = 0;
  for (let i = 3; i < im.data.length; i += 4) if (im.data[i] < 16) { im.data[i] = 0; clear++; }
  if (!clear) throw new AiError('배경이 지워지지 않은 이미지가 왔어요.\n다시 시도해 주세요.');
  g.putImageData(im, 0, 0);
  return canvasToBlob(c, 'image/png');
}
