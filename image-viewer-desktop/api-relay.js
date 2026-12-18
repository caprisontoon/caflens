// AI API 중계 — 화면에서 바로 부를 수 없는 API(브라우저 요청을 막은 곳, 사용자가 직접 추가한 주소)를 대신 호출
//  - 허용된 서버로만 보냄: 앱에 들어 있는 API(app/ai/hosts.json) + 사용자가 확인 창에서 허용한 주소
//  - https 만 허용 (이 PC 안의 서버 localhost 는 http 도 가능), 다른 주소로 넘기는 응답(리디렉션)은 따라가지 않음
const { app, dialog, net } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX_RESPONSE = 200 * 1024 * 1024;
const TIMEOUT_MS = 5 * 60 * 1000;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const userFile = () => path.join(app.getPath('userData'), 'api-hosts.json');
const readList = (f) => { try { const l = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };

const builtin = new Set(readList(path.join(__dirname, 'app', 'ai', 'hosts.json')));
let user = null;
const userHosts = () => (user ||= new Set(readList(userFile())));
const running = new Map(); // 요청 id -> AbortController

function parseUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { throw new Error('API 주소가 올바르지 않아요.'); }
  if (u.username || u.password) throw new Error('API 주소에 아이디나 비밀번호를 넣을 수 없어요.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.has(u.hostname))) throw new Error('API 주소는 https:// 로 시작해야 해요.');
  return u;
}
const allowed = (u) => builtin.has(u.origin) || userHosts().has(u.origin);

/** 새 API 주소를 허용할지 본체의 확인 창으로 물어봄 (화면 코드가 몰래 주소를 늘릴 수 없게) */
async function allow(win, url) {
  const u = parseUrl(url);
  if (allowed(u)) return true;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: 'CafLens', buttons: ['연결', '취소'], defaultId: 0, cancelId: 1, noLink: true,
    message: `${u.host} 에 연결할까요?`,
    detail: '이 API를 실행하면 보고 있는 이미지와 입력한 API 키를 이 서버로 보내요. 믿을 수 있는 주소인지 확인해 주세요.',
  });
  if (response !== 0) return false;
  userHosts().add(u.origin);
  fs.writeFileSync(userFile(), JSON.stringify([...userHosts()], null, 1), 'utf8');
  return true;
}

/** req: { url, method, headers, json | form: [{ name, value } | { name, filename, type, data }] } → { status, type, body } */
async function call(id, req) {
  const u = parseUrl(req?.url);
  if (!allowed(u)) throw new Error('허용하지 않은 API 주소예요: ' + u.host);
  const headers = { ...(req.headers || {}) };
  const ac = new AbortController();
  running.set(id, ac); // 보낼 내용을 만드는 동안 취소해도 놓치지 않게 먼저 등록
  let body, timer = 0;
  try {
    if (req.form) {
      const form = new FormData();
      for (const f of req.form) {
        if (f.data) form.append(f.name, new Blob([f.data], { type: f.type }), f.filename || 'image');
        else form.append(f.name, String(f.value));
      }
      const packed = new Response(form); // 길이를 아는 한 덩어리로 (나눠 보내기를 못 받는 서버가 있음)
      headers['Content-Type'] = packed.headers.get('content-type');
      body = Buffer.from(await packed.arrayBuffer());
    } else if (req.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = Buffer.from(JSON.stringify(req.json));
    }
    ac.signal.throwIfAborted();
    timer = setTimeout(() => ac.abort(new Error('timeout')), TIMEOUT_MS);
    const r = await net.fetch(u.toString(), { method: req.method || 'POST', headers, body, signal: ac.signal, redirect: 'error', credentials: 'omit', cache: 'no-store' });
    if (+r.headers.get('content-length') > MAX_RESPONSE) throw new Error('응답이 너무 커요.');
    const buf = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type') || '', body: buf };
  } finally { clearTimeout(timer); running.delete(id); }
}
function cancel(id) { running.get(id)?.abort(); }

module.exports = { allow, call, cancel };
