// 글자 지우고 다시 쓰기 — 글자 위치·번역문을 돌려주는 API(Claude)의 결과를 원본 위에 그림
import { canvasToBlob } from './common.js';

const FONT_STACK = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR","Noto Sans JP","Noto Sans SC","Microsoft YaHei","Yu Gothic","Meiryo","Segoe UI","Leelawadee UI","Nirmala UI",sans-serif';

/* 원래 글자 지우기
 *  1) 글자 칸 바깥 네 변의 색으로 안쪽 배경을 이어서 계산 (쿤스 패치 — 그라데이션이 그대로 이어짐)
 *  2) 그 배경과 색이 다른 점(= 글자 획)만 골라 조금 넓힘
 *  3) 그 점만 1)의 계산한 배경으로 채움 → 글자 사이의 배경 무늬는 그대로 남음 */
function findStrokes(ctx, W, H, box, pad) {
  const x0 = Math.max(0, Math.floor(box.x - pad)), y0 = Math.max(0, Math.floor(box.y - pad));
  const x1 = Math.min(W, Math.ceil(box.x + box.width + pad)), y1 = Math.min(H, Math.ceil(box.y + box.height + pad));
  const w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4) return null;
  const img = ctx.getImageData(x0, y0, w, h), d = img.data;
  // 네 변: 중앙값 필터로 테두리를 지나가는 글자 획·잡티를 무시하고 배경만 남김
  const edge = (len, at) => {
    const a = new Float32Array(len * 3);
    for (let i = 0; i < len; i++) for (let c = 0; c < 3; c++) a[i * 3 + c] = at(i, c);
    const o = new Float32Array(a.length), r = Math.max(3, Math.round(len * 0.06));
    const win = [];
    for (let i = 0; i < len; i++) for (let c = 0; c < 3; c++) {
      win.length = 0;
      for (let k = Math.max(0, i - r); k <= Math.min(len - 1, i + r); k++) win.push(a[k * 3 + c]);
      win.sort((p, q) => p - q);
      o[i * 3 + c] = win[win.length >> 1];
    }
    return o;
  };
  const px = (x, y, c) => d[(y * w + x) * 4 + c];
  const top = edge(w, (i, c) => (px(i, 0, c) + px(i, Math.min(1, h - 1), c)) / 2);
  const bot = edge(w, (i, c) => (px(i, h - 1, c) + px(i, Math.max(0, h - 2), c)) / 2);
  const left = edge(h, (i, c) => (px(0, i, c) + px(Math.min(1, w - 1), i, c)) / 2);
  const right = edge(h, (i, c) => (px(w - 1, i, c) + px(Math.max(0, w - 2), i, c)) / 2);
  const bg = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const v = h > 1 ? y / (h - 1) : 0;
    for (let x = 0; x < w; x++) {
      const u = w > 1 ? x / (w - 1) : 0;
      for (let c = 0; c < 3; c++) {
        const lin = (1 - v) * top[x * 3 + c] + v * bot[x * 3 + c] + (1 - u) * left[y * 3 + c] + u * right[y * 3 + c];
        const cor = (1 - u) * (1 - v) * top[c] + u * (1 - v) * top[(w - 1) * 3 + c] + (1 - u) * v * bot[c] + u * v * bot[(w - 1) * 3 + c];
        bg[(y * w + x) * 3 + c] = lin - cor;
      }
    }
  }
  // 글자 획 찾기 → 넓히기
  const mask = new Uint8Array(w * h);
  let marked = 0;
  for (let p = 0; p < w * h; p++) {
    const dist = Math.abs(d[p * 4] - bg[p * 3]) + Math.abs(d[p * 4 + 1] - bg[p * 3 + 1]) + Math.abs(d[p * 4 + 2] - bg[p * 3 + 2]);
    if (dist > 54) { mask[p] = 1; marked++; }
  }
  // 배경이 복잡해서 거의 다 글자로 잡히면 칸 전체를 지울 곳으로
  const wide = marked > w * h * 0.7 ? new Uint8Array(w * h).fill(1) : widen(mask, w, h, Math.max(1, Math.round(pad * 0.6)));
  return { x0, y0, w, h, mask: wide, bg };
}
// 표시된 점을 사방으로 r 만큼 넓힘 (가로 → 세로로 나눠 큰 글자도 빠르게)
function widen(src, w, h, r) {
  const tmp = new Uint8Array(src.length), out = new Uint8Array(src.length);
  const pass = (a, b, n, m, step, jump) => {
    for (let j = 0; j < m; j++) {
      const o = j * jump;
      for (let i = 0, last = -1e9; i < n; i++) { if (a[o + i * step]) last = i; if (i - last <= r) b[o + i * step] = 1; }
      for (let i = n - 1, last = 1e9; i >= 0; i--) { if (a[o + i * step]) last = i; if (last - i <= r) b[o + i * step] = 1; }
    }
  };
  pass(src, tmp, w, h, 1, w); pass(tmp, out, h, w, w, 1);
  return out;
}
// 계산한 배경으로 채우기
function fillComputed(ctx, s) {
  const img = ctx.getImageData(s.x0, s.y0, s.w, s.h), d = img.data;
  for (let p = 0; p < s.w * s.h; p++) {
    if (!s.mask[p]) continue;
    d[p * 4] = s.bg[p * 3]; d[p * 4 + 1] = s.bg[p * 3 + 1]; d[p * 4 + 2] = s.bg[p * 3 + 2]; d[p * 4 + 3] = 255;
  }
  ctx.putImageData(img, s.x0, s.y0);
}
/** regions: [{ x, y, width, height, translated, text_color, bold, align }] · sx, sy: 그 좌표를 원본 크기로 바꾸는 배율 */
export async function renderRegions(image, regions, sx, sy, lang) {
  const W = image.naturalWidth, H = image.naturalHeight;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const rtl = lang.code === 'ar';
  const boxes = regions.map((r) => {
    let x = Math.round(r.x * sx), y = Math.round(r.y * sy);
    let w = Math.round(r.width * sx), h = Math.round(r.height * sy);
    x = Math.max(0, Math.min(W - 1, x)); y = Math.max(0, Math.min(H - 1, y));
    w = Math.max(4, Math.min(W - x, w)); h = Math.max(4, Math.min(H - y, h));
    return { x, y, w, h };
  });
  // 원래 글자 지우기: 단색으로 덮지 않고 주변 배경을 이어서 글자 획만 지움
  //  (모든 칸의 획을 원본에서 먼저 찾은 뒤 채움 — 옆 칸을 지운 자국이 섞이지 않게)
  const strokes = boxes.map((b) => findStrokes(ctx, W, H, { x: b.x, y: b.y, width: b.w, height: b.h }, Math.max(3, Math.round(Math.min(b.w, b.h) * 0.12))));
  for (const s of strokes) if (s) fillComputed(ctx, s);
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i], { x, y, w, h } = boxes[i];
    // 번역문 쓰기
    drawFittedText(ctx, r.translated || '', { x, y, w, h }, {
      color: safeColor(r.text_color, '#000000'),
      bold: !!r.bold,
      align: r.align || 'center',
      rtl,
    });
  }
  return canvasToBlob(c, 'image/png');
}

