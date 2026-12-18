// CafLens (Cafein AI Labs) — 데스크톱(Electron) 화면 코드
//  - preload 가 window.desktop 을 열어 주고, 파일 읽기·목록·휴지통·저장을 맡긴다
//  - AI 기능은 모두 API 로 동작하고, API 는 환경설정 > AI 연결에서 붙임 (기본 목록은 ai/providers.js, 실행 파일은 처음 쓸 때만 불러옴)
//  - TIFF/HEIC 변환기는 처음 쓸 때만 불러와 시작을 가볍게
import { LANGS } from './langs.js';
import { PROVIDERS, FEATURES } from './ai/providers.js';
import { customProvider } from './ai/custom.js';

const $ = (s) => document.querySelector(s);
const desk = window.desktop;
if (!desk) {
  document.body.innerHTML = '<p style="padding:40px;color:#ECECEE;font:15px sans-serif">CafLens는 Windows 데스크톱 앱에서 실행해 주세요.</p>';
  throw new Error('desktop bridge missing');
}
const APP_NAME = 'CafLens';

/* ================= 파일 형식 ================= */
const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', pjpeg: 'image/jpeg', pjp: 'image/jpeg',
  png: 'image/png', apng: 'image/apng', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', cur: 'image/x-icon', svg: 'image/svg+xml',
  tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif',
};
const extOf = (n) => { const i = n.lastIndexOf('.'); return i >= 0 ? n.slice(i + 1).toLowerCase() : ''; };
const isImageName = (n) => extOf(n) in EXT_MIME;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/* ================= 환경설정 값 ================= */
const PREFS_KEY = 'image-viewer.prefs';
const PREF_DEFAULTS = {
  wheel: 'navigate',     // 'navigate' | 'zoom'  (Ctrl 을 누르면 반대)
  loop: false,           // 끝에서 처음으로
  sort: 'name',          // 'name' | 'mtime' | 'size'
  order: 'asc',          // 'asc' | 'desc'
  confirmDelete: true,   // 데스크톱만 (웹은 영구 삭제라 항상 확인)
  upscale: false,        // 작은 이미지도 화면에 맞게 키우기
  bg: 'checker',         // 'checker' | 'dark' | 'black' | 'white'
  edge: true,            // 가장자리 이전/다음 버튼
  minimap: true,
  autoUpdate: true,      // 새 버전을 자동으로 확인해서 알려 줌 (받는 것은 팝업에서 눌러야)
  assocAsked: false,     // 처음 실행 때 "CafLens로 열 이미지 형식"을 물어봤는지
};
const prefs = (() => {
  try { return { ...PREF_DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { ...PREF_DEFAULTS }; }
})();
function savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }

const sortItems = (items) => {
  const dir = prefs.order === 'desc' ? -1 : 1;
  const by = prefs.sort;
  return items.sort((a, b) => {
    let d = 0;
    if (by === 'mtime') d = (a.mtime || 0) - (b.mtime || 0);
    else if (by === 'size') d = (a.size || 0) - (b.size || 0);
    return (d || collator.compare(a.name, b.name)) * dir;
  });
};
// 경로 도우미
const lastSep = (p) => Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
const baseName = (p) => p.slice(lastSep(p) + 1);
const dirName = (p) => { const i = lastSep(p); return i <= 0 ? p : (i === 2 && p[1] === ':' ? p.slice(0, 3) : p.slice(0, i)); };
const joinPath = (dir, name) => (/[\\/]$/.test(dir) ? dir + name : dir + desk.sep + name);

/* ================= 상태 ================= */
// item: { name, path?, dirPath? | file? (경로 없이 끌어 놓은 이미지), size?, mtime?, w?, h? }
//       pasted: 붙여넣고 아직 저장하지 않은 이미지 (file 이 있고, 폴더를 연 상태였으면 dirPath = 그 폴더)
const state = {
  items: [],
  index: -1,
  dir: null,            // 지금 연 폴더 경로
  natW: 0, natH: 0,
  scale: 1, tx: 0, ty: 0,
  fit: true,
  view: 'orig',         // 'orig' | 'tr'(번역본) | 'nk'(누끼)
  shown: null,          // 실제로 화면에 다 그려진 항목 (삭제는 이 항목에만)
};
const results = new Map(); // item -> { tr?: { blob, url, lang, langLabel }, nk?: { blob, url } }
const variant = (item, kind) => (item && kind !== 'orig' ? results.get(item)?.[kind] : null);
// 작업하는 사이 같은 폴더를 다시 열면 목록의 항목이 새로 만들어지므로 경로로 찾음 (없으면 null)
function itemNow(item) {
  if (state.items.includes(item)) return item;
  const p = item.path?.toLowerCase();
  return (p && state.items.find((it) => it.path?.toLowerCase() === p)) || null;
}
function putVariant(item, kind, v) {
  // 작업 중에 목록이 바뀌어 이 항목이 없어졌으면 버림 (메모리 누수 방지)
  if (!state.items.includes(item)) { URL.revokeObjectURL(v.url); return false; }
  const r = results.get(item) || {};
  if (r[kind]) URL.revokeObjectURL(r[kind].url);
  r[kind] = v;
  results.set(item, r);
}

const el = {
  stage: $('#stage'), img: $('#img'), spinner: $('#spinner'), empty: $('#empty'), error: $('#error'),
  zoom: $('#zoomLabel'), toolbar: $('#toolbar'), status: $('#statusbar'),
  stPos: $('#stPos'), stName: $('#stName'), stBadge: $('#stBadge'), stMeta: $('#stMeta'), stDir: $('#stDir'), stUpdate: $('#stUpdate'),
  banner: $('#banner'), bannerText: $('#bannerText'), bannerBtn: $('#bannerBtn'), bannerBtn2: $('#bannerBtn2'), bannerIcon: $('#bannerIcon'),
  toast: $('#toast'), toastText: $('#toastText'), toastIcon: $('#toastIcon'), drop: $('#dropHint'),
  modal: $('#modal'), help: $('#help'), trPanel: $('#trPanel'), nkPanel: $('#nkPanel'),
  btnView: $('#btnView'), spinText: $('#spinText'), errTitle: $('#errTitle'), errDesc: $('#errDesc'),
  edgePrev: $('#edgePrev'), edgeNext: $('#edgeNext'), zoomChip: $('#zoomChip'),
  minimap: $('#minimap'), mmBox: $('#mmBox'), mmImg: $('#mmImg'), mmView: $('#mmView'), mmZoom: $('#mmZoom'),
  imgGroup: $('#tbImageGroup'), prefs: $('#prefs'), about: $('#about'), menuPop: $('#menuPop'),
  editDlg: $('#editDlg'), assocDlg: $('#assocDlg'), updDlg: $('#updDlg'),
};
const ICON = (name, cls = 'ic') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const cur = () => state.items[state.index];

/* ================= 디코딩 / 캐시 ================= */
// TIFF·HEIC 변환기는 앱에 들어 있고(vendor/), 처음 필요할 때만 불러옴 — 인터넷 불필요
const scriptCache = {};
function loadScript(src) {
  return (scriptCache[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => { delete scriptCache[src]; rej(new Error('변환 라이브러리를 불러오지 못했습니다.')); };
    document.head.append(s);
  }));
}
// 브라우저 캔버스 한도 (가로·세로 최대 32767px, 넓이 약 2억 6천만 픽셀)
const CANVAS_MAX_SIDE = 32767, CANVAS_MAX_AREA = 268_435_456;
function assertCanvasSize(im) {
  const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
  if (w > CANVAS_MAX_SIDE || h > CANVAS_MAX_SIDE || w * h > CANVAS_MAX_AREA) {
    throw new Error(`이미지가 너무 커서 처리할 수 없어요 (${w}×${h}). 약 2억 6천만 픽셀까지 가능합니다.`);
  }
}
function canvasToBlob(canvas, type = 'image/png', q) {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('이미지 변환 실패'))), type, q));
}
async function decodeTiff(file) {
  await loadScript('vendor/pako_inflate.min.js');
  await loadScript('vendor/UTIF.js');
  const buf = await file.arrayBuffer();
  const ifds = window.UTIF.decode(buf);
  if (!ifds.length) throw new Error('TIFF 이미지가 비어 있습니다.');
  window.UTIF.decodeImage(buf, ifds[0]);
  const rgba = window.UTIF.toRGBA8(ifds[0]);
  const c = document.createElement('canvas');
  c.width = ifds[0].width; c.height = ifds[0].height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), c.width, c.height), 0, 0);
  return canvasToBlob(c);
}
// HEIC 변환기는 내부에서 eval(new Function)을 써서, 앱 화면은 그대로 엄격하게 두고
// eval 이 허용된 숨은 프레임(heic.html)에서만 돌림 — 처음 HEIC 를 열 때만 만듦
let heicFrame = null, heicSeq = 0;
const heicWaiting = new Map();
function heicWorker() {
  return (heicFrame ||= new Promise((res, rej) => {
    const f = document.createElement('iframe');
    f.src = 'heic.html'; f.hidden = true; f.setAttribute('aria-hidden', 'true');
    f.onload = () => res(f.contentWindow);
    f.onerror = () => { heicFrame = null; rej(new Error('변환 라이브러리를 불러오지 못했습니다.')); };
    window.addEventListener('message', (e) => {
      if (e.source !== f.contentWindow || !heicWaiting.has(e.data?.id)) return;
      const { ok, fail } = heicWaiting.get(e.data.id); heicWaiting.delete(e.data.id);
      e.data.blob ? ok(e.data.blob) : fail(new Error(e.data.error || 'HEIC 변환 실패'));
    });
    document.body.append(f);
  }));
}
async function decodeHeic(file) {
  const w = await heicWorker();
  const id = ++heicSeq;
  return new Promise((ok, fail) => {
    heicWaiting.set(id, { ok, fail });
    w.postMessage({ id, blob: file }, location.origin);
  });
}

async function fileOf(item) {
  if (item.file) return item.file;
  if (item.path) {
    const data = await desk.readFile(item.path);
    const f = new File([data], item.name, { type: EXT_MIME[extOf(item.name)] || '' });
    item.size = f.size;
    return f;
  }
  throw new Error('파일을 읽을 수 없습니다.');
}

// 최근 본 이미지의 blob URL (LRU). 원본 파일 바이트를 메모리에 들고 있으므로 개수를 적게
const urlCache = new Map(); // item -> objectURL
const CACHE_MAX = 6;
const inflight = new Map(); // item -> Promise<url> (같은 파일을 두 번 읽지 않게)
const isSlowFormat = (name) => /^(tiff?|heic|heif)$/.test(extOf(name));
function urlFor(item) {
  if (urlCache.has(item)) {
    const u = urlCache.get(item);
    urlCache.delete(item); urlCache.set(item, u);
    return Promise.resolve(u);
  }
  if (inflight.has(item)) return inflight.get(item);
  const p = (async () => {
    const file = await fileOf(item);
    item.size = file.size;
    const ext = extOf(item.name);
    let blob;
    if (ext === 'tif' || ext === 'tiff') blob = await decodeTiff(file);
    else if (ext === 'heic' || ext === 'heif') blob = await decodeHeic(file);
    else blob = file.type ? file : new Blob([file], { type: EXT_MIME[ext] || '' });
    const url = URL.createObjectURL(blob);
    if (!state.items.includes(item)) { URL.revokeObjectURL(url); throw new Error('목록에서 사라진 파일'); }
    urlCache.set(item, url);
    for (const [k, v] of urlCache) {
      if (urlCache.size <= CACHE_MAX) break;
      if (k === cur() || k === state.shown) continue;
      urlCache.delete(k); URL.revokeObjectURL(v);
    }
    return url;
  })();
  inflight.set(item, p);
  p.finally(() => inflight.delete(item)).catch(() => {});
  return p;
}
function dropCache(item) {
  const u = urlCache.get(item);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(item); }
  const r = results.get(item);
  if (r) { for (const v of Object.values(r)) URL.revokeObjectURL(v.url); results.delete(item); }
}

/* ================= 표시 ================= */
let showToken = 0;
async function show(i, { keepView = false } = {}) {
  const n = state.items.length;
  if (!n) {
    ++showToken; // 아직 불러오던 이미지가 늦게 그려지지 않게
    state.index = -1;
    state.shown = null;
    el.img.hidden = true; el.img.removeAttribute('src');
    el.empty.hidden = false; el.error.hidden = true; el.spinner.hidden = true;
    updateStatus(); updatePanels();
    return;
  }
  i = Math.max(0, Math.min(n - 1, i));
  state.index = i;
  const item = state.items[i];
  const token = ++showToken;
  el.empty.hidden = true;
  const ext = extOf(item.name);
  el.spinText.textContent = variant(item, state.view) ? '' : ext === 'heic' || ext === 'heif' ? 'HEIC 변환 중…' : ext === 'tif' || ext === 'tiff' ? 'TIFF 변환 중…' : '';
  const spinTimer = setTimeout(() => { if (token === showToken) el.spinner.hidden = false; }, 150);
  try {
    const v = variant(item, state.view);
    const url = v ? v.url : await urlFor(item);
    if (token !== showToken) return;
    const probe = new Image();
    probe.src = url;
    await probe.decode();
    if (token !== showToken) return;
    const w = probe.naturalWidth || 800, h = probe.naturalHeight || 600;
    if (!v) { item.w = w; item.h = h; }
    const sameSize = w === state.natW && h === state.natH;
    el.img.src = url;
    el.img.hidden = false;
    el.error.hidden = true;
    el.img.style.background = v && state.view === 'nk' && nkBg ? nkBg : '';
    state.natW = w; state.natH = h;
    el.img.style.width = w + 'px';
    el.img.style.height = h + 'px';
    state.shown = item;
    if (keepView && sameSize && !state.fit) { clampPan(); apply(); } else fit();
  } catch (e) {
    if (token !== showToken) return;
    console.error(e);
    state.shown = item; // 오류 화면을 본 파일은 지울 수 있게
    el.img.hidden = true;
    el.error.hidden = false;
    el.errTitle.textContent = `"${item.name}" 을(를) 표시할 수 없습니다.`;
    el.errDesc.textContent = e?.message || '지원하지 않는 형식이거나 손상된 파일입니다.';
    apply();
  } finally {
    clearTimeout(spinTimer);
    if (token === showToken) el.spinner.hidden = true;
  }
  updateStatus(); updatePanels();
  preloadNeighbors();
}

// 다음·이전 이미지 파일을 미리 읽어 둠 (디코딩은 볼 때). 변환이 무거운 TIFF·HEIC 는 미리 하지 않음
let preloadTimer = 0;
function preloadNeighbors() {
  clearTimeout(preloadTimer);
  const i = state.index;
  preloadTimer = setTimeout(() => {
    for (const j of [i + 1, i - 1]) {
      const it = state.items[j];
      if (!it || urlCache.has(it) || inflight.has(it) || isSlowFormat(it.name)) continue;
      urlFor(it).catch(() => {});
    }
  }, 150);
}

function go(delta) {
  if (!state.items.length) return;
  const n = state.items.length;
  let next = state.index + delta;
  if (next < 0 || next >= n) {
    if (!prefs.loop || n < 2) { toast(next < 0 ? '첫 번째 이미지입니다' : '마지막 이미지입니다'); return; }
    next = (next + n) % n;
    toast(next === 0 ? '처음으로 돌아왔어요' : '마지막 이미지로 갔어요');
  }
  show(next);
}

