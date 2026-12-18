// Photoroom — 배경 제거 (POST https://sdk.photoroom.com/v1/segment)
// 문서: https://docs.photoroom.com/remove-background-api-basic-plan
import { AiError, relay, imageUpload, fitCutout, errorText } from './common.js';

export async function nukki({ key, image, signal, onProgress }) {
  const res = await relay('https://sdk.photoroom.com/v1/segment', {
    headers: { 'x-api-key': key },
    form: [await imageUpload(image, 'image_file', 6000), { name: 'format', value: 'png' }, { name: 'size', value: 'full' }],
    signal,
  });
  if (!res.ok) {
    const why = errorText(res);
    if (res.status === 401 || res.status === 403) throw new AiError('Photoroom API 키가 올바르지 않습니다.', { badKey: true });
    if (res.status === 402) throw new AiError('Photoroom 크레딧이 부족해요.\nPhotoroom에서 요금제나 남은 크레딧을 확인해 주세요.');
    if (res.status === 429) throw new AiError('요청이 너무 많습니다.\n잠시 후 다시 시도하세요.');
    throw new AiError(`Photoroom 오류 (${res.status})\n${why}`);
  }
  onProgress?.({ step: 3 });
  return fitCutout(image, res.blob());
}