function safeColor(c, fallback) {
  return typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : fallback;
}

// 공백이 있는 언어는 단어 단위, 한중일·태국어는 글자 단위로 줄바꿈
const CJK = /[぀-ヿ㐀-鿿豈-﫿＀-￯฀-๿]/;
function tokenize(text) {
  const out = [];
  let buf = '';
  for (const ch of text) {
    if (/\s/.test(ch)) { if (buf) out.push(buf); buf = ''; out.push(' '); }
    else if (CJK.test(ch)) { if (buf) out.push(buf); buf = ''; out.push(ch); }
    else buf += ch;
  }
  if (buf) out.push(buf);
  return out;
}
function wrapLines(ctx, text, maxW) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const tok of tokenize(para)) {
      const test = line + tok;
      if (line && ctx.measureText(test.trimEnd()).width > maxW) {
        lines.push(line.trimEnd());
        line = tok === ' ' ? '' : tok;
      } else {
        line = test;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
function drawFittedText(ctx, text, box, { color, bold, align, rtl }) {
  if (!text.trim()) return;
  const weight = bold ? '700' : '400';
  const LH = 1.18;
  let lo = 6, hi = Math.max(6, Math.floor(box.h)), best = lo, bestLines = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    ctx.font = `${weight} ${mid}px ${FONT_STACK}`;
    const lines = wrapLines(ctx, text, box.w);
    const tooWide = lines.some((l) => ctx.measureText(l).width > box.w * 1.02);
    if (!tooWide && lines.length * mid * LH <= box.h * 1.08) { best = mid; bestLines = lines; lo = mid + 1; }
    else hi = mid - 1;
  }
  ctx.font = `${weight} ${best}px ${FONT_STACK}`;
  const lines = bestLines || wrapLines(ctx, text, box.w);
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = align;
  const ax = align === 'left' ? box.x : align === 'right' ? box.x + box.w : box.x + box.w / 2;
  const total = lines.length * best * LH;
  let yy = box.y + (box.h - total) / 2 + (best * LH) / 2;
  for (const l of lines) {
    ctx.fillText(l, ax, yy, box.w * 1.02);
    yy += best * LH;
  }
}