/* ================= 확대 / 이동 ================= */
// 좌표는 이미지 영역(#stage) 기준. 옆 패널이 열리면 영역이 좁아진다.
// 영역 크기는 ResizeObserver 가 알려 줄 때만 다시 재서(레이아웃 강제 계산 방지) 보관
const stageSize = { w: el.stage.clientWidth, h: el.stage.clientHeight };
function viewport() {
  return { x: 0, y: 0, w: Math.max(50, stageSize.w), h: Math.max(50, stageSize.h) };
}
const FIT_MARGIN = 24;
function fitScale() {
  const v = viewport();
  return Math.min((v.w - FIT_MARGIN * 2) / state.natW, (v.h - FIT_MARGIN * 2) / state.natH, prefs.upscale ? Infinity : 1);
}
// 화면(client) 좌표 → 이미지 영역 좌표
function toStage(cx, cy) {
  const r = el.stage.getBoundingClientRect();
  return [cx - r.left, cy - r.top];
}
function fit() {
  state.fit = true;
  state.scale = fitScale();
  clampPan(true);
  apply();
}
function actualSize(cx, cy) {
  zoomTo(1, cx, cy);
}
function zoomTo(s, cx, cy) {
  if (!state.natW || el.img.hidden) return;
  const v = viewport();
  if (cx == null) { cx = v.x + v.w / 2; cy = v.y + v.h / 2; } else [cx, cy] = toStage(cx, cy);
  s = Math.max(0.02, Math.min(50, s));
  const k = s / state.scale;
  state.tx = cx - (cx - state.tx) * k;
  state.ty = cy - (cy - state.ty) * k;
  state.scale = s;
  state.fit = false;
  clampPan();
  apply();
}
function zoomBy(factor, cx, cy) { zoomTo(state.scale * factor, cx, cy); }
function clampPan(forceCenter = false) {
  const v = viewport();
  const W = state.natW * state.scale, H = state.natH * state.scale;
  if (forceCenter || W <= v.w) state.tx = v.x + (v.w - W) / 2;
  else state.tx = Math.min(v.x, Math.max(v.x + v.w - W, state.tx));
  if (forceCenter || H <= v.h) state.ty = v.y + (v.h - H) / 2;
  else state.ty = Math.min(v.y, Math.max(v.y + v.h - H, state.ty));
}
// 화면 반영은 한 프레임에 한 번만 (휠·드래그 이벤트가 초당 100번 넘게 와도)
let applyQueued = false;
function apply() {
  if (applyQueued) return;
  applyQueued = true;
  requestAnimationFrame(() => { applyQueued = false; applyNow(); });
}
function applyNow() {
  el.img.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`;
  el.img.classList.toggle('pixel', state.scale >= 3);
  el.zoom.textContent = el.img.hidden ? '—' : Math.round(state.scale * 100) + '%';
  const v = viewport();
  const canPan = !el.img.hidden && (state.natW * state.scale > v.w + 1 || state.natH * state.scale > v.h + 1);
  el.stage.classList.toggle('can-pan', canPan);
  updateMinimap(canPan && prefs.minimap, v);
  if (canPan) maybeShowZoomChip();
  updateEdgeNav();
}

// 옆 패널 열고 닫기·창 크기 변경 → 이미지 다시 맞춤
new ResizeObserver((entries) => {
  const r = entries[entries.length - 1].contentRect;
  stageSize.w = r.width; stageSize.h = r.height;
  if (!state.natW) return;
  if (state.fit) fit(); else { clampPan(); apply(); }
}).observe(el.stage);

/* 미니맵: 이미지가 화면보다 크게 확대됐을 때만. 작은 썸네일을 이미지마다 한 번만 그림 */
const MM_W = 216, MM_H = 240;
const mmScale = () => Math.min(MM_W / state.natW, MM_H / state.natH);
let mmSrc = '';
function updateMinimap(canPan, v) {
  el.minimap.hidden = !canPan;
  if (!canPan) return;
  const k = mmScale();
  const w = Math.max(1, Math.round(state.natW * k)), h = Math.max(1, Math.round(state.natH * k));
  if (mmSrc !== el.img.src) {
    mmSrc = el.img.src;
    const dpr = window.devicePixelRatio || 1;
    const c = el.mmImg;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    c.style.width = w + 'px'; c.style.height = h + 'px';
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'medium';
    try { ctx.drawImage(el.img, 0, 0, c.width, c.height); } catch {}
  }
  el.mmBox.style.width = w + 'px';
  el.mmBox.style.height = h + 'px';
  const x0 = Math.max(0, -state.tx / state.scale), y0 = Math.max(0, -state.ty / state.scale);
  const x1 = Math.min(state.natW, (v.w - state.tx) / state.scale), y1 = Math.min(state.natH, (v.h - state.ty) / state.scale);
  Object.assign(el.mmView.style, { left: x0 * k + 'px', top: y0 * k + 'px', width: Math.max(4, (x1 - x0) * k) + 'px', height: Math.max(4, (y1 - y0) * k) + 'px' });
  el.mmZoom.textContent = Math.round(state.scale * 100) + '%';
}
function mmMoveTo(e) {
  const r = el.mmBox.getBoundingClientRect();
  const k = mmScale();
  const ix = (e.clientX - r.left) / k, iy = (e.clientY - r.top) / k;
  const v = viewport();
  state.tx = v.w / 2 - ix * state.scale;
  state.ty = v.h / 2 - iy * state.scale;
  state.fit = false;
  clampPan(); apply();
}
el.mmBox.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  el.mmBox.setPointerCapture(e.pointerId);
  mmMoveTo(e);
  const move = (ev) => mmMoveTo(ev);
  el.mmBox.addEventListener('pointermove', move);
  el.mmBox.addEventListener('lostpointercapture', () => el.mmBox.removeEventListener('pointermove', move), { once: true });
});

/* 확대 안내 칩 (처음 한 번만) */
const ZOOM_HINT_KEY = 'image-viewer.zoomHintShown';
let zoomHintShown = !!localStorage.getItem(ZOOM_HINT_KEY);
let zoomChipTimer = 0;
function maybeShowZoomChip() {
  if (zoomHintShown) return;
  zoomHintShown = true;
  localStorage.setItem(ZOOM_HINT_KEY, '1');
  const pct = Math.round(state.scale * 100);
  el.zoomChip.innerHTML = `${pct === 100 ? '원본 크기' : '확대'} <b>&nbsp;${pct}%&nbsp;</b> · 드래그해서 이동 · 더블 클릭하면 화면 맞춤`;
  el.zoomChip.hidden = false;
  clearTimeout(zoomChipTimer);
  zoomChipTimer = setTimeout(() => { el.zoomChip.hidden = true; }, 4000);
}

/* 가장자리 이전/다음 버튼: 마우스를 움직일 때만, 1.5초 멈추면 사라짐 */
let edgeTimer = 0;
function updateEdgeNav() {
  const n = state.items.length, i = state.index, loop = prefs.loop && n > 1;
  el.edgePrev.classList.toggle('off', !(loop || (n > 1 && i > 0)));
  el.edgeNext.classList.toggle('off', !(loop || (n > 1 && i < n - 1)));
}
el.stage.addEventListener('pointermove', () => {
  if (!state.items.length || !prefs.edge) return;
  el.stage.classList.add('show-edge');
  clearTimeout(edgeTimer);
  edgeTimer = setTimeout(() => el.stage.classList.remove('show-edge'), 1500);
});
el.stage.addEventListener('pointerleave', () => el.stage.classList.remove('show-edge'));
for (const [b, d] of [[el.edgePrev, -1], [el.edgeNext, 1]]) {
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('dblclick', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => { e.stopPropagation(); go(d); });
}

/* 마우스 휠: 일반 = 이전/다음, Ctrl = 확대/축소 */
let wheelAcc = 0, lastWheelNav = 0, wheelIdle = 0;
window.addEventListener('wheel', (e) => {
  // 창(대화상자)이 열려 있으면 사진은 넘기지 않음. 창 안에서는 휠로 스크롤되게 그대로 둠 (Ctrl+휠 화면 확대만 막음)
  if (isModalOpen()) { if (e.ctrlKey || !e.target.closest?.('.dialog')) e.preventDefault(); return; }
  if (e.target.closest?.('.panel')) return; // 옆 패널 스크롤은 그대로
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
  const dy = (e.deltaY || e.deltaX) * unit;
  const zoomMode = (e.ctrlKey || e.metaKey) !== (prefs.wheel === 'zoom');
  if (zoomMode) {
    zoomBy(Math.exp(-dy * 0.0018), e.clientX, e.clientY);
    return;
  }
  clearTimeout(wheelIdle);
  wheelIdle = setTimeout(() => { wheelAcc = 0; }, 220);
  wheelAcc += dy;
  const now = performance.now();
  if (Math.abs(wheelAcc) >= 40 && now - lastWheelNav > 110) {
    go(wheelAcc > 0 ? 1 : -1);
    wheelAcc = 0;
    lastWheelNav = now;
  }
}, { passive: false });

/* 드래그로 이동 */
let drag = null;
el.stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || el.img.hidden || !el.stage.classList.contains('can-pan')) return;
  drag = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty, id: e.pointerId };
  el.stage.setPointerCapture(e.pointerId);
  el.stage.classList.add('panning');
});
el.stage.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  state.tx = drag.tx + (e.clientX - drag.x);
  state.ty = drag.ty + (e.clientY - drag.y);
  state.fit = false;
  clampPan(); apply();
});
const endDrag = () => { drag = null; el.stage.classList.remove('panning'); };
el.stage.addEventListener('pointerup', endDrag);
el.stage.addEventListener('pointercancel', endDrag);
el.stage.addEventListener('dblclick', (e) => {
  if (el.img.hidden) return;
  if (state.fit || Math.abs(state.scale - fitScale()) < 0.001) actualSize(e.clientX, e.clientY);
  else fit();
});

/* ================= 키보드 ================= */
const MNEMONIC = { f: 'file', e: 'edit', v: 'view', t: 'tools', h: 'help' };
window.addEventListener('keydown', (e) => {
  if (menuKeydown(e)) return;
  if (!el.modal.hidden) {
    if (e.key === 'Escape') { e.preventDefault(); modalResolve?.(false); }
    return; // Enter는 포커스된 '삭제' 버튼이 처리
  }
  if (!el.updDlg.hidden) { // 환경설정 위에도 뜨므로 먼저
    if (e.key === 'Escape') { e.preventDefault(); closeUpd(); }
    return;
  }
  if (!el.help.hidden) {
    if (e.key === 'Escape' || e.key === '?' || e.key === 'Enter') { e.preventDefault(); el.help.hidden = true; }
    return;
  }
  if (!el.editDlg.hidden) {
    if (e.key === 'Escape') { e.preventDefault(); closeEdit(); }
    return;
  }
  if (!el.assocDlg.hidden) {
    if (e.key === 'Escape') { e.preventDefault(); closeAssocDlg(); }
    return;
  }
  if (!el.prefs.hidden || !el.about.hidden) {
    if (e.key === 'Escape') { e.preventDefault(); el.prefs.hidden = true; el.about.hidden = true; }
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  // Alt + 글자: 메뉴 열기 (파일 F · 편집 E · 보기 V · 도구 T · 도움말 H)
  if (e.altKey && !ctrl && MNEMONIC[e.key.toLowerCase()]) {
    e.preventDefault();
    openMenubarMenu(MNEMONIC[e.key.toLowerCase()], true);
    return;
  }
  if (ctrl && e.key === ',') { e.preventDefault(); openPrefs(); return; }
  const t = e.target;
  if (t.closest?.('input, select, textarea')) {
    if (e.key === 'Escape') t.blur();
    return;
  }
  if (e.altKey) return;
  if (ctrl && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
    if (!String(window.getSelection())) { e.preventDefault(); copyImage(); }
    return;
  }
  if (ctrl && e.shiftKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); copyPath(); return; }
  if (ctrl && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (e.repeat) return; e.shiftKey ? downloadVariant() : saveVariant(); return; }
  if (e.key === ' ' && t.closest?.('button, a')) return; // Tab 으로 고른 버튼은 스페이스로 누름 (마우스로 누른 버튼은 바로 포커스를 뺌)
  switch (e.key) {
    case 'ArrowRight': case 'ArrowDown': case 'PageDown': case ' ':
      e.preventDefault(); go(1); break;
    case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace':
      e.preventDefault(); go(-1); break;
    case 'Home': e.preventDefault(); if (state.items.length) show(0); break;
    case 'End': e.preventDefault(); if (state.items.length) show(state.items.length - 1); break;
    case 'Delete': e.preventDefault(); if (!e.repeat) askDelete(); break; // 누르고 있어도 한 장만
    case '+': case '=': e.preventDefault(); zoomBy(1.25); break;
    case '-': case '_': e.preventDefault(); zoomBy(0.8); break;
    case '0': e.preventDefault(); if (state.natW) fit(); break;
    case '1': if (!ctrl) { e.preventDefault(); actualSize(); } break;
    // / : 100%로 보기 (이미 100%면 다시 화면에 맞춤)
    case '/': if (!ctrl && state.natW) { e.preventDefault(); if (!state.fit && state.scale === 1) fit(); else actualSize(); } break;
    case 'f': case 'F': if (!ctrl) { e.preventDefault(); toggleFullscreen(); } break;
    case 't': case 'T': if (!ctrl) { e.preventDefault(); setView(shownView() === 'tr' ? 'orig' : 'tr'); } break;
    case 'n': case 'N': if (!ctrl) { e.preventDefault(); setView(shownView() === 'nk' ? 'orig' : 'nk'); } break;
    case 'b': case 'B': if (!ctrl) { e.preventDefault(); openPanel(el.nkPanel.hidden ? 'nk' : null); } break;
    case 'o': case 'O': e.preventDefault(); if (ctrl) openFiles(); else openFolderAndShow(); break;
    case '?': e.preventDefault(); el.help.hidden = false; break;
    case 'Escape':
      if (!$('#lockTip').hidden) hideLockTip();
      else if (!el.trPanel.hidden || !el.nkPanel.hidden) openPanel(null);
      else hideBanner();
      break;
  }
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
document.addEventListener('fullscreenchange', () => {
  const fs = !!document.fullscreenElement;
  document.documentElement.classList.toggle('fullscreen', fs);
  $('#btnFullIcon').setAttribute('href', fs ? '#i-fullscreen-exit' : '#i-fullscreen');
});

/* ================= 열기 ================= */
function setItems(items, dir, label) {
  // 앞 사진에 대한 삭제 확인 · 편집 창은 닫음 (탐색기에서 다른 사진을 열었을 때 엉뚱한 사진에 적용되지 않게)
  modalResolve?.(false);
  if (!el.editDlg.hidden) closeEdit();
  // 같은 파일을 다시 열면 만들어 둔 번역본·누끼는 그대로 이어 씀 (유료 번역을 잃지 않게)
  const carry = dir && dir === state.dir ? state.items.filter((it) => it.pasted) : []; // 같은 폴더를 다시 열 때 저장하지 않은 캡처는 남김
  items.push(...carry);
  const keep = new Map();
  for (const it of state.items) {
    if (carry.includes(it)) continue;
    const r = results.get(it);
    if (r && it.path) { keep.set(it.path.toLowerCase(), r); results.delete(it); }
    dropCache(it);
  }
  for (const it of items) {
    const r = it.path && keep.get(it.path.toLowerCase());
    if (r) { results.set(it, r); keep.delete(it.path.toLowerCase()); }
  }
  for (const r of keep.values()) for (const v of Object.values(r)) URL.revokeObjectURL(v.url);
  state.shown = null;
  state.items = items;
  state.dir = dir || null;
  state.view = 'orig';
  el.stDir.dataset.label = label || '';
}

async function openFolderAndShow() {
  const dir = await desk.pickFolder();
  if (dir) await deskLoadDir(dir).catch((e) => toast('폴더를 열 수 없습니다: ' + (e?.message || e)));
}

async function openFiles() {
  await deskOpenPaths(await desk.pickFiles());
}

// 경로가 없는 이미지(예: 브라우저에서 끌어 온 그림)를 열 때
function openPlainFiles(files) {
  if (!files.length) return;
  const items = sortItems(files.map((f) => ({ name: f.name, file: f, size: f.size, mtime: f.lastModified })));
  setItems(items, null, '');
  show(0);
}

/* 정렬 기준이 바뀌면 지금 보던 이미지를 유지한 채 다시 정렬 */
async function resortItems() {
  if (!state.items.length) return;
  await fillSortMeta(state.items);
  const item = cur(); // 기다리는 동안 넘겼을 수 있으니 정렬 직전에 지금 보는 항목을 잡음
  sortItems(state.items);
  state.index = Math.max(0, state.items.indexOf(item));
  updateStatus();
  preloadNeighbors();
}
// 날짜·크기로 정렬할 때만 파일 정보를 읽어 옴 (내용은 읽지 않음)
async function fillSortMeta(items) {
  if (prefs.sort === 'name') return;
  await Promise.all(items.map(async (it) => {
    if (it.mtime != null && it.size != null) return;
    if (it.file) { it.mtime = it.file.lastModified; it.size = it.file.size; return; }
    if (it.path) { try { const s = await desk.stat(it.path); it.mtime = s.mtime; it.size = s.size; } catch {} }
  }));
}

/* ---------- 경로로 열기 ---------- */
// 여러 열기 요청이 겹치면 마지막 요청만 반영 (예: 탐색기에서 연달아 더블 클릭)
let openToken = 0;
async function deskLoadDir(dir, selectName, token = ++openToken) {
  const list = await desk.listImages(dir);
  if (token !== openToken) return;
  const items = sortItems(list.map((f) => ({ name: f.name, path: joinPath(dir, f.name), dirPath: dir, mtime: f.mtime, size: f.size })));
  setItems(items, dir, baseName(dir.replace(/[\\/]+$/, '')) || dir);
  let idx = selectName ? items.findIndex((it) => it.name.toLowerCase() === selectName.toLowerCase()) : 0;
  if (idx < 0) idx = 0;
  hideBanner();
  await show(idx);
  if (!items.length) toast('이 폴더에는 이미지가 없습니다');
}

async function deskOpenPaths(paths) {
  paths = (paths || []).filter(Boolean);
  if (!paths.length) return;
  const token = ++openToken;
  try {
    if (paths.length === 1) {
      const p = paths[0];
      const st = await desk.stat(p);
      if (token !== openToken) return;
      if (st.isDir) return await deskLoadDir(p, null, token);
      if (!isImageName(p)) { toast('이미지 파일이 아닙니다: ' + baseName(p)); return; }
      return await deskLoadDir(dirName(p), baseName(p), token); // 같은 폴더 이미지를 모두 불러오고 이 파일을 표시
    }
    const files = paths.filter(isImageName);
    if (!files.length) {
      const st = await desk.stat(paths[0]);
      if (st.isDir && token === openToken) return await deskLoadDir(paths[0], null, token);
      toast('이미지 파일이 없습니다');
      return;
    }
    const items = files.map((p) => ({ name: baseName(p), path: p, dirPath: dirName(p) }));
    await fillSortMeta(items);
    if (token !== openToken) return;
    sortItems(items);
    setItems(items, null, `선택한 파일 ${items.length}개`);
    await show(0);
  } catch (e) {
    toast('열 수 없습니다: ' + (e?.message || e));
  }
}

/* 끌어 놓기 */
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault(); dragDepth++; el.drop.hidden = false;
});
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; el.drop.hidden = true; } });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0; el.drop.hidden = true;
  // FileList 는 본체로 그대로 넘어가지 않아(오류) 배열로 바꿔서 넘김
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  let paths = [];
  try { paths = await desk.droppedPaths(files); } catch (err) { console.warn('dropped paths failed', err); }
  if (paths.length) { await deskOpenPaths(paths); return; }
  const images = files.filter((f) => isImageName(f.name) || f.type.startsWith('image/'));
  if (images.length) openPlainFiles(images);
  else toast('이미지 파일이 아니에요. 이미지 파일이나 폴더를 끌어다 놓아 주세요.');
});

/* 붙여넣기 (화면 캡처 · 다른 프로그램에서 복사한 그림 · 탐색기에서 복사한 파일) */
const PASTE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/gif': 'gif' };
function pasteName(type) {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const base = `캡처_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`, ext = PASTE_EXT[type] || 'png';
  for (let n = 1; ; n++) { const name = `${base}${n > 1 ? ` (${n})` : ''}.${ext}`; if (!state.items.some((it) => it.name === name)) return name; }
}
// 지금 보던 사진 바로 다음에 넣고 보여 줌 (열어 둔 폴더는 그대로)
async function addPasted(blob) {
  const name = pasteName(blob.type);
  const item = { name, file: new File([blob], name, { type: blob.type }), size: blob.size, mtime: Date.now(), pasted: true, ...(state.dir ? { dirPath: state.dir } : {}) };
  ++openToken; // 아직 불러오던 폴더가 늦게 덮어쓰지 않게
  if (!state.items.length && !state.dir) setItems([item], null, '');
  else state.items.splice(state.index + 1, 0, item);
  state.view = 'orig';
  await show(state.items.indexOf(item));
  toast(`붙여넣었어요. Ctrl+S 로 ${state.dir ? '이 폴더에 저장' : '저장'}할 수 있어요.`, 'success');
}
async function pasteFiles(files) {
  let paths = [];
  try { paths = await desk.droppedPaths(files); } catch {}
  if (paths.length) { await deskOpenPaths(paths); return; } // 탐색기에서 복사한 파일 · 폴더
  const img = files.find((f) => f.type.startsWith('image/'));
  if (img) await addPasted(img); else toast('붙여넣을 이미지가 없어요. 화면을 캡처하거나 이미지를 복사한 뒤 다시 눌러 주세요.');
}
window.addEventListener('paste', (e) => {
  if (e.target.closest?.('input, textarea') || isModalOpen()) return; // 글자 칸에는 평소처럼 글자를 붙임
  e.preventDefault(); closeMenu();
  pasteFiles([...(e.clipboardData?.files || [])]).catch((err) => toast('붙여넣지 못했습니다: ' + (err?.message || err)));
});
// 메뉴에서 고를 때 (Ctrl+V 와 달리 붙여넣기 이벤트가 없어 본체에 부탁 → 위의 paste 이벤트가 옴)
const pasteFromMenu = () => desk.paste();
/** 붙여넣은 이미지를 파일로 저장. 연 폴더가 있으면 그 폴더에, 없거나 ask 면 저장할 곳을 물어봄 */
const savePasted = (ask) => once(async () => {
  const item = cur();
  if (!item?.pasted) return;
  try {
    const data = new Uint8Array(await item.file.arrayBuffer());
    let file;
    if (item.dirPath && !ask) file = joinPath(item.dirPath, await desk.writeFile(item.dirPath, item.name, data));
    else file = await desk.saveAs(item.name, data);
    if (!file) return; // 저장 창에서 취소
    // 이제 보통 파일처럼 다룸 (다른 폴더에 저장했으면 지금 폴더의 정렬에는 이름으로만 섞임)
    Object.assign(item, { path: file, dirPath: dirName(file), name: baseName(file), pasted: false, file: undefined });
    const viewing = cur();
    sortItems(state.items);
    state.index = Math.max(0, state.items.indexOf(viewing));
    updateStatus(); updatePanels();
    toast(`저장했습니다: ${item.name}`, 'success');
  } catch (e) { toast('저장하지 못했습니다: ' + (e?.message || e)); }
});

/* ================= 삭제 (휴지통) ================= */
const canDelete = (item) => !!item?.path;
let deleting = false;
async function askDelete() {
  const item = cur();
  if (!item || deleting) return;
  // 화면에 다 보이기 전(불러오는 중)에는 지우지 않음 — 보지 않은 파일이 지워지지 않게
  if (state.shown !== item) { toast('이미지를 불러오는 중이에요. 화면에 보인 뒤 다시 눌러 주세요.'); return; }
  if (item.pasted) { await discardPasted(item); return; }
  if (!canDelete(item)) { toast('이 이미지는 파일이 아니라서 삭제할 수 없습니다.'); return; }
  const ok = !prefs.confirmDelete || await confirmDialog(item.name);
  if (!ok) return;
  deleting = true;
  try {
    await desk.trash(item.path);
    const idx = state.items.indexOf(item), watching = cur() === item;
    dropCache(item);
    if (idx >= 0) state.items.splice(idx, 1);
    toast(`휴지통으로 옮겼습니다: ${item.name}`, 'success');
    if (watching) await show(Math.min(idx, state.items.length - 1));
    else if (idx >= 0) { if (idx < state.index) state.index--; updateStatus(); } // 지우는 동안 다른 사진으로 넘겼으면 그대로
  } catch (e) {
    toast('삭제하지 못했습니다: ' + (e?.message || e));
  } finally {
    deleting = false;
  }
}

// 저장하지 않은 캡처는 파일이 없으므로 목록에서만 뺌
async function discardPasted(item) {
  if (!await confirmDialog(item.name, { ask: '이미지를 목록에서 뺄까요?', detail: '아직 저장하지 않은 이미지라 되돌릴 수 없어요.', ok: '빼기' })) return;
  const idx = state.items.indexOf(item), watching = cur() === item;
  if (idx < 0 || !item.pasted) return;
  dropCache(item);
  state.items.splice(idx, 1);
  if (watching) await show(Math.min(idx, state.items.length - 1));
  else { if (idx < state.index) state.index--; updateStatus(); }
}

/* ================= 대화상자 / 토스트 / 배너 ================= */
let modalResolve = null;
function isModalOpen() { return !el.modal.hidden || !el.help.hidden || !el.prefs.hidden || !el.about.hidden || !el.editDlg.hidden || !el.assocDlg.hidden || !el.updDlg.hidden; }
function confirmDialog(fileName, { ask = '파일을 삭제할까요?', detail = '휴지통으로 이동합니다. 휴지통에서 되돌릴 수 있어요.', ok = '삭제' } = {}) {
  return new Promise((resolve) => {
    $('#mMsg').innerHTML = `<b>"${esc(fileName)}"</b> ${ask}`;
    $('#mDetail .warn-text').textContent = detail; $('#mOkText').textContent = ok;
    el.modal.hidden = false;
    const prevFocus = document.activeElement;
    $('#mOk').focus();
    modalResolve = (v) => {
      modalResolve = null;
      el.modal.hidden = true;
      prevFocus?.focus?.();
      resolve(v);
    };
  });
}
$('#mOk').addEventListener('click', () => modalResolve?.(true));
$('#mCancel').addEventListener('click', () => modalResolve?.(false));
el.modal.addEventListener('mousedown', (e) => { if (e.target === el.modal) modalResolve?.(false); });
el.help.addEventListener('mousedown', (e) => { if (e.target === el.help) el.help.hidden = true; });
$('#helpClose').addEventListener('click', () => { el.help.hidden = true; });

let toastTimer = 0;
function toast(msg, kind = 'info') {
  el.toastText.textContent = msg;
  el.toastIcon.setAttribute('href', kind === 'success' ? '#i-check' : '#i-info');
  el.toast.classList.toggle('success', kind === 'success');
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2600);
}
let bannerAction = null, bannerAction2 = null;
function showBanner(text, btnText, action, { icon = 'info', secondary = null, cls = '' } = {}) {
  el.bannerText.textContent = text;
  el.bannerBtn.textContent = btnText;
  el.bannerIcon.setAttribute('href', '#i-' + icon);
  el.banner.className = cls;
  bannerAction = action;
  el.bannerBtn2.hidden = !secondary;
  if (secondary) { el.bannerBtn2.textContent = secondary.text; bannerAction2 = secondary.action; }
  el.banner.hidden = false;
}
function hideBanner() { el.banner.hidden = true; bannerAction = bannerAction2 = null; }
el.bannerBtn.addEventListener('click', async () => { const a = bannerAction; if (a) await a(); });
el.bannerBtn2.addEventListener('click', async () => { const a = bannerAction2; hideBanner(); if (a) await a(); });
$('#bannerClose').addEventListener('click', hideBanner);

/* ================= 상태 표시줄 ================= */
function fmtSize(b) {
  if (b == null) return '';
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / 1024 / 1024).toFixed(2) + ' MB';
}
function updateStatus() {
  const item = cur();
  el.imgGroup.classList.toggle('dim', !item);
  $('#btnDelete').disabled = !item;
  el.stDir.innerHTML = el.stDir.dataset.label ? ICON('folder-open', 'ic ic14') + esc(el.stDir.dataset.label) : '';
  if (!item) {
    el.stPos.textContent = ''; el.stName.textContent = '열린 이미지 없음'; el.stMeta.textContent = '';
    el.stBadge.hidden = true;
    document.title = APP_NAME;
    $('#mbTitle').textContent = APP_NAME;
    apply();
    return;
  }
  el.stPos.innerHTML = `<b>${state.index + 1}</b> / ${state.items.length}`;
  const v = variant(item, state.view);
  el.stName.textContent = item.name;
  el.stBadge.hidden = !v && !item.pasted;
  if (!v && item.pasted) el.stBadge.textContent = '저장 안 됨';
  if (v) el.stBadge.textContent = state.view === 'tr' ? `번역본: ${v.langLabel}` : '누끼';
  const meta = [];
  if (item.w) meta.push(`${item.w} × ${item.h}`);
  if (item.size != null) meta.push(fmtSize(item.size));
  el.stMeta.textContent = meta.join(' · ');
  // 작업 표시줄 · 창 제목은 항상 프로그램 이름 (파일 이름은 아래 상태 표시줄에)
  if (document.title !== APP_NAME) document.title = APP_NAME;
  $('#mbTitle').textContent = APP_NAME;
  apply();
}

/* ================= 원본 / 번역본 / 누끼 보기 ================= */
// 지금 실제로 보이는 것 (누끼 보기로 넘기다 누끼가 없는 사진이 나오면 원본이 보임)
const shownView = () => (variant(cur(), state.view) ? state.view : 'orig');
function setView(kind, { quiet = false } = {}) {
  const item = cur();
  if (!item) return;
  if (kind !== 'orig' && !variant(item, kind)) {
    if (!quiet) toast(kind === 'tr' ? '이 이미지의 번역본이 없습니다. 번역 패널에서 먼저 만드세요.' : '이 이미지의 누끼가 없습니다. 누끼 패널(B)에서 먼저 만드세요.');
    return;
  }
  if (kind === state.view) return;
  state.view = kind;
  show(state.index, { keepView: true });
}
function cycleView() {
  const item = cur();
  const order = ['orig', 'tr', 'nk'].filter((k) => k === 'orig' || variant(item, k));
  const i = order.indexOf(shownView());
  setView(order[(i + 1) % order.length]);
}

/* ================= 옆 패널 (번역 / 누끼) ================= */
function openPanel(name) {
  if (name === 'nk' && !aiReady('nukki')) { showLockTip('nukki', $('#btnNukki'), true); name = null; }
  if (name === 'tr' && !aiReady('translate')) { showLockTip('translate', $('#btnTranslate'), true); name = null; }
  el.trPanel.hidden = name !== 'tr';
  el.nkPanel.hidden = name !== 'nk';
  $('#btnTranslate').setAttribute('aria-pressed', String(name === 'tr'));
  $('#btnNukki').setAttribute('aria-pressed', String(name === 'nk'));
  updatePanels();
}
function updatePanels() {
  const item = cur();
  const r = item && results.get(item);
  const any = !!(r && (r.tr || r.nk));
  const v = variant(item, state.view);
  el.btnView.hidden = !any;
  el.btnView.classList.toggle('on', !!v);
  $('#btnViewText').textContent = !v ? '원본' : state.view === 'tr' ? `번역본 (${v.langLabel})` : '누끼';
  $('#btnViewKey').textContent = state.view === 'nk' || (!v && r && !r.tr) ? 'N' : 'T';
  updateTrUI();
  updateNkUI();
}
const canSaveNextTo = (item) => !!(item?.path || (item?.pasted && item.dirPath));

// 같은 이름이 있으면 본체가 "이름 (2).png" 처럼 새 이름으로 저장하고 그 이름을 돌려줌
async function saveNextTo(item, name, blob) {
  const saved = await desk.writeFile(item.dirPath, name, new Uint8Array(await blob.arrayBuffer()));
  const lower = saved.toLowerCase();
  if (state.dir === item.dirPath && !state.items.some((it) => it.name.toLowerCase() === lower)) {
    const viewing = cur(); // 저장하는 동안 다른 이미지로 넘겼을 수 있음
    state.items.push({ name: saved, path: joinPath(item.dirPath, saved), dirPath: item.dirPath, size: blob.size, mtime: Date.now() });
    sortItems(state.items);
    state.index = state.items.indexOf(viewing);
    updateStatus();
  }
  return saved;
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function stem(name) { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(0, i) : name; }

/* ================= AI 설정 (API 키 · 엔진) =================
 * 앱에 든 API(ai/providers.js) + 사용자가 환경설정에서 추가한 API(ai.custom). 키와 고른 엔진을 붙여 씀 */
const SETTINGS_KEY = 'image-viewer.settings';
function loadAiSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch {}
  // 1.0.11 까지의 저장 형식(claudeKey · geminiKey · geminiModel · engine)도 그대로 이어받음
  const options = { ...(s.options || (s.geminiModel ? { gemini: { model: s.geminiModel } } : {})) };
  // 1.0.12 까지의 기본 모델(유료 전용)이 저장돼 있으면 새 기본 모델(무료 등급 가능)로
  if (!(s.v >= 2) && options.gemini?.model === 'gemini-2.5-flash-image') delete options.gemini;
  return {
    v: 3,
    lang: s.lang || 'ko',
    source: s.source === 'zh' ? 'zh' : 'en', // 이미지 속 글자: 'en'(영어 · 그 밖) | 'zh'(중국어) — 어느 API 로 번역할지 정함
    // 1.0.11 까지는 'API 키 저장'이 기본으로 꺼져 있었고 그 값이 이어져서, 등록한 키가 앱을 닫으면 사라졌음 → 한 번 켬 (그 뒤에 직접 끈 것은 지킴)
    saveKey: s.v >= 3 ? s.saveKey !== false : true,
    keys: { ...(s.keys || { claude: s.claudeKey, gemini: s.geminiKey }) },
    options,
    // [{ id, feature, name, url, needsKey, keyHeader?, field? }] 또는 앱에 든 API 를 하나 더 등록한 것 [{ id, base, name }]
    // needsKey: 키를 넣어 쓰던 API (키를 지우면 연결 안 된 것으로)
    custom: (Array.isArray(s.custom) ? s.custom : []).map((c) => ({ ...c, needsKey: c.needsKey ?? !!s.keys?.[c.id] })),
    pick: { ...(s.pick || { translate: s.engine }) },
  };
}
const ai = loadAiSettings(); // { lang, saveKey, keys: { [API]: 키 }, options: { [API]: {...} }, pick: { translate(영어용), translateZh(중국어용), nukki: API } }
function saveAiSettings() {
  const { keys, ...rest } = ai;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(ai.saveKey ? { ...rest, keys } : rest));
}
const allProviders = () => [...PROVIDERS, ...ai.custom.map(customProvider).filter(Boolean)];
const providersFor = (f) => allProviders().filter((p) => p.features[f]);
const keyOf = (p) => String(ai.keys[p.id] || '').trim();
const optionsOf = (p) => Object.fromEntries((p.options || []).map((o) => [o.id, String(ai.options[p.id]?.[o.id] || '').trim() || o.default]));
const isConnected = (p) => !!p.keyOptional || !!keyOf(p); // 직접 추가한 API 는 키가 없어도 됨
// 고른 엔진(연결돼 있을 때) → 연결된 첫 엔진 → 첫 엔진 (이 기능을 하는 API 가 없으면 null)
// 번역은 이미지 속 글자(영어 · 중국어)마다 따로 고름. 중국어용을 안 골랐으면 영어용과 같은 것
const pickKey = (f) => (f === 'translate' && ai.source === 'zh' ? 'translateZh' : f);
const providerOf = (f, key = pickKey(f)) => {
  const list = providersFor(f), picked = (k) => list.find((p) => p.id === ai.pick[k] && isConnected(p));
  return picked(key) || picked(f) || list.find(isConnected) || list[0] || null;
};
const aiReady = (f) => providersFor(f).some(isConnected);
function setEngine(f, id) {
  if (jobs[f].running) return;
  // 영어용을 바꿀 때, 고른 적 없는 중국어용이 따라 바뀌지 않게 지금 것을 적어 둠
  if (pickKey(f) === 'translate') ai.pick.translateZh = providerOf(f, 'translateZh')?.id;
  ai.pick[pickKey(f)] = id;
  jobs[f].error = null;
  saveAiSettings(); syncAi();
}

/* ================= AI 작업 (번역 · 누끼 공통) ================= */
const VIEW_OF = { translate: 'tr', nukki: 'nk' };
const CANCELLED = { translate: '번역을 취소했어요', nukki: '누끼 따기를 취소했어요' };
const newJob = () => ({ running: false, provider: '', cancelling: false, abort: null, error: null, step: 0, texts: [], count: 0, note: '', start: 0 });
const jobs = { translate: newJob(), nukki: newJob() };
function cancelJob(f) {
  const j = jobs[f];
  if (!j.running || j.cancelling) return;
  j.cancelling = true; updatePanels();
  j.abort?.abort();
}
/** 고른 API 로 지금 이미지를 처리. extra 는 기능별 추가 값, toVariant 는 결과에 붙일 정보 */
async function runJob(f, extra = {}, toVariant = () => ({})) {
  const j = jobs[f], item = cur(), p = providerOf(f);
  if (j.running) { cancelJob(f); return; } // 실행 중에는 같은 버튼이 '취소'
  if (!p) return;
  if (!isConnected(p)) { goConnect(p.id); return; }
  if (!item) return;
  const abort = new AbortController(), { signal } = abort;
  Object.assign(j, newJob(), { running: true, provider: p.id, abort, step: 1, texts: [...textOf(p.features[f].steps, p)], start: performance.now() });
  syncAi(); // 실행하는 동안 엔진을 못 바꾸게
  const tick = setInterval(updatePanels, 1000);
  try {
    const im = new Image();
    im.src = await urlFor(item);
    await im.decode();
    assertCanvasSize(im); // 너무 큰 이미지는 유료 API 를 부르기 전에 멈춤
    signal.throwIfAborted();
    j.step = 2; updatePanels();
    const run = await p.features[f].load();
    signal.throwIfAborted();
    const blob = await run({
      key: keyOf(p), options: optionsOf(p), image: im, signal, ...extra,
      onProgress: ({ step, text, count, note }) => {
        if (step) j.step = step;
        if (text) j.texts[j.step - 2] = text;
        if (count) j.count = count;
        if (note) j.note = note;
        updatePanels();
      },
    });
    signal.throwIfAborted();
    const now = itemNow(item);
    if (!now) { toast(`${FEATURES[f].short} 결과를 버렸어요. 작업하던 사진이 목록에 없어요: ${item.name}`); return; }
    putVariant(now, VIEW_OF[f], { blob, url: URL.createObjectURL(blob), note: j.note, ...toVariant(j) });
    if (cur() === now && el.editDlg.hidden) { state.view = VIEW_OF[f]; await show(state.index, { keepView: true }); }
    else toast(`${FEATURES[f].label} 끝났어요: ${item.name}`, 'success');
  } catch (e) {
    if (signal.aborted) toast(CANCELLED[f]);
    else {
      console.error(e);
      const [title, more] = String(e?.message || e).split('\n');
      const now = itemNow(item);
      j.error = { item: now || item, title: '오류: ' + title, desc: e?.badKey ? '환경설정 > AI 연결에서 키를 확인해 주세요.' : more || '잠시 후 위 버튼으로 다시 시도해 주세요.' };
      if (now && cur() !== now) toast(`${FEATURES[f].label} 실패: ${item.name}`);
    }
  } finally {
    clearInterval(tick);
    Object.assign(j, { running: false, cancelling: false, abort: null });
    updatePanels(); syncAi();
  }
}
// 패널의 실행 버튼: 키 없음 → 'API 키 등록', 실행 중 → '취소', 그 밖에는 기능 이름
function updateRunButton(f, btn, { idle, again, cancel, icon }) {
  const j = jobs[f], item = cur(), p = providerOf(f);
  const needKey = !!p && !isConnected(p) && !j.running;
  const err = j.error?.item === item ? j.error : null, v = variant(item, VIEW_OF[f]);
  btn.disabled = !p || j.cancelling || (!item && !needKey);
  btn.classList.toggle('gray', j.running || (!needKey && !err && !!v));
  btn.querySelector('use').setAttribute('href', '#i-' + (j.running ? 'close' : needKey ? 'key' : icon));
  btn.querySelector('span').textContent = j.running ? (j.cancelling ? '취소하는 중…' : cancel)
    : needKey ? `${p.name} API 키 등록` : err ? '다시 시도' : v ? again : idle;
}
function updateResultCard(prefix, kind, item, v, fileName) {
  $(`#${prefix}ShowOrig`).setAttribute('aria-checked', String(state.view !== kind));
  $(`#${prefix}Show${kind === 'tr' ? 'Tr' : 'Nk'}`).setAttribute('aria-checked', String(state.view === kind));
  $(`#${prefix}FileName`).textContent = fileName;
  const save = $(`#${prefix}SaveFolder`);
  save.disabled = !canSaveNextTo(item);
  save.title = save.disabled ? '폴더 열기로 연 이미지만 같은 폴더에 저장할 수 있습니다' : '';
}

