// AI API 파일들이 같이 쓰는 도우미

/** 화면에 그대로 보여 줄 오류. 첫 줄은 제목, 둘째 줄은 설명. badKey: API 키가 틀렸을 때 */
export class AiError extends Error {
  constructor(message, { badKey = false } = {}) { super(message); this.name = 'AiError'; this.badKey = badKey; }
}

export function canvasToBlob(canvas, type = 'image/png', q) {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('이미지 변환 실패'))), type, q));
}
export async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}
/** 이미지를 w×h 로 줄여 JPEG base64 로 (투명 배경은 흰색) */
export async function encodeJpeg(image, w, h, maxBytes = 4.5 * 1024 * 1024) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  for (const q of [0.92, 0.85, 0.75, 0.6]) {
    const blob = await canvasToBlob(c, 'image/jpeg', q);
    if (blob.size <= maxBytes) return blobToBase64(blob);
  }
  throw new AiError('이미지가 너무 큽니다.');
}

export function base64ToBlob(b64, type) {
  const bin = atob(b64.replace(/\s/g, '')), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** 본체(api-relay.js)가 대신 부르는 요청. form: [{ name, value } | { name, filename, type, data }] */
export async function relay(url, { method = 'POST', headers = {}, json, form, signal } = {}) {
  const desk = window.desktop, id = crypto.randomUUID();
  const stop = () => desk.apiCancel(id);
  signal?.throwIfAborted();
  signal?.addEventListener('abort', stop, { once: true });
  let r;
  try { r = await desk.apiCall(id, { url, method, headers, json, form }); }
  catch (e) {
    signal?.throwIfAborted();
    const msg = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
    throw new AiError(/^[가-힣]/.test(msg) ? msg : `API 서버에 연결하지 못했습니다.\n주소와 인터넷 연결을 확인해 주세요. (${msg})`);
  } finally { signal?.removeEventListener('abort', stop); }
  signal?.throwIfAborted();
  return {
    status: r.status, ok: r.status >= 200 && r.status < 300, type: r.type,
    blob: () => new Blob([r.body], { type: r.type.split(';')[0] }),
    text: () => new TextDecoder().decode(r.body),
    json() { try { return JSON.parse(this.text()); } catch { return null; } },
  };
}
/** 오류 응답에서 읽을 만한 설명을 찾음 */
export function errorText(res) {
  const j = res.json();
  const m = j?.error?.message || j?.detail || j?.message || j?.errors?.[0]?.title || j?.error;
  return String(typeof m === 'string' ? m : /^text\/plain/.test(res.type) ? res.text() : '잠시 후 다시 시도해 주세요.').slice(0, 300);
}

/** 이미지를 업로드 칸으로 (긴 변을 maxSide 까지 줄임) */
export async function imageUpload(image, name, maxSide) {
  const W = image.naturalWidth, H = image.naturalHeight, k = Math.min(1, maxSide / Math.max(W, H));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(image, 0, 0, c.width, c.height);
  const blob = await canvasToBlob(c, 'image/jpeg', 0.95);
  return { name, filename: 'image.jpg', type: 'image/jpeg', data: new Uint8Array(await blob.arrayBuffer()) };
}
/** 배경을 지운 결과를 PNG 로. API 가 줄여서 돌려줬으면 투명도만 가져와 원본 해상도에 적용 */
export async function fitCutout(image, blob) {
  let cut;
  try { cut = await createImageBitmap(blob); } catch { throw new AiError('API가 이미지를 돌려주지 않았어요.'); }
  const W = image.naturalWidth, H = image.naturalHeight;
  if (Math.abs(cut.width / cut.height - W / H) > 0.02 * (W / H)) throw new AiError('결과 이미지의 비율이 원본과 달라요.\n잘라 내지 않고 돌려주는 설정인지 확인해 주세요.');
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  if (cut.width < W) { g.drawImage(image, 0, 0); g.globalCompositeOperation = 'destination-in'; }
  g.drawImage(cut, 0, 0, W, H);
  cut.close();
  return canvasToBlob(c, 'image/png');
}
