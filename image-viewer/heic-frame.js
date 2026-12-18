// heic.html 안에서 동작: 부모 화면이 보낸 HEIC 를 JPEG 로 바꿔 돌려줌
window.addEventListener('message', async (e) => {
  if (e.source !== window.parent || e.origin !== location.origin) return;
  const { id, blob } = e.data || {};
  try {
    const out = await window.heic2any({ blob, toType: 'image/jpeg', quality: 0.95 });
    e.source.postMessage({ id, blob: Array.isArray(out) ? out[0] : out }, e.origin);
  } catch (err) {
    e.source.postMessage({ id, error: String(err?.message || err?.code || err) }, e.origin);
  }
});