/* ================= 번역 ================= */
function initTranslatePanel() {
  const sel = $('#trLang');
  for (const l of LANGS) {
    const o = document.createElement('option');
    o.value = l.code; o.textContent = `${l.label} (${l.en})`;
    sel.append(o);
  }
  sel.value = ai.lang;
  sel.addEventListener('change', () => setTrLang(sel.value));
  document.querySelectorAll('#trSource [data-v]').forEach((b) => b.addEventListener('click', () => {
    if (jobs.translate.running) return;
    ai.source = b.dataset.v; jobs.translate.error = null;
    saveAiSettings(); syncAi();
  }));
}
function setTrLang(code) {
  ai.lang = code;
  $('#trLang').value = code; $('#prefTrLang').value = code;
  jobs.translate.error = null;
  saveAiSettings(); updateTrUI();
}
function updateTrUI() {
  const item = cur(), v = variant(item, 'tr'), j = jobs.translate;
  const err = j.error?.item === item ? j.error : null;
  updateRunButton('translate', $('#trRun'), { idle: '번역 이미지 생성', again: '다시 번역하기', cancel: '번역 취소', icon: 'sparkle' });
  $('#trIdle').hidden = j.running || !!err || !!v;
  // 3단계 진행 목록
  $('#trSteps').hidden = !j.running;
  if (j.running) {
    $('#trStep2Text').textContent = j.texts[0] || '';
    $('#trStep3Text').textContent = j.texts[1] || '';
    document.querySelectorAll('#trSteps li').forEach((li) => {
      const s = +li.dataset.step;
      li.className = s < j.step ? 'done' : s === j.step ? 'active' : '';
    });
  }
  $('#trError').hidden = !err;
  if (err) { $('#trErrTitle').textContent = err.title; $('#trErrDesc').textContent = err.desc; }
  $('#trResult').hidden = j.running || !v;
  if (v && !j.running) {
    $('#trDoneText').textContent = v.doneText || '완료!';
    updateResultCard('tr', 'tr', item, v, trFileName(item, v));
    $('#trNote').textContent = v.note || ''; $('#trNote').hidden = !v.note;
  }
}
function runTranslate() {
  const lang = LANGS.find((l) => l.code === ai.lang) || LANGS[0];
  return runJob('translate', { lang: { ...lang, from: ai.source === 'zh' ? 'Chinese' : '' } }, (j) => ({
    lang: lang.code, langLabel: lang.label,
    doneText: j.count ? `완료! 글자 ${j.count}곳을 바꿨어요.` : '완료! 번역한 이미지를 만들었어요.',
  }));
}
function trFileName(item, tr) {
  const ext = tr.blob.type === 'image/jpeg' ? 'jpg' : tr.blob.type === 'image/webp' ? 'webp' : 'png';
  return `${stem(item.name)}_${tr.lang}.${ext}`;
}

/* ================= 누끼 따기 ================= */
let nkBg = ''; // '' = 투명
function updateNkUI() {
  const item = cur(), v = variant(item, 'nk'), j = jobs.nukki;
  const err = j.error?.item === item ? j.error : null;
  updateRunButton('nukki', $('#nkRun'), { idle: '배경 지우기', again: '다시 지우기', cancel: '취소', icon: 'scissors' });
  $('#nkRunning').hidden = !j.running;
  if (j.running) {
    $('#nkRunningText').textContent = j.step < 2 ? '이미지 준비 중…' : j.texts[j.step - 2] || '배경을 지우는 중…';
    $('#nkRunningSub').textContent = `${Math.round((performance.now() - j.start) / 1000)}초 지났어요`;
  }
  $('#nkError').hidden = !err;
  if (err) { $('#nkErrTitle').textContent = err.title; $('#nkErrDesc').textContent = err.desc; }
  $('#nkResult').hidden = j.running || !v;
  if (v && !j.running) {
    updateResultCard('nk', 'nk', item, v, `${stem(item.name)}_nukki.png`);
    $('#nkNote').textContent = v.note || ''; $('#nkNote').hidden = !v.note;
  }
}
const runNukki = () => runJob('nukki');
function setNkBg(color, btn) {
  nkBg = color || '';
  document.querySelectorAll('#nkBg .sw').forEach((b) => { b.classList.toggle('on', b === btn); b.setAttribute('aria-checked', String(b === btn)); });
  if (btn?.classList.contains('pick')) $('#nkPickChip').style.background = nkBg;
  if (state.view === 'nk' && variant(cur(), 'nk')) el.img.style.background = nkBg;
}
// 저장용: 고른 배경색과 합침 (투명이면 그대로)
async function nkOutput(item) {
  const v = variant(item, 'nk'), name = `${stem(item.name)}_nukki.png`;
  if (!nkBg) return { blob: v.blob, name };
  const bmp = await createImageBitmap(v.blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d');
  g.fillStyle = nkBg; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return { blob: await canvasToBlob(c, 'image/png'), name };
}
function initNukkiPanel() {
  document.querySelectorAll('#nkBg button.sw').forEach((b) => b.addEventListener('click', () => setNkBg(b.dataset.bg, b)));
  const pick = $('#nkColor');
  pick.addEventListener('input', () => setNkBg(pick.value, pick.closest('.sw')));
}

/* ================= 복사 · 저장 (메뉴 · 단축키) ================= */
const curVariant = () => variant(cur(), state.view);
async function shownImageBlob() {
  if (el.img.hidden || !el.img.src) return null;
  const v = curVariant();
  if (v && state.view === 'nk') return (await nkOutput(cur())).blob; // 고른 배경색까지
  if (v?.blob?.type === 'image/png') return v.blob;
  assertCanvasSize(el.img);
  const c = document.createElement('canvas');
  c.width = state.natW; c.height = state.natH;
  c.getContext('2d').drawImage(el.img, 0, 0);
  return canvasToBlob(c, 'image/png');
}
async function copyImage() {
  try {
    const blob = await shownImageBlob();
    if (!blob) return;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('이미지를 클립보드에 복사했어요', 'success');
  } catch (e) { toast('복사하지 못했습니다: ' + (e?.message || e)); }
}
async function copyPath() {
  const item = cur();
  if (!item?.path) return;
  try { await navigator.clipboard.writeText(item.path); } catch { await desk.copyText(item.path); }
  toast('파일 경로를 복사했어요', 'success');
}
// 저장은 한 번에 하나만. 빠르게 두 번 눌러도 같은 파일이 두 개 생기지 않게 끝난 뒤 잠깐 쉼
let saving = false;
async function once(fn, rest = 400) {
  if (saving) return;
  saving = true;
  try { await fn(); } finally { setTimeout(() => { saving = false; }, rest); }
}
/** 번역본(tr) · 누끼(nk) 저장. toFolder 가 false 이거나 파일이 아닌 사진이면 내려받기 */
const saveResult = (kind, toFolder) => once(async () => {
  const item = cur(), v = variant(item, kind);
  if (!v) { toast('저장할 번역본이나 누끼가 없습니다. 번역본·누끼를 보고 있을 때 저장할 수 있어요.'); return; }
  try {
    const { blob, name } = kind === 'tr' ? { blob: v.blob, name: trFileName(item, v) } : await nkOutput(item);
    if (!toFolder || !canSaveNextTo(item)) { downloadBlob(blob, name); return; }
    toast(`저장했습니다: ${await saveNextTo(item, name, blob)}`, 'success');
  } catch (e) { toast('저장하지 못했습니다: ' + (e?.message || e)); }
});
const savesPasted = () => !curVariant() && !!cur()?.pasted; // 붙여넣은 원본을 보고 있으면 그 이미지를 저장
const saveVariant = () => (savesPasted() ? savePasted(false) : saveResult(state.view, true));
const downloadVariant = () => (savesPasted() ? savePasted(true) : saveResult(state.view, false));

/* ================= 이미지 편집 (크기 · 용량 · 형식) ================= */
// 화면에 보이는 이미지(번역본·누끼를 보고 있으면 그 결과)를 새 파일로 저장. 원본은 건드리지 않음
const ED_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', bmp: 'image/bmp' };
const ED_LOSSY = new Set(['jpg', 'webp']);
const ed = { w: 0, h: 0, fmt: 'jpg', q: 85, lock: true, srcW: 0, srcH: 0, token: 0, blob: null, timer: 0 };

function defaultEditFormat(name) {
  const x = extOf(name);
  if (['jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp'].includes(x)) return 'jpg';
  if (x === 'webp') return 'webp';
  if (x === 'bmp') return 'bmp';
  return 'png';
}
function openEdit(section = 'size') {
  closeMenu();
  const item = cur();
  if (!item || el.img.hidden || !state.natW) { toast('편집할 이미지를 먼저 열어 주세요.'); return; }
  const v = curVariant();
  let src = el.img; // 창을 연 순간의 그림을 떠 둠 (편집하는 동안 번역이 끝나도 바뀌지 않게). 캔버스 한도를 넘는 그림만 화면의 것을 그대로
  if (state.natW <= CANVAS_MAX_SIDE && state.natH <= CANVAS_MAX_SIDE && state.natW * state.natH <= CANVAS_MAX_AREA) {
    src = document.createElement('canvas');
    src.width = state.natW; src.height = state.natH;
    const g = src.getContext('2d');
    if (v && state.view === 'nk' && nkBg) { g.fillStyle = nkBg; g.fillRect(0, 0, src.width, src.height); }
    g.drawImage(el.img, 0, 0, src.width, src.height);
  }
  Object.assign(ed, { src, item, variant: v, view: shownView(), srcW: state.natW, srcH: state.natH, w: state.natW, h: state.natH, lock: true, fmt: defaultEditFormat(item.name), blob: null });
  $('#edW').value = ed.w; $('#edH').value = ed.h;
  $('#edLock').classList.add('on'); $('#edLock').setAttribute('aria-pressed', 'true');
  $('#edTarget').value = '';
  $('#edW').classList.remove('err'); $('#edH').classList.remove('err'); $('#edDownload').disabled = false;
  setSeg('edFmt', ed.fmt);
  $('#edFrom').textContent = `${state.natW} × ${state.natH} · ${(v ? 'PNG' : (extOf(item.name) || '?').toUpperCase())} · ${fmtSize(v?.blob?.size ?? item.size ?? item.file?.size ?? 0)}`;
  $('#editTitle').textContent = v ? `이미지 편집 — ${state.view === 'tr' ? '번역본' : '누끼'}` : '이미지 편집';
  $('#edSave').disabled = !canSaveNextTo(item);
  el.editDlg.hidden = false;
  document.querySelectorAll('.edit-sec').forEach((s) => s.classList.toggle('focus', s.dataset.sec === section));
  const target = { size: '#edW', format: `#edFmt [data-v="${ed.fmt}"]`, quality: ED_LOSSY.has(ed.fmt) ? '#edQ' : `#edFmt [data-v="${ed.fmt}"]` }[section];
  $(target)?.focus();
  $(target)?.select?.();
  updateEditUI();
}
function closeEdit() { el.editDlg.hidden = true; clearTimeout(ed.timer); ed.token++; ed.blob = ed.src = null; }
function updateEditUI() {
  const lossy = ED_LOSSY.has(ed.fmt);
  $('#edQ').disabled = !lossy; $('#edTarget').disabled = !lossy; $('#edFit').disabled = !lossy;
  $('#edQ').value = ed.q; $('#edQVal').textContent = lossy ? ed.q : '—';
  $('#edQNote').textContent = lossy ? '화질을 낮추거나 크기를 줄이면 용량이 줄어요.'
    : `${ed.fmt.toUpperCase()}는 화질 손실이 없는 형식이라 화질 조절이 없어요. 용량을 줄이려면 JPG나 WebP를 고르거나 크기를 줄이세요.`;
  const notes = [];
  if (ed.fmt === 'jpg' || ed.fmt === 'bmp') notes.push('투명한 부분은 흰색으로 채워져요.');
  if (/^(gif|apng|webp)$/.test(extOf(ed.item?.name || '')) && !ed.variant) notes.push('움직이는 이미지는 첫 장면만 저장돼요.');
  $('#edFmtNote').textContent = notes.join(' ');
  scheduleEditPreview();
}
function scheduleEditPreview() {
  clearTimeout(ed.timer);
  ed.blob = null;
  $('#edTo').textContent = '계산 중…'; $('#edTo').className = '';
  ed.timer = setTimeout(runEditPreview, 220);
}
async function runEditPreview() {
  const token = ++ed.token;
  try {
    const blob = await encodeEdited(ed.w, ed.h, ed.fmt, ed.q / 100);
    if (token !== ed.token) return;
    ed.blob = blob;
    const before = ed.variant?.blob?.size ?? ed.item?.size ?? 0;
    const to = $('#edTo');
    to.textContent = `${ed.w} × ${ed.h} · ${ed.fmt.toUpperCase()} · ${fmtSize(blob.size)}`;
    to.className = before ? (blob.size < before * 0.98 ? 'smaller' : blob.size > before * 1.02 ? 'bigger' : '') : '';
  } catch (e) {
    if (token === ed.token) $('#edTo').textContent = '만들 수 없어요: ' + (e?.message || e);
  }
}
// 크기 바꾸기 → 형식에 맞게 인코딩
async function encodeEdited(w, h, fmt, quality) {
  if (!(w >= 1 && h >= 1)) throw new Error('크기를 1 이상으로 입력해 주세요.');
  assertCanvasSize({ naturalWidth: w, naturalHeight: h });
  if (!ed.src) throw new Error('편집 창이 닫혔어요.');
  const bmp = (w === ed.srcW && h === ed.srcH)
    ? await createImageBitmap(ed.src)
    : await createImageBitmap(ed.src, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (fmt === 'jpg' || fmt === 'bmp') { g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w, h); }
  g.drawImage(bmp, 0, 0);
  bmp.close();
  if (fmt === 'bmp') return encodeBmp(g.getImageData(0, 0, w, h));
  const out = await canvasToBlob(c, ED_MIME[fmt], ED_LOSSY.has(fmt) ? quality : undefined);
  if (!out || out.type !== ED_MIME[fmt]) throw new Error(`${fmt.toUpperCase()} 형식으로 저장할 수 없어요.`);
  return out;
}
// 24비트 BMP (투명 없음)
function encodeBmp({ width: w, height: h, data }) {
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h;
  const buf = new ArrayBuffer(size), v = new DataView(buf), px = new Uint8Array(buf);
  v.setUint16(0, 0x4d42, true); v.setUint32(2, size, true); v.setUint32(10, 54, true);
  v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true);
  v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, row * h, true);
  v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
  for (let y = 0; y < h; y++) {
    let o = 54 + (h - 1 - y) * row, i = y * w * 4;
    for (let x = 0; x < w; x++, i += 4) { px[o++] = data[i + 2]; px[o++] = data[i + 1]; px[o++] = data[i]; }
  }
  return new Blob([buf], { type: 'image/bmp' });
}
// 목표 용량 이하가 되는 가장 높은 화질 찾기
async function fitEditTarget() {
  const kb = Number($('#edTarget').value);
  if (!(kb > 0) || !ED_LOSSY.has(ed.fmt)) { $('#edTarget').focus(); return; }
  const limit = kb * 1024, btn = $('#edFit');
  btn.disabled = true; btn.textContent = '찾는 중…';
  const token = ++ed.token;
  try {
    let lo = 1, hi = 100, best = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const b = await encodeEdited(ed.w, ed.h, ed.fmt, mid / 100);
      if (token !== ed.token) return;
      if (b.size <= limit) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (best == null) {
      toast(`화질을 가장 낮춰도 ${kb} KB보다 커요. 크기를 줄여 보세요.`);
      ed.q = 1;
    } else ed.q = Math.max(1, best);
    updateEditUI();
  } catch (e) { toast('맞추지 못했어요: ' + (e?.message || e)); }
  finally { btn.disabled = !ED_LOSSY.has(ed.fmt); btn.textContent = '화질 맞추기'; }
}
function editFileName(item) {
  const sized = ed.w !== ed.srcW || ed.h !== ed.srcH ? `_${ed.w}x${ed.h}` : '';
  const tag = ed.variant ? (ed.view === 'tr' ? '_번역' : '_nukki') : '';
  return `${stem(item.name)}${tag}${sized || (tag ? '' : '_편집')}.${ed.fmt}`;
}
async function editedBlob() {
  return ed.blob || (ed.blob = await encodeEdited(ed.w, ed.h, ed.fmt, ed.q / 100));
}
const saveEdited = (toFolder) => once(async () => {
  const item = ed.item;
  if (!item || !ed.src) return;
  $('#edSave').disabled = $('#edDownload').disabled = true;
  try {
    const blob = await editedBlob();
    const name = editFileName(item);
    if (toFolder && canSaveNextTo(item)) {
      const saved = await saveNextTo(item, name, blob);
      toast(`저장했습니다: ${saved}`, 'success');
    } else downloadBlob(blob, name);
    closeEdit();
  } catch (e) { toast('저장하지 못했습니다: ' + (e?.message || e)); }
  finally { $('#edSave').disabled = !canSaveNextTo(item); $('#edDownload').disabled = false; }
}, 0); // 저장하면 창이 닫히므로 쉬지 않아도 됨
function initEdit() {
  const setW = (w) => {
    ed.w = Math.max(1, Math.round(w) || 1);
    if (ed.lock) { ed.h = Math.max(1, Math.round(ed.w * ed.srcH / ed.srcW)); $('#edH').value = ed.h; }
  };
  const setH = (h) => {
    ed.h = Math.max(1, Math.round(h) || 1);
    if (ed.lock) { ed.w = Math.max(1, Math.round(ed.h * ed.srcW / ed.srcH)); $('#edW').value = ed.w; }
  };
  // 빈칸·0·음수는 고치지 않고 안내만 (저장 버튼도 막음)
  const sizeInput = (e, set) => {
    const v = Number(e.target.value);
    const bad = !(v >= 1) || !Number.isFinite(v);
    e.target.classList.toggle('err', bad);
    $('#edSave').disabled = bad || !canSaveNextTo(ed.item); $('#edDownload').disabled = bad;
    if (bad) { clearTimeout(ed.timer); ed.token++; ed.blob = null; $('#edTo').textContent = '크기를 1 이상으로 입력해 주세요.'; $('#edTo').className = 'bigger'; return; }
    set(v); scheduleEditPreview();
  };
  $('#edW').addEventListener('input', (e) => sizeInput(e, setW));
  $('#edH').addEventListener('input', (e) => sizeInput(e, setH));
  $('#edLock').addEventListener('click', () => {
    ed.lock = !ed.lock;
    $('#edLock').classList.toggle('on', ed.lock); $('#edLock').setAttribute('aria-pressed', String(ed.lock));
    if (ed.lock) { setW(ed.w); scheduleEditPreview(); }
  });
  document.querySelectorAll('#edPct [data-p]').forEach((b) => b.addEventListener('click', () => {
    const p = Number(b.dataset.p) / 100;
    ed.w = Math.max(1, Math.round(ed.srcW * p)); ed.h = Math.max(1, Math.round(ed.srcH * p));
    $('#edW').value = ed.w; $('#edH').value = ed.h;
    $('#edW').classList.remove('err'); $('#edH').classList.remove('err');
    $('#edSave').disabled = !canSaveNextTo(ed.item); $('#edDownload').disabled = false;
    scheduleEditPreview();
  }));
  bindSeg('edFmt', (v) => { ed.fmt = v; updateEditUI(); });
  $('#edQ').addEventListener('input', (e) => { ed.q = Number(e.target.value); $('#edQVal').textContent = ed.q; scheduleEditPreview(); });
  $('#edFit').addEventListener('click', fitEditTarget);
  $('#edTarget').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fitEditTarget(); } });
  $('#edSave').addEventListener('click', () => saveEdited(true));
  $('#edDownload').addEventListener('click', () => saveEdited(false));
  $('#editClose').addEventListener('click', closeEdit);
  el.editDlg.addEventListener('mousedown', (e) => { if (e.target === el.editDlg) closeEdit(); });
}

/* ================= 메뉴 막대 ================= */
const hasItem = () => !!cur();
const hasImg = () => !!cur() && !el.img.hidden;
const hasPath = () => !!cur()?.path;
const togglePanel = (p) => openPanel((p === 'tr' ? el.trPanel : el.nkPanel).hidden ? p : null);
const EDIT_ITEMS = () => [
  { label: '이미지 크기 변경…', icon: 'fit', enabled: hasImg, run: () => openEdit('size') },
  { label: '이미지 용량 변경…', icon: 'download', enabled: hasImg, run: () => openEdit('quality') },
  { label: '확장자 변경…', icon: 'swap', enabled: hasImg, run: () => openEdit('format') },
];
const MENUS = {
  file: () => [
    { label: '폴더 열기…', key: 'O', icon: 'folder-open', run: openFolderAndShow },
    { label: '파일 열기…', key: 'Ctrl+O', icon: 'image', run: openFiles },
    '-',
    ...(savesPasted() ? [
      { label: cur().dirPath ? '붙여넣은 이미지를 이 폴더에 저장' : '붙여넣은 이미지 저장…', key: 'Ctrl+S', icon: 'save-folder', run: saveVariant },
      { label: '붙여넣은 이미지를 다른 곳에 저장…', key: 'Ctrl+Shift+S', icon: 'download', run: downloadVariant },
    ] : [
      { label: '번역본·누끼를 같은 폴더에 저장', key: 'Ctrl+S', icon: 'save-folder', enabled: () => !!curVariant(), run: saveVariant },
      { label: '번역본·누끼 다운로드', key: 'Ctrl+Shift+S', icon: 'download', enabled: () => !!curVariant(), run: downloadVariant },
    ]),
    '-',
    { label: '탐색기에서 보기', icon: 'folder-open', desk: true, enabled: hasPath, run: () => desk.showInFolder(cur().path) },
    { label: '휴지통으로 삭제', key: 'Delete', icon: 'trash', enabled: hasItem, run: askDelete },
    '-',
    { label: '환경설정…', key: 'Ctrl+,', icon: 'settings', run: () => openPrefs() },
    '-',
    { label: '끝내기', key: 'Alt+F4', desk: true, run: () => window.close() },
  ],
  edit: () => [
    { label: '이미지 붙여넣기', key: 'Ctrl+V', icon: 'image', run: pasteFromMenu },
    '-',
    ...EDIT_ITEMS(),
    '-',
    { label: '누끼 따기', key: 'B', icon: 'scissors', lock: 'nukki', check: () => !el.nkPanel.hidden, run: () => togglePanel('nk') },
  ],
  view: () => [
    { label: '이전 이미지', key: '←', icon: 'chevron-left', enabled: hasItem, run: () => go(-1) },
    { label: '다음 이미지', key: '→', icon: 'chevron-right', enabled: hasItem, run: () => go(1) },
    { label: '첫 이미지', key: 'Home', enabled: hasItem, run: () => show(0) },
    { label: '마지막 이미지', key: 'End', enabled: hasItem, run: () => show(state.items.length - 1) },
    '-',
    { label: '확대', key: '+', icon: 'plus', enabled: hasImg, run: () => zoomBy(1.25) },
    { label: '축소', key: '−', icon: 'minus', enabled: hasImg, run: () => zoomBy(0.8) },
    { label: '화면에 맞춤', key: '0', icon: 'fit', enabled: hasImg, run: fit },
    { label: '원본 크기 (100%)', key: '/ · 1', icon: 'actual-size', enabled: hasImg, run: () => actualSize() },
    '-',
    { label: '원본 보기', check: () => shownView() === 'orig', enabled: hasItem, run: () => setView('orig') },
    { label: '번역본 보기', key: 'T', check: () => shownView() === 'tr', enabled: () => !!variant(cur(), 'tr'), run: () => setView('tr') },
    { label: '누끼 보기', key: 'N', check: () => shownView() === 'nk', enabled: () => !!variant(cur(), 'nk'), run: () => setView('nk') },
    '-',
    { label: '전체 화면', key: 'F', icon: 'fullscreen', check: () => !!document.fullscreenElement, run: toggleFullscreen },
  ],
  tools: () => [
    { label: 'AI 번역', icon: 'translate', lock: 'translate', check: () => !el.trPanel.hidden, run: () => togglePanel('tr') },
    '-',
    { label: '이미지 복사', key: 'Ctrl+C', icon: 'copy', enabled: hasImg, run: copyImage },
    { label: '파일 경로 복사', key: 'Ctrl+Shift+C', desk: true, enabled: hasPath, run: copyPath },
    '-',
    { label: '휴지통으로 삭제', key: 'Delete', icon: 'trash', enabled: hasItem, run: askDelete },
  ],
  help: () => [
    { label: '단축키', key: '?', icon: 'help', run: () => { el.help.hidden = false; } },
    '-',
    { label: '업데이트 확인…', icon: 'restart', desk: true, run: checkUpdateNow },
    { label: '릴리스 페이지 열기', desk: true, run: () => desk.openReleases() },
    '-',
    { label: 'CafLens 정보', icon: 'info', run: openAbout },
  ],
};
// 이미지 위 오른쪽 클릭 메뉴
const CONTEXT_MENU = () => (!hasImg() ? [
  { label: '파일 열기…', key: 'Ctrl+O', icon: 'image', run: openFiles },
  { label: '폴더 열기…', key: 'O', icon: 'folder-open', run: openFolderAndShow },
  '-',
  { label: '이미지 붙여넣기', key: 'Ctrl+V', icon: 'image', run: pasteFromMenu },
] : [
  { label: '이미지 복사', key: 'Ctrl+C', icon: 'copy', run: copyImage },
  { label: '이미지 붙여넣기', key: 'Ctrl+V', icon: 'image', run: pasteFromMenu },
  { label: '파일 경로 복사', key: 'Ctrl+Shift+C', desk: true, enabled: hasPath, run: copyPath },
  { label: '탐색기에서 보기', icon: 'folder-open', desk: true, enabled: hasPath, run: () => desk.showInFolder(cur().path) },
  '-',
  ...EDIT_ITEMS(),
  '-',
  { label: '누끼 따기', key: 'B', icon: 'scissors', lock: 'nukki', run: () => openPanel('nk') },
  { label: 'AI 번역', icon: 'translate', lock: 'translate', run: () => openPanel('tr') },
  ...(curVariant() ? [{ label: '번역본·누끼를 같은 폴더에 저장', key: 'Ctrl+S', icon: 'save-folder', run: saveVariant }] : []),
  ...(savesPasted() ? [{ label: '붙여넣은 이미지 저장', key: 'Ctrl+S', icon: 'save-folder', run: saveVariant }] : []),
  '-',
  state.fit ? { label: '원본 크기 (100%)', key: '/', icon: 'actual-size', run: () => actualSize() }
    : { label: '화면에 맞춤', key: '0', icon: 'fit', run: fit },
  { label: '전체 화면', key: 'F', icon: 'fullscreen', check: () => !!document.fullscreenElement, run: toggleFullscreen },
  '-',
  { label: '휴지통으로 삭제', key: 'Delete', icon: 'trash', run: askDelete },
]);
el.stage.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (isModalOpen()) return;
  renderMenu(CONTEXT_MENU(), { left: e.clientX, bottom: e.clientY - 4 }, null);
});

let menu = null; // { name?, source, items, active }
function renderMenu(items, rect, source, name = null) {
  const pop = el.menuPop;
  pop.innerHTML = '';
  const list = items.filter((it) => it === '-' || !it.desk || desk);
  // 앞뒤·연속 구분선 정리
  const clean = list.filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
  const buttons = [];
  for (const it of clean) {
    if (it === '-') { pop.append(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', it.check ? 'menuitemcheckbox' : 'menuitem');
    const checked = it.check?.();
    if (it.check) b.setAttribute('aria-checked', String(!!checked));
    b.classList.toggle('checked', !!checked);
    b.disabled = it.enabled ? !it.enabled() : false;
    const locked = it.lock && !aiReady(it.lock);
    const icon = checked ? 'check' : it.icon;
    b.innerHTML = `${icon ? ICON(icon, 'ic mi-ic') : '<span></span>'}<span>${esc(it.label)}</span><span class="mi-key">${locked ? ICON('lock', 'ic mi-lock') : esc(it.key || '')}</span>`;
    if (locked) {
      b.classList.add('locked'); b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', (e) => { e.stopPropagation(); showLockTip(it.lock, b, true); });
      b.addEventListener('mouseenter', () => { setMenuActive(buttons.indexOf(b)); showLockTip(it.lock, b); });
      b.addEventListener('mouseleave', hideLockTipSoon);
    } else {
      b.addEventListener('click', () => { closeMenu(); it.run(); });
      b.addEventListener('mouseenter', () => { setMenuActive(buttons.indexOf(b)); hideLockTipSoon(); });
    }
    buttons.push(b);
    pop.append(b);
  }
  pop.hidden = false;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(4, Math.min(rect.left, innerWidth - w - 4)) + 'px';
  pop.style.top = Math.max(4, Math.min(rect.bottom + 4, innerHeight - h - 4)) + 'px';
  document.querySelectorAll('.mb-item').forEach((m) => m.classList.toggle('open', m.dataset.menu === name));
  menu = { name, source, buttons, active: -1 };
}
function setMenuActive(i) {
  if (!menu) return;
  menu.buttons.forEach((b, j) => b.classList.toggle('active', j === i));
  menu.active = i;
  if (i >= 0) menu.buttons[i].focus({ preventScroll: true });
}
function moveMenuActive(d) {
  if (!menu) return;
  const n = menu.buttons.length;
  for (let k = 1; k <= n; k++) {
    const i = (menu.active + d * k + n * 2) % n;
    if (!menu.buttons[i].disabled) { setMenuActive(i); return; }
  }
}
function closeMenu() {
  hideLockTip();
  if (!menu) return;
  el.menuPop.hidden = true;
  document.querySelectorAll('.mb-item').forEach((m) => m.classList.remove('open'));
  menu.source?.setAttribute?.('aria-expanded', 'false');
  menu = null;
}
function openMenubarMenu(name, viaKeyboard = false) {
  const btn = document.querySelector(`.mb-item[data-menu="${name}"]`);
  renderMenu(MENUS[name](), btn.getBoundingClientRect(), btn, name);
  btn.setAttribute('aria-expanded', 'true');
  if (viaKeyboard) moveMenuActive(1);
}
function menuKeydown(e) {
  if (!menu) return false;
  const names = Object.keys(MENUS);
  if (e.key === 'Escape') { closeMenu(); }
  else if (e.key === 'ArrowDown') moveMenuActive(1);
  else if (e.key === 'ArrowUp') moveMenuActive(-1);
  else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && menu.name) {
    const i = names.indexOf(menu.name);
    openMenubarMenu(names[(i + (e.key === 'ArrowRight' ? 1 : -1) + names.length) % names.length], true);
  } else if (e.key === 'Enter' || e.key === ' ') {
    const b = menu.buttons[menu.active];
    if (b && !b.disabled) b.click();
  } else if (e.altKey && MNEMONIC[e.key.toLowerCase()]) {
    openMenubarMenu(MNEMONIC[e.key.toLowerCase()], true);
  } else if (e.key === 'Tab') { closeMenu(); return false; }
  else return true; // 메뉴가 열려 있는 동안 다른 단축키는 막음
  e.preventDefault();
  return true;
}
document.querySelectorAll('.mb-item').forEach((btn) => {
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    if (menu?.name === btn.dataset.menu) closeMenu(); else openMenubarMenu(btn.dataset.menu);
  });
  btn.addEventListener('click', (e) => { if (!e.detail) openMenubarMenu(btn.dataset.menu, true); }); // 키보드(Enter · Space)
  btn.addEventListener('mouseenter', () => { if (menu?.name && menu.name !== btn.dataset.menu) openMenubarMenu(btn.dataset.menu); });
});
document.addEventListener('mousedown', (e) => {
  if (menu && !el.menuPop.contains(e.target) && !e.target.closest('#lockTip') && !e.target.closest('.mb-item') && e.target !== menu.source && !menu.source?.contains?.(e.target)) closeMenu();
}, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
// 열기 버튼: 바로 파일 선택 창 (파일 하나를 열면 같은 폴더 사진이 함께 열림). 폴더 열기는 파일 메뉴 · O 키
$('#btnOpen').addEventListener('click', openFiles);

/* ================= 환경설정 ================= */
function setSeg(id, value) {
  document.querySelectorAll(`#${id} [data-v]`).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === value)));
}
function bindSeg(id, onPick) {
  document.querySelectorAll(`#${id} [data-v]`).forEach((b) => b.addEventListener('click', () => { setSeg(id, b.dataset.v); onPick(b.dataset.v); }));
}
function applyPrefs() {
  el.stage.classList.remove('bg-dark', 'bg-black', 'bg-white');
  if (prefs.bg !== 'checker') el.stage.classList.add('bg-' + prefs.bg);
  if (!prefs.edge) el.stage.classList.remove('show-edge');
  if (state.natW) { if (state.fit) fit(); else apply(); }
}
function setPref(key, value) {
  prefs[key] = value;
  savePrefs();
  applyPrefs();
  if (key === 'sort' || key === 'order') resortItems();
  if (key === 'autoUpdate') desk.setAutoUpdate(value);
}
function syncPrefsForm() {
  setSeg('prefWheel', prefs.wheel);
  $('#prefLoop').checked = prefs.loop;
  $('#prefSort').value = prefs.sort;
  setSeg('prefOrder', prefs.order);
  $('#prefConfirmDelete').checked = prefs.confirmDelete;
  $('#prefUpscale').checked = prefs.upscale;
  setSeg('prefBg', prefs.bg);
  $('#prefEdge').checked = prefs.edge;
  $('#prefMinimap').checked = prefs.minimap;
  $('#prefAutoUpdate').checked = prefs.autoUpdate;
  renderConnect();
}
function showPrefsTab(tab) {
  document.querySelectorAll('.prefs-nav [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  document.querySelectorAll('.prefs-page').forEach((p) => { p.hidden = p.dataset.page !== tab; });
  if (tab === 'assoc') {
    const page = $('.prefs-page[data-page="assoc"]');
    const apply = $('#prefAssocApply'), status = page.querySelector('[data-assoc-status]');
    status.textContent = '확인하는 중…';
    apply.disabled = true; // 지금 연결을 읽기 전에 누르면 모두 해제로 적용됨
    refreshAssoc().then((s) => {
      if (!s.supported) { status.textContent = '지금 연결 상태를 읽지 못했어요. 이 화면을 다시 열어 주세요.'; return; }
      renderAssoc(page, false); apply.disabled = false;
    });
  }
}
function openPrefs(tab) {
  closeMenu();
  syncPrefsForm();
  if (tab) showPrefsTab(tab);
  el.prefs.hidden = false;
}
function initPrefs() {
  $('#prefTrLang').innerHTML = $('#trLang').innerHTML;
  document.querySelectorAll('.prefs-nav [data-tab]').forEach((b) => b.addEventListener('click', () => showPrefsTab(b.dataset.tab)));
  bindSeg('prefWheel', (v) => setPref('wheel', v));
  bindSeg('prefOrder', (v) => setPref('order', v));
  bindSeg('prefBg', (v) => setPref('bg', v));
  $('#prefLoop').addEventListener('change', (e) => setPref('loop', e.target.checked));
  $('#prefSort').addEventListener('change', (e) => setPref('sort', e.target.value));
  $('#prefConfirmDelete').addEventListener('change', (e) => setPref('confirmDelete', e.target.checked));
  $('#prefUpscale').addEventListener('change', (e) => setPref('upscale', e.target.checked));
  $('#prefEdge').addEventListener('change', (e) => setPref('edge', e.target.checked));
  $('#prefMinimap').addEventListener('change', (e) => setPref('minimap', e.target.checked));
  $('#prefAutoUpdate').addEventListener('change', (e) => setPref('autoUpdate', e.target.checked));
  $('#prefDefaultApps').addEventListener('click', () => desk.openDefaultApps());
  $('#prefCheckUpdate').addEventListener('click', checkUpdateNow);
  const close = () => { el.prefs.hidden = true; };
  $('#prefsClose').addEventListener('click', close);
  $('#prefsDone').addEventListener('click', close);
  el.prefs.addEventListener('mousedown', (e) => { if (e.target === el.prefs) close(); });
}

/* ================= 파일 연결 (처음 실행 · 환경설정 > 파일 연결) ================= */
const ASSOC_GROUPS = [
  { id: 'jpg', label: 'JPG', exts: ['jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp'] },
  { id: 'png', label: 'PNG', exts: ['png', 'apng'] },
  { id: 'gif', label: 'GIF', exts: ['gif'] },
  { id: 'webp', label: 'WebP', exts: ['webp'] },
  { id: 'avif', label: 'AVIF', exts: ['avif'] },
  { id: 'bmp', label: 'BMP', exts: ['bmp'] },
  { id: 'ico', label: 'ICO · CUR', exts: ['ico', 'cur'] },
  { id: 'svg', label: 'SVG', exts: ['svg'] },
  { id: 'tif', label: 'TIFF', exts: ['tif', 'tiff'] },
  { id: 'heic', label: 'HEIC · HEIF', exts: ['heic', 'heif'] },
];
let assocState = { supported: false, exts: {} };
let assocBusy = false;
const groupOn = (g) => g.exts.every((x) => assocState.exts[x]?.ours);
const groupDef = (g) => (g.exts.every((x) => assocState.exts[x]?.def === 'ours') ? 'ours' : 'other');

function renderAssoc(root, firstRun) {
  const grid = root.querySelector('[data-assoc]');
  grid.innerHTML = '';
  for (const g of ASSOC_GROUPS) {
    const on = firstRun ? true : groupOn(g); // 처음엔 모두 선택해 둠
    const st = !groupOn(g) ? '' : groupDef(g) === 'ours'
      ? '<span class="st on">CafLens로 열림</span>' : '<span class="st other">Windows에서 선택 필요</span>';
    const label = document.createElement('label');
    label.className = 'assoc-item';
    label.innerHTML = `<input type="checkbox" value="${g.id}" ${on ? 'checked' : ''}><span><b>${esc(g.label)}</b><small>${g.exts.map((x) => '.' + x).join(' ')}</small></span>${st}`;
    grid.append(label);
  }
  root.querySelector('[data-assoc-status]').textContent = '';
}
function pickedExts(root) {
  return [...root.querySelectorAll('[data-assoc] input:checked')]
    .flatMap((i) => ASSOC_GROUPS.find((g) => g.id === i.value).exts);
}
async function applyAssoc(root) {
  if (assocBusy) return false;
  assocBusy = true;
  const status = root.querySelector('[data-assoc-status]');
  status.textContent = '적용하는 중…';
  root.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    const picked = pickedExts(root);
    assocState = await desk.assocSet(picked);
    renderAssoc(root, false);
    const need = ASSOC_GROUPS.filter((g) => groupOn(g) && groupDef(g) !== 'ours').map((g) => g.label);
    const msg = !picked.length ? 'CafLens 파일 연결을 모두 지웠어요.'
      : need.length ? `${need.join(', ')} 은(는) 다른 앱이 기본으로 정해져 있어요. 다음에 더블 클릭하면 Windows가 물어볼 때 CafLens를 고르고 '항상'을 누르거나, Windows 기본 앱 설정에서 골라 주세요.`
        : '고른 형식은 이제 더블 클릭하면 CafLens로 열려요.';
    status.textContent = msg;
    return { ok: true, need: need.length > 0, msg };
  } catch (e) {
    status.textContent = '적용하지 못했어요: ' + (e?.message || e);
    return false;
  } finally {
    assocBusy = false;
    root.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  }
}
function bindAssocRoot(root) {
  root.querySelector('[data-assoc-all]').addEventListener('click', () => root.querySelectorAll('[data-assoc] input').forEach((i) => { i.checked = true; }));
  root.querySelector('[data-assoc-none]').addEventListener('click', () => root.querySelectorAll('[data-assoc] input').forEach((i) => { i.checked = false; }));
}
async function refreshAssoc() {
  assocState = await desk.assocGet().catch(() => ({ supported: false, exts: {} }));
  return assocState;
}
function closeAssocDlg() {
  el.assocDlg.hidden = true;
  if (!prefs.assocAsked) { prefs.assocAsked = true; savePrefs(); }
}
function initAssoc() {
  const dlg = el.assocDlg, page = $('.prefs-page[data-page="assoc"]');
  bindAssocRoot(dlg); bindAssocRoot(page);
  $('#assocLater').addEventListener('click', closeAssocDlg);
  $('#assocApply').addEventListener('click', async () => {
    const r = await applyAssoc(dlg);
    if (!r) return;
    closeAssocDlg();
    if (r.need) showBanner(r.msg, 'Windows 설정 열기', () => desk.openDefaultApps(), { icon: 'info', secondary: { text: '닫기', action: null } });
    else toast(r.msg, 'success');
  });
  $('#prefAssocApply').addEventListener('click', () => applyAssoc(page));
  // 처음 실행: CafLens로 열 형식 고르기 (설치된 앱에서만)
  refreshAssoc().then((s) => {
    const tab = $('.prefs-nav [data-tab="assoc"]');
    tab.hidden = !s.supported;
    if (s.supported && !prefs.assocAsked) { renderAssoc(dlg, true); dlg.hidden = false; $('#assocApply').focus(); }
  });
}

/* ================= AI 연결 화면 (엔진 고르기 · 잠금 · 환경설정) =================
 * 앱에 든 API(ai/providers.js)와 사용자가 추가한 API 에서 만들어짐 — API 가 늘어도 여기는 고치지 않음 */
const AI_UI = { // 기능 -> 화면 요소
  translate: { btn: '#btnTranslate', panel: 'trPanel', prefix: 'tr' },
  nukki: { btn: '#btnNukki', panel: 'nkPanel', prefix: 'nk' },
};
const textOf = (v, p) => (typeof v === 'function' ? v(optionsOf(p)) : v);
/** 패널의 엔진 고르기: 연결된 API 만 보여 줌 */
function renderEngineSeg(box, f) {
  const now = providerOf(f);
  box.innerHTML = '';
  for (const p of providersFor(f).filter(isConnected)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.v = p.id; b.disabled = jobs[f].running;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(p.id === now?.id));
    b.innerHTML = `<b>${esc(p.name)}</b><small>${esc(p.features[f].tag || p.vendor)}</small>`;
    b.addEventListener('click', () => setEngine(f, p.id));
    box.append(b);
  }
}
/** 키·엔진·목록이 바뀌면 호출: 잠금, 패널, 환경설정 표시를 맞춤 */
function syncAi() {
  for (const [f, ui] of Object.entries(AI_UI)) {
    const b = $(ui.btn), locked = !aiReady(f), p = providerOf(f);
    b.classList.toggle('locked', locked);
    b.setAttribute('aria-disabled', String(locked));
    if (locked) b.dataset.lock = f; else delete b.dataset.lock;
    if (locked && !el[ui.panel].hidden && !jobs[f].running) openPanel(null);
    renderEngineSeg($(`#${ui.prefix}EngineSeg`), f);
    $(`#${ui.prefix}EngineField`).hidden = providersFor(f).filter(isConnected).length < 2; // 고를 게 하나면 숨김
    $(`#${ui.prefix}EngineNote`).textContent = p ? textOf(p.features[f].note, p) : '';
    $(`#${ui.prefix}FootText`).textContent = p ? p.features[f].foot || `이미지는 ${p.vendor} 서버로 전송됩니다. 사용 요금은 본인 API 키로 청구됩니다.` : '';
  }
  setSeg('trSource', ai.source);
  document.querySelectorAll('#trSource button').forEach((b) => { b.disabled = jobs.translate.running; });
  const en = providerOf('translate', 'translate'), zh = providerOf('translate', 'translateZh'), ready = aiReady('translate');
  for (const [id, now] of [['#prefApiEn', en], ['#prefApiZh', zh]]) {
    const sel = $(id);
    sel.innerHTML = (ready ? providersFor('translate').filter(isConnected).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') : '<option value="">등록된 API 없음</option>') + '<option value="+">+ 새 API 등록…</option>';
    sel.value = ready ? now.id : '';
  }
  document.querySelectorAll('#apiCards .api-card[data-provider]').forEach((c) => {
    const p = allProviders().find((x) => x.id === c.dataset.provider);
    if (!p) return;
    const t = apiTests[p.id], [cls, text] = t ? { wait: ['busy', '확인하는 중…'], ok: ['ok', '연결됨'], bad: ['bad', '연결 안 됨'] }[t.state]
      : keyOf(p) ? (ai.saveKey ? ['ok', '키 등록됨'] : ['busy', '저장 안 됨']) : p.keyOptional ? ['ok', '추가됨'] : ['none', '키 없음'];
    const pill = c.querySelector('.pill'), msg = c.querySelector('.api-msg');
    pill.className = 'pill ' + cls; pill.textContent = text;
    msg.hidden = t?.state !== 'bad'; msg.textContent = t?.state === 'bad' ? t.msg : '';
    const btn = c.querySelector('.api-test');
    if (btn) btn.disabled = t?.state === 'wait' || !isConnected(p);
    c.querySelector('.api-reset').disabled = !keyOf(p);
    // 하는 일 + 지금 맡은 언어
    c.querySelector('.api-does').innerHTML = Object.keys(p.features).map((f) => `<i>${esc(FEATURES[f].short)}</i>`).join('')
      + (ready && p.id === en.id ? '<i class="use">영어용</i>' : '') + (ready && p.id === zh.id ? '<i class="use">중국어용</i>' : '');
  });
  $('#prefSaveKeyNote').textContent = ai.saveKey ? '이 PC에 저장해 두고 다음에 다시 입력하지 않아요.' : '꺼져 있어요. 앱을 닫으면 등록한 키가 사라져요.';
  updatePanels();
}

/* 환경설정 > AI 연결 */
const apiTests = {}; // API -> { state: 'wait' | 'ok' | 'bad', msg } (이번 실행에서 확인한 결과)
async function testApi(p) {
  const mine = apiTests[p.id] = { state: 'wait', msg: '' };
  syncAi();
  let r = { state: 'ok', msg: '' };
  try { await p.test({ key: keyOf(p), options: optionsOf(p), signal: AbortSignal.timeout(30000) }); }
  catch (e) { r = { state: 'bad', msg: e?.name === 'TimeoutError' ? '서버가 30초 동안 답하지 않았어요.' : String(e?.message || e).replace('\n', ' ') }; }
  if (apiTests[p.id] !== mine) return; // 확인하는 동안 키나 모델을 바꿨음
  apiTests[p.id] = r; syncAi();
}
function apiCard(p) {
  const c = document.createElement('div');
  c.className = 'api-card'; c.dataset.provider = p.id;
  c.innerHTML = `<div class="api-head"><b>${esc(p.name)}</b><span class="api-does"></span><span class="pill"></span></div>
    ${p.cardNote ? `<p class="api-note">${esc(p.cardNote)}</p>` : ''}
    <div class="api-row"><label for="apiKey-${p.id}">API 키</label>
      <div class="input-ic"><svg class="ic ic16"><use href="#i-key"/></svg><input id="apiKey-${p.id}" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(p.keyPlaceholder || '')}"></div>
      ${p.keyUrl ? `<a class="btn-sec sm" href="${esc(p.keyUrl)}" target="_blank" rel="noopener">키 발급</a>` : ''}</div>
    ${(p.options || []).map((o) => `<div class="api-row"><label for="apiOpt-${p.id}-${o.id}">${esc(o.label)}</label>
      ${o.choices ? `<div class="select sm"><select id="apiOpt-${p.id}-${o.id}" data-pick="${o.id}">${o.choices.map(([v, d]) => `<option value="${esc(v)}">${esc(v)} — ${esc(d)}</option>`).join('')}<option value="">직접 입력…</option></select><svg class="ic ic16"><use href="#i-chevron-down"/></svg></div>` : ''}
      <input ${o.choices ? `aria-label="${esc(o.label)} 직접 입력" hidden` : `id="apiOpt-${p.id}-${o.id}"`} class="input" type="text" spellcheck="false" data-opt="${o.id}" placeholder="${esc(o.choices ? '모델 이름' : o.default)}"></div>`).join('')}
    <p class="api-msg" role="alert" hidden></p>
    <div class="api-act">${p.custom ? '<button type="button" class="btn-sec sm api-del">API 삭제</button>' : ''}<button type="button" class="btn-sec sm api-reset">키 삭제</button>${p.test ? '<button type="button" class="btn-sec sm api-test">연결 확인</button>' : ''}</div>`;
  const changed = () => { delete apiTests[p.id]; saveAiSettings(); syncAi(); };
  const key = c.querySelector('input[type="password"]');
  key.value = keyOf(p);
  key.addEventListener('input', () => {
    ai.keys[p.id] = key.value.trim();
    const mine = ai.custom.find((x) => x.id === p.id);
    if (mine && !mine.base) { mine.needsKey = !!ai.keys[p.id]; p.keyOptional = !mine.needsKey; }
    changed();
  });
  c.querySelectorAll('[data-opt]').forEach((i) => {
    i.value = ai.options[p.id]?.[i.dataset.opt] || '';
    i.addEventListener('input', () => { (ai.options[p.id] ||= {})[i.dataset.opt] = i.value.trim(); changed(); });
  });
  // 모델 고르기: 목록에서 고르거나 '직접 입력…'
  c.querySelectorAll('[data-pick]').forEach((sel) => {
    const i = c.querySelector(`[data-opt="${sel.dataset.pick}"]`), now = optionsOf(p)[sel.dataset.pick];
    sel.value = now;
    if (sel.value !== now) { sel.value = ''; i.hidden = false; }
    sel.addEventListener('change', () => {
      i.hidden = !!sel.value; i.value = sel.value;
      if (!sel.value) i.focus();
      i.dispatchEvent(new Event('input'));
    });
  });
  c.querySelector('.api-test')?.addEventListener('click', () => testApi(p));
  c.querySelector('.api-del')?.addEventListener('click', () => removeApi(p));
  c.querySelector('.api-reset').addEventListener('click', () => resetApi(p));
  return c;
}
function renderConnect() {
  const cards = $('#apiCards');
  cards.innerHTML = '';
  for (const p of allProviders()) cards.append(apiCard(p));
  $('#prefTrLang').value = ai.lang;
  $('#prefSaveKey').checked = ai.saveKey;
  syncAi();
}
/* API 추가: 앱에 든 API 를 하나 더(키 · 모델을 따로), 또는 목록에 없는 API */
const ADD_OTHER = {
  chat: {
    feature: 'translate', label: 'OpenAI 방식 API (번역)',
    note: 'OpenAI 방식(Chat Completions)을 쓰는 API면 돼요. 이미지를 읽을 수 있는 모델이어야 해요.',
    rows: [['name', '이름', '예: OpenAI'], ['url', '주소', 'https://api.openai.com/v1'], ['model', '모델', '모델 이름'], ['key', 'API 키', '없으면 비워 두세요']],
    need: ['name', 'url', 'model'],
  },
  upload: {
    feature: 'nukki', label: '다른 누끼 API',
    note: '이미지를 올리면(multipart) 배경을 지운 이미지를 바로 돌려주는 API면 돼요. 헤더와 이미지 칸 이름은 그 API의 설명서에 나와 있어요.',
    rows: [['name', '이름', '예: 내 누끼 서버'], ['url', '주소', 'https://…'], ['keyHeader', '키 헤더', 'x-api-key'], ['field', '이미지 칸', 'image_file'], ['key', 'API 키', '없으면 비워 두세요']],
    need: ['name', 'url'],
  },
};
const ADD_USE = { en: '영어용', zh: '중국어용', both: '둘 다' };
// 앱에 든 번역 API(아직 비어 있으면 그 칸에, 쓰고 있으면 하나 더) + 직접 추가하는 종류
const addKinds = () => ({ ...Object.fromEntries(PROVIDERS.filter((p) => p.features.translate).map((p) => {
  const more = !!keyOf(p), name = more ? [['name', '이름', '']] : [];
  return [p.id, { base: p, feature: 'translate', label: p.name,
    note: more ? `${p.name}: 이미 등록한 것과 키 · 모델을 따로 쓰는 것을 하나 더 만들어요.` : `${p.name} 키를 등록해요. 모델은 등록한 뒤에 고를 수 있어요.`,
    rows: [...name, ['key', 'API 키', p.keyPlaceholder]], need: [...name.map(([id]) => id), 'key'] }];
})), ...ADD_OTHER });
const newName = (base, use) => { const n = base + (use === 'both' ? '' : ` (${ADD_USE[use]})`), has = (x) => allProviders().some((p) => p.name === x); if (!has(n)) return n; for (let i = 2; ; i++) if (!has(`${n} ${i}`)) return `${n} ${i}`; };
function openAddForm(use = 'both', kind = 'gemini', old = {}) {
  $('.api-form')?.remove();
  const add = $('#apiAdd'), close = () => { form.remove(); add.hidden = false; };
  const form = addApiForm(use, kind, close, old);
  add.hidden = true; add.before(form);
  form.scrollIntoView({ block: 'center' });
  form.elements[kind in ADD_OTHER ? 'name' : 'key'].focus({ preventScroll: true });
  return form;
}
function addApiForm(use, kind, close, old) {
  const kinds = addKinds(), def = kinds[kind], c = document.createElement('form');
  c.className = 'api-card api-form';
  c.innerHTML = `<div class="api-head"><b>API 추가</b></div>
    <div class="api-row"><label for="add-kind">종류</label><div class="select sm"><select id="add-kind" name="kind">${Object.entries(kinds).map(([k, x]) => `<option value="${k}">${esc(x.label)}</option>`).join('')}</select><svg class="ic ic16"><use href="#i-chevron-down"/></svg></div></div>
    ${def.feature === 'translate' ? `<div class="api-row"><label>쓸 곳</label><div class="seg seg-sm" role="radiogroup" aria-label="쓸 곳">${Object.entries(ADD_USE).map(([k, x]) => `<button type="button" role="radio" data-use="${k}" aria-checked="${k === use}">${x}</button>`).join('')}</div></div>` : ''}
    <p class="api-note">${esc(def.note)}</p>
    ${def.rows.map(([id, label, ph]) => `<div class="api-row"><label for="add-${id}">${label}</label><input id="add-${id}" name="${id}" class="input" type="${id === 'key' ? 'password' : 'text'}" autocomplete="off" spellcheck="false" placeholder="${esc(ph)}"></div>`).join('')}
    <p class="api-msg" role="alert" hidden></p>
    <div class="api-act"><button type="button" class="btn-sec sm api-cancel">취소</button><button type="submit" class="btn-primary sm">추가</button></div>`;
  const E = c.elements, values = () => ({ ...old, ...Object.fromEntries(def.rows.map(([id]) => [id, E[id].value])) });
  const auto = def.base && E.name ? newName(def.base.name, use) : ''; // 이름을 직접 고치지 않았으면 쓸 곳에 맞춰 바꿈
  for (const [id] of def.rows) E[id].value = old[id] || '';
  if (auto && !E.name.value) E.name.value = auto;
  const redo = (u, k) => { const v = values(); if (v.name === auto) v.name = ''; openAddForm(u, k, v); };
  E.kind.value = kind;
  E.kind.addEventListener('change', () => redo(use, E.kind.value));
  c.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => redo(b.dataset.use, kind)));
  const msg = (t) => { const m = c.querySelector('.api-msg'); m.hidden = !t; m.textContent = t; };
  c.querySelector('.api-cancel').addEventListener('click', close);
  c.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  c.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(def.rows.map(([id]) => [id, E[id].value.trim()]));
    const miss = def.rows.find(([id]) => def.need.includes(id) && !v[id]);
    if (miss) { msg(`${miss[1]} 칸을 채워 주세요.`); E[miss[0]].focus(); return; }
    if (v.keyHeader && !/^[\w-]+$/.test(v.keyHeader)) { msg('키 헤더는 영문·숫자·-만 쓸 수 있어요.'); return; }
    if (def.feature === 'translate' && jobs.translate.running) { msg('번역하는 중이에요. 끝난 뒤에 추가해 주세요.'); return; }
    if (!def.base) {
      const ok = c.querySelector('[type="submit"]');
      ok.disabled = true; msg('');
      try { if (!await desk.apiAllow(v.url)) return; } // 본체가 확인 창으로 물어봄
      catch (err) { msg(String(err?.message || err).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')); return; }
      finally { ok.disabled = false; }
    }
    // 앱에 든 API 가 아직 비어 있으면 그 칸에 등록하고, 이미 쓰고 있으면 하나 더 만듦
    const reuse = def.base && !keyOf(def.base), id = reuse ? def.base.id : 'my-' + crypto.randomUUID().slice(0, 8);
    if (def.base) { if (!reuse) ai.custom.push({ id, base: def.base.id, name: v.name }); }
    else ai.custom.push({ id, feature: def.feature, name: v.name, url: v.url, needsKey: !!v.key, ...(kind === 'upload' ? { keyHeader: v.keyHeader, field: v.field } : {}) });
    // 고르지 않은 쪽이 따라 바뀌지 않게 지금 것을 먼저 적어 둠
    if (def.feature === 'translate') {
      const now = aiReady('translate') ? { translate: providerOf('translate', 'translate').id, translateZh: providerOf('translate', 'translateZh').id } : {};
      Object.assign(ai.pick, now, use !== 'zh' ? { translate: id } : {}, use !== 'en' ? { translateZh: id } : {});
    } else if (!jobs.nukki.running) ai.pick.nukki = id;
    if (v.key) ai.keys[id] = v.key;
    if (v.model) ai.options[id] = { model: v.model };
    delete apiTests[id];
    close(); saveAiSettings(); renderConnect();
    const p = allProviders().find((x) => x.id === id);
    toast(`API를 등록했어요: ${p.name}`, 'success');
    $(`#apiCards [data-provider="${id}"]`)?.scrollIntoView({ block: 'center' });
    if (p.test) testApi(p);
  });
  return c;
}
const apiBusy = (p) => { const on = Object.values(jobs).some((j) => j.running && j.provider === p.id); if (on) toast('이 API로 작업하는 중이에요. 끝난 뒤에 지워 주세요.'); return on; };
function removeApi(p) {
  if (apiBusy(p)) return;
  ai.custom = ai.custom.filter((c) => c.id !== p.id);
  for (const m of [ai.keys, ai.options, apiTests]) delete m[p.id];
  for (const k of Object.keys(ai.pick)) if (ai.pick[k] === p.id) delete ai.pick[k];
  saveAiSettings(); renderConnect();
  toast(`API를 지웠어요: ${p.name}`, 'success');
}
// 등록한 키를 지우고 처음 상태로 (직접 추가한 주소의 모델 이름은 남김)
async function resetApi(p) {
  if (apiBusy(p)) return;
  const models = !p.custom || ai.custom.some((c) => c.id === p.id && c.base);
  if (!await confirmDialog(p.name, { ask: 'API 키를 삭제할까요?', detail: `저장된 키${models && p.options ? '와 고른 모델이' : '가'} 지워져요. 다시 쓰려면 키를 새로 넣어야 해요.`, ok: '키 삭제' }) || apiBusy(p)) return;
  delete ai.keys[p.id]; delete apiTests[p.id];
  if (models) delete ai.options[p.id];
  saveAiSettings(); renderConnect();
  toast(`API 키를 삭제했어요: ${p.name}`, 'success');
}
function initConnect() {
  $('#apiAdd').addEventListener('click', () => openAddForm('both'));
  for (const [id, key] of [['#prefApiEn', 'translate'], ['#prefApiZh', 'translateZh']]) $(id).addEventListener('change', (e) => {
    const v = e.target.value;
    if (v === '+') { syncAi(); openAddForm(key === 'translate' ? 'en' : 'zh'); return; }
    if (!v || jobs.translate.running) { syncAi(); return; }
    // 영어용만 바꿀 때, 고른 적 없는 중국어용이 따라 바뀌지 않게 지금 것을 적어 둠
    if (key === 'translate') ai.pick.translateZh = providerOf('translate', 'translateZh')?.id;
    ai.pick[key] = v;
    saveAiSettings(); syncAi();
  });
  $('#prefTrLang').addEventListener('change', (e) => setTrLang(e.target.value));
  $('#prefSaveKey').addEventListener('change', (e) => { ai.saveKey = e.target.checked; saveAiSettings(); syncAi(); });
  $('#prefClearKeys').addEventListener('click', () => {
    ai.keys = {};
    for (const id of Object.keys(apiTests)) delete apiTests[id];
    saveAiSettings(); renderConnect();
    toast('저장된 API 키를 지웠어요', 'success');
  });
}
// 환경설정 > AI 연결을 열고 그 API 의 키 칸으로
function goConnect(id) {
  hideLockTip(); closeMenu();
  openPrefs('ai');
  const i = $(`#apiKey-${id}`);
  i?.closest('.api-card').scrollIntoView({ block: 'center' }); i?.focus({ preventScroll: true });
}

/* 잠금 안내 (마우스를 올리면 보이고, 안내 위에 있는 동안 유지) */
let lockHideTimer = 0, lockPinned = false, lockFeature = null;
function showLockTip(feature, anchor, pin = false) {
  clearTimeout(lockHideTimer);
  const tip = $('#lockTip'), list = providersFor(feature), label = FEATURES[feature].label;
  lockFeature = feature;
  $('#ltText').textContent = `${label}: 환경설정에서 ${list.map((p) => p.name).join(' 또는 ')} API 키를 등록하면 쓸 수 있어요.`;
  tip.hidden = false;
  lockPinned = pin || lockPinned;
  const r = anchor.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const inMenu = !!anchor.closest('#menuPop');
  let x = inMenu ? r.right + 8 : r.left, y = inMenu ? r.top - 6 : r.bottom + 8;
  if (x + w > innerWidth - 8) x = inMenu ? r.left - w - 8 : innerWidth - w - 8;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 8);
  tip.style.left = Math.max(8, x) + 'px'; tip.style.top = y + 'px';
}
function hideLockTip() { clearTimeout(lockHideTimer); $('#lockTip').hidden = true; lockPinned = false; }
function hideLockTipSoon() { clearTimeout(lockHideTimer); if (!lockPinned) lockHideTimer = setTimeout(hideLockTip, 250); }
function initLockTip() {
  const tip = $('#lockTip');
  tip.addEventListener('mouseenter', () => clearTimeout(lockHideTimer));
  tip.addEventListener('mouseleave', hideLockTipSoon);
  $('#ltApiKey').addEventListener('click', () => goConnect(providerOf(lockFeature)?.id));
  for (const { btn } of Object.values(AI_UI)) {
    const b = $(btn);
    b.addEventListener('mouseenter', () => { if (b.dataset.lock) showLockTip(b.dataset.lock, b); });
    b.addEventListener('mouseleave', hideLockTipSoon);
  }
  document.addEventListener('mousedown', (e) => {
    if (!tip.hidden && !tip.contains(e.target) && !e.target.closest('[data-lock], #menuPop .locked')) hideLockTip();
  }, true);
  window.addEventListener('blur', hideLockTip);
}

/* ================= 업데이트 확인 · 정보 ================= */
let appVersion = '';
/* 업데이트 팝업: 확인 → 새 버전 안내 → 내려받기 → 다시 시작을 한 창에서.
 * state: 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error' | 'dev' */
const upd = { state: '', version: '', notes: '', size: 0, percent: 0, transferred: 0, total: 0, speed: 0, error: '', later: '' };
function setUpd(patch) { Object.assign(upd, patch); renderUpd(); }
const openUpd = () => { closeMenu(); el.updDlg.hidden = false; renderUpd(); const b = $('#updMain'); (b.hidden ? $('#updSub') : b).focus(); };
function closeUpd() {
  el.updDlg.hidden = true;
  if (upd.state === 'available' || upd.state === 'ready') upd.later = upd.state + upd.version; // 이번 실행에서는 저절로 다시 띄우지 않음
  renderUpd();
}
function renderUpd() {
  const s = upd.state, v = upd.version, d = s === 'downloading', mb = (b) => (b / 1048576).toFixed(1) + ' MB';
  const unsaved = s === 'ready' && state.items.some((it) => it.pasted);
  const V = {
    checking: ['restart', '업데이트를 확인하는 중…', '', '', '닫기'],
    latest: ['check-circle', '최신 버전이에요', `지금 버전: v${v}`, '', '확인'],
    available: ['download', `새 버전이 나왔어요 (v${v})`, `지금 버전 v${appVersion}${upd.size ? ` · 내려받을 크기 최대 ${mb(upd.size)}` : ''}`, '업데이트', '나중에'],
    downloading: ['download', '업데이트를 내려받는 중…', '닫아도 계속 받아요. 다 받으면 다시 알려 드려요.', '', '닫고 계속 받기'],
    ready: ['check-circle', '업데이트 준비가 끝났어요', unsaved ? '저장하지 않은 캡처가 있어요. 다시 시작하면 사라지니 먼저 저장해 주세요.' : `다시 시작하면 v${v} 버전이 적용돼요. "나중에"를 누르면 앱을 닫을 때 적용돼요.`, '지금 다시 시작', '나중에'],
    error: ['alert', '업데이트하지 못했어요', upd.error, '다시 시도', '닫기'],
    dev: ['info', '개발 실행 중이에요', '개발 실행 중에는 업데이트를 확인하지 않아요.', '', '확인'],
  }[s];
  if (V) {
    const [icon, title, desc, main, sub] = V;
    $('#updIcon').setAttribute('href', '#i-' + icon);
    el.updDlg.querySelector('.upd-dot').className = 'upd-dot ' + s;
    $('#updTitle').textContent = title;
    $('#updDesc').textContent = desc; $('#updDesc').hidden = !desc; $('#updDesc').classList.toggle('warn', unsaved);
    $('#updMain').hidden = !main; $('#updMain').textContent = main;
    $('#updSub').textContent = sub; $('#updSub').className = main || d ? 'btn-sec' : 'btn-primary';
  }
  $('#updNotes').hidden = s !== 'available' || !$('#updNotes').childElementCount;
  $('#updProg').hidden = !d;
  if (d) {
    const pct = Math.floor(upd.percent);
    $('#updBar').style.width = upd.percent + '%'; $('#updBar').parentElement.setAttribute('aria-valuenow', pct);
    $('#updPct').textContent = pct + '%';
    $('#updAmount').textContent = upd.total ? `${mb(upd.transferred)} / ${mb(upd.total)}${upd.speed ? ` · 초당 ${mb(upd.speed)}` : ''}` : '준비하는 중…';
  }
  // 팝업을 닫아 둔 동안은 상태 표시줄에 (누르면 팝업이 다시 열림)
  el.stUpdate.hidden = !el.updDlg.hidden || !(d || s === 'ready');
  $('#stUpdText').textContent = d ? `새 버전 ${v} 받는 중` : '업데이트 준비됨';
  el.stUpdate.querySelector('.mini-bar').hidden = $('#stUpdPct').hidden = !d;
  $('#stUpdBar').style.width = upd.percent + '%'; $('#stUpdPct').textContent = Math.floor(upd.percent) + '%';
}
// 릴리스 노트(HTML)에서 제목 · 목록 · 글자만 옮겨 담음 (링크 · 이미지 · 스크립트는 버림)
function setUpdNotes(html) {
  const box = $('#updNotes'), keep = { H1: 'h4', H2: 'h4', H3: 'h4', P: 'p', UL: 'ul', OL: 'ol', LI: 'li', STRONG: 'b', B: 'b', CODE: 'code' };
  const copy = (from, to) => { for (const n of from.childNodes) {
    if (n.nodeType === 3) to.append(n.data);
    else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|TEMPLATE)$/.test(n.tagName)) { const t = keep[n.tagName] ? document.createElement(keep[n.tagName]) : to; copy(n, t); if (t !== to) to.append(t); }
  } };
  box.textContent = ''; box.scrollTop = 0;
  copy(new DOMParser().parseFromString(html || '', 'text/html').body, box);
}
function foundUpd(info) { setUpdNotes(info.notes); setUpd({ state: 'available', version: info.version, size: info.size, error: '' }); }
const updError = (e) => (/net::|ENOTFOUND|ETIMEDOUT|ECONN|network/i.test(String(e?.message || e)) ? '인터넷 연결을 확인한 뒤 다시 시도해 주세요.' : '잠시 후 다시 시도해 주세요.');
let updRetry = null;
async function checkUpdateNow() {
  if (['checking', 'downloading', 'ready'].includes(upd.state)) { openUpd(); return; } // 하던 일을 그대로 보여 줌
  setUpd({ state: 'checking' }); openUpd();
  try {
    const r = await desk.checkUpdate();
    if (r.status === 'available') foundUpd(r); else setUpd({ state: r.status, version: r.version });
  } catch (e) { console.warn(e); updRetry = checkUpdateNow; setUpd({ state: 'error', error: updError(e) }); }
  if (!el.updDlg.hidden) openUpd(); // 단추가 바뀌었으니 포커스를 다시
}
async function downloadUpd() {
  if (upd.state === 'downloading') return;
  setUpd({ state: 'downloading', percent: 0, transferred: 0, total: 0, speed: 0 }); openUpd();
  try { await desk.downloadUpdate(); setUpd({ state: 'ready', percent: 100 }); }
  catch (e) { console.warn(e); updRetry = downloadUpd; setUpd({ state: 'error', error: updError(e) }); }
  if (!el.updDlg.hidden) openUpd(); else offerUpd();
}
// 저절로 띄울 때는 다른 창 · 메뉴 · 전체 화면이 끝난 뒤에
let offerTimer = 0;
function offerUpd() {
  clearTimeout(offerTimer);
  if (!el.updDlg.hidden || upd.later === upd.state + upd.version) return;
  if (isModalOpen() || menu || document.fullscreenElement || drag) { offerTimer = setTimeout(offerUpd, 1500); return; }
  openUpd();
}
function initUpd() {
  $('#updSub').addEventListener('click', closeUpd);
  $('#updClose').addEventListener('click', closeUpd);
  $('#updMain').addEventListener('click', () => {
    if (upd.state === 'available') downloadUpd();
    else if (upd.state === 'error') updRetry?.();
    else if (upd.state === 'ready') { $('#updMain').disabled = true; $('#updMain').textContent = '다시 시작하는 중…'; desk.installUpdate(); setTimeout(() => { $('#updMain').disabled = false; renderUpd(); }, 10000); } // 시작되지 않으면 다시 누를 수 있게
  });
  el.stUpdate.addEventListener('click', openUpd);
  desk.onUpdateStatus((s) => {
    if (s.type === 'progress' && upd.state === 'downloading') setUpd(s);
    else if (s.type === 'available' && !['checking', 'downloading', 'ready'].includes(upd.state) && el.updDlg.hidden) { foundUpd(s); offerUpd(); }
  });
}
function openAbout() {
  closeMenu();
  $('#aboutVersion').textContent = `v${appVersion}`;
  el.about.hidden = false;
}
$('#aboutClose').addEventListener('click', () => { el.about.hidden = true; });
$('#aboutReleases').addEventListener('click', () => desk.openReleases());
el.about.addEventListener('mousedown', (e) => { if (e.target === el.about) el.about.hidden = true; });

/* ================= 버튼 연결 ================= */
$('#emptyFiles').addEventListener('click', openFiles);
$('#btnPrev').addEventListener('click', () => go(-1));
$('#btnNext').addEventListener('click', () => go(1));
$('#btnZoomIn').addEventListener('click', () => zoomBy(1.25));
$('#btnZoomOut').addEventListener('click', () => zoomBy(0.8));
$('#btnFit').addEventListener('click', () => { if (state.natW) (state.fit ? actualSize() : fit()); });
$('#btnDelete').addEventListener('click', askDelete);
$('#btnFull').addEventListener('click', toggleFullscreen);
$('#btnHelp').addEventListener('click', () => { el.help.hidden = false; });
$('#btnTranslate').addEventListener('click', () => openPanel(el.trPanel.hidden ? 'tr' : null));
$('#btnNukki').addEventListener('click', () => openPanel(el.nkPanel.hidden ? 'nk' : null));
$('#trClose').addEventListener('click', () => openPanel(null));
$('#nkClose').addEventListener('click', () => openPanel(null));
$('#trRun').addEventListener('click', runTranslate);
$('#trShowOrig').addEventListener('click', () => setView('orig'));
$('#trShowTr').addEventListener('click', () => setView('tr'));
$('#trSaveFolder').addEventListener('click', () => saveResult('tr', true));
$('#trDownload').addEventListener('click', () => saveResult('tr', false));
$('#nkRun').addEventListener('click', runNukki);
$('#nkShowOrig').addEventListener('click', () => setView('orig'));
$('#nkShowNk').addEventListener('click', () => setView('nk'));
$('#nkSaveFolder').addEventListener('click', () => saveResult('nk', true));
$('#nkDownload').addEventListener('click', () => saveResult('nk', false));
el.btnView.addEventListener('click', cycleView);
// 버튼 클릭 후 포커스가 남아 스페이스/엔터가 버튼을 다시 누르지 않도록
document.addEventListener('mouseup', (e) => { const b = e.target.closest?.('#toolbar button, .panel button, #stage button'); if (b) setTimeout(() => b.blur()); });

/* ================= 실행 인자 · 업데이트 ================= */
document.documentElement.classList.add('desktop');
desk.onOpenPaths((paths) => deskOpenPaths(paths));
desk.appVersion().then((v) => {
  appVersion = v;
  $('#appVersion').textContent = `${APP_NAME} v${v}`;
  $('#prefVersion').textContent = `v${v}`;
});
desk.setAutoUpdate(prefs.autoUpdate);
initTranslatePanel();
initNukkiPanel();
initPrefs();
initEdit();
initAssoc();
initConnect();
initLockTip();
initUpd();
syncAi();
applyPrefs();
show(-1);
// 화면 준비가 끝난 뒤 처음 열 파일(실행 인자)을 받음
desk.initialPaths().then((paths) => { if (paths?.length) deskOpenPaths(paths); });

// 개발·테스트용
window.imageViewer = { openFiles: openPlainFiles, openPaths: deskOpenPaths, state };
