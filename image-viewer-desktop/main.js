// CafLens (Cafein AI Labs) — Electron 메인 프로세스
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { pathToFileURL } = require('url');

const RELEASES_URL = 'https://github.com/caprisontoon/image-viewer-releases/releases';
const APP_DIR = path.join(__dirname, 'app');
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'jfif', 'pjpeg', 'pjp', 'png', 'apng', 'gif', 'webp', 'avif', 'bmp', 'ico', 'cur', 'svg', 'tif', 'tiff', 'heic', 'heif']);
const SAVE_EXTS = new Set(['png', 'jpg', 'webp', 'bmp', 'gif']);
const extOf = (p) => path.extname(p).slice(1).toLowerCase();
const isImage = (p) => IMAGE_EXTS.has(extOf(p));

// 앱 화면은 app:// 으로 제공 (ES 모듈이 정상 동작하도록 표준 보안 스킴으로 등록)
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// 개발·시험용: 설치된 앱과 따로 실행 (사용자 데이터 폴더를 분리)
if (process.env.IV_USER_DATA) app.setPath('userData', process.env.IV_USER_DATA);
else if (!app.isPackaged && process.env.IV_TEST_MIGRATE_ROOT) { // 개발 실행에서만: 설정 옮기기 시험
  app.setPath('userData', path.join(process.env.IV_TEST_MIGRATE_ROOT, 'CafLens'));
  copyOldSettings(process.env.IV_TEST_MIGRATE_ROOT);
} else if (app.isPackaged) copyOldSettings(app.getPath('appData'));

// 이름이 썬뷰어(그 전에는 "이미지 뷰어")에서 CafLens 로 바뀌면서 설정 폴더도 %APPDATA%\CafLens 로 바뀜.
// 새 폴더에 설정이 아직 없으면 예전 폴더의 설정 · API 키(Local Storage)와 허용한 API 주소(api-hosts.json)를 복사 (예전 폴더는 그대로 둠)
function copyOldSettings(appData) {
  const fsSync = require('fs');
  const newDir = app.getPath('userData'), store = (d) => path.join(d, 'Local Storage');
  if (fsSync.existsSync(store(newDir))) return;
  const oldDir = ['썬뷰어', '이미지 뷰어'].map((n) => path.join(appData, n)).find((d) => d !== newDir && fsSync.existsSync(store(d)));
  if (!oldDir) return;
  try {
    fsSync.mkdirSync(newDir, { recursive: true });
    // LOCK 은 예전 앱이 켜져 있으면 잠겨 있고, 새로 만들어지므로 빼고 복사
    fsSync.cpSync(store(oldDir), store(newDir), { recursive: true, filter: (src) => path.basename(src) !== 'LOCK' });
    const hosts = path.join(oldDir, 'api-hosts.json');
    if (fsSync.existsSync(hosts)) fsSync.copyFileSync(hosts, path.join(newDir, 'api-hosts.json'));
  } catch (e) {
    console.warn('settings copy failed', e?.message);
    try { fsSync.rmSync(store(newDir), { recursive: true, force: true }); } catch {} // 반쯤 복사된 것은 지우고 다음 실행 때 다시
  }
}

/* ---------------- 접근 허용 폴더 ----------------
 * 화면(렌더러)은 사용자가 직접 고르거나 넘겨준 폴더 안의 파일만 다룰 수 있다.
 * (파일 선택 창 · 폴더 선택 창 · 실행 인자/더블 클릭 · 끌어 놓기) */
const allowedRoots = new Set();
const norm = (p) => path.resolve(p).toLowerCase();
function allowDir(dir) { if (dir) allowedRoots.add(norm(dir)); }
function allowPath(p, isDir) { allowDir(isDir ? p : path.dirname(p)); }
function isAllowed(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return false;
  const n = norm(p);
  for (const r of allowedRoots) {
    if (n === r || n.startsWith(r.endsWith(path.sep) ? r : r + path.sep)) return true;
  }
  return false;
}
function assertAllowed(p) {
  if (!isAllowed(p)) throw new Error('열어 둔 폴더 밖의 파일은 다룰 수 없습니다.');
}
async function allowIncoming(paths) {
  for (const p of paths) {
    try { const s = await fs.stat(p); allowPath(p, s.isDirectory()); } catch {}
  }
}

// 한 번에 하나만 실행: 두 번째 실행(탐색기 더블 클릭)은 기존 창으로 전달
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let rendererReady = false;
  const pendingPaths = []; // 화면이 준비되기 전에 들어온 열기 요청 (순서대로 모아 둠)
  pendingPaths.push(...pathsFromArgv(process.argv));

  app.on('second-instance', async (_e, argv) => {
    const paths = pathsFromArgv(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    if (!paths.length) return;
    await allowIncoming(paths);
    if (win && rendererReady) win.webContents.send('open-paths', paths);
    else pendingPaths.splice(0, pendingPaths.length, ...paths); // 가장 최근 요청만 의미 있음
  });

  app.whenReady().then(async () => {
    protocol.handle('app', async (req) => {
      const { pathname } = new URL(req.url);
      const rel = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.normalize(path.join(APP_DIR, rel));
      if (!file.startsWith(APP_DIR + path.sep)) return new Response('forbidden', { status: 403 });
      const res = await net.fetch(pathToFileURL(file).toString());
      // 업데이트 뒤에도 예전 화면 파일이 캐시에서 나오지 않도록
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'no-store');
      return new Response(res.body, { status: res.status, headers });
    });

    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 640,
      minHeight: 420,
      backgroundColor: '#0E0F11',
      title: 'CafLens',
      icon: path.join(APP_DIR, 'icons', 'icon-256.png'),
      show: false,
      // 제목 표시줄을 메뉴 막대(32px)와 합치고, Windows 창 버튼은 그대로 사용
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#0E0F11', symbolColor: '#C9CACF', height: 32 },
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    });
    win.once('ready-to-show', () => win.show());
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) e.preventDefault(); });
    // 화면 전체를 새로 부를 때만 (HEIC 변환용 숨은 프레임이 생길 때도 loading 이벤트가 와서, 그걸 쓰면 이후 열기 요청이 전달되지 않음)
    win.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) rendererReady = false; });
    win.on('closed', () => { win = null; });

    await allowIncoming(pendingPaths);
    ipcMain.handle('initial-paths', () => { rendererReady = true; return pendingPaths.splice(0); });
    win.loadURL('app://viewer/index.html');
    setupUpdater(() => win);
  });

  app.on('window-all-closed', () => app.quit());
}

function pathsFromArgv(argv) {
  // 패키지된 앱: [exe, ...인자], 개발 실행: [electron, '.', ...인자]
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return args.filter((a) => a && !a.startsWith('-') && path.isAbsolute(a));
}

/* ---------------- 파일 다루기 (렌더러 요청 — 허용 폴더 안에서만) ---------------- */
ipcMain.handle('read-file', async (_e, p) => {
  if (!isImage(p)) throw new Error('이미지 파일만 열 수 있습니다.');
  assertAllowed(p);
  const buf = await fs.readFile(p);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
});

ipcMain.handle('stat', async (_e, p) => {
  assertAllowed(p);
  const s = await fs.stat(p);
  return { isDir: s.isDirectory(), isFile: s.isFile(), size: s.size, mtime: s.mtimeMs };
});

// 폴더의 이미지 목록 (정렬용 날짜·크기 포함, 바로 가기(심볼릭 링크)도 포함)
ipcMain.handle('list-images', async (_e, dir) => {
  assertAllowed(dir);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = entries.filter((d) => (d.isFile() || d.isSymbolicLink()) && isImage(d.name));
  const out = await Promise.all(files.map(async (d) => {
    try {
      const s = await fs.stat(path.join(dir, d.name));
      return s.isFile() ? { name: d.name, size: s.size, mtime: s.mtimeMs } : null;
    } catch { return null; }
  }));
  return out.filter(Boolean);
});

// 끌어 놓은 파일 (preload 가 실제 파일에서만 경로를 얻어 보냄)
ipcMain.handle('allow-dropped', async (_e, paths) => {
  if (!Array.isArray(paths)) return;
  await allowIncoming(paths.filter((p) => typeof p === 'string' && path.isAbsolute(p)));
});

// 이미지 복사는 화면 쪽(navigator.clipboard)에서. 경로 복사의 예비 수단만 여기서
ipcMain.handle('copy-text', (_e, text) => { if (typeof text === 'string') clipboard.writeText(text); });
// Windows 11 은 앱 이름으로 CafLens 의 기본 앱 화면을 바로 열 수 있음 (안 되면 기본 앱 첫 화면)
ipcMain.handle('open-default-apps', () => shell.openExternal('ms-settings:defaultapps?registeredAppUser=CafLens')
  .catch(() => shell.openExternal('ms-settings:defaultapps')));

// 파일 연결 (처음 실행 · 환경설정)
let assoc = null;
const assocMod = () => (assoc ||= require('./assoc-main'));
ipcMain.handle('assoc-get', () => assocMod().getAssoc());
ipcMain.handle('assoc-set', (_e, list) => assocMod().setAssoc(list));
ipcMain.handle('open-releases', () => shell.openExternal(RELEASES_URL));

ipcMain.handle('pick-folder', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: '폴더 열기', properties: ['openDirectory'] });
  if (r.canceled) return null;
  allowDir(r.filePaths[0]);
  return r.filePaths[0];
});

ipcMain.handle('pick-files', async (e) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: '이미지 열기',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '이미지 파일', extensions: [...IMAGE_EXTS] }, { name: '모든 파일', extensions: ['*'] }],
  });
  if (r.canceled) return [];
  for (const p of r.filePaths) allowPath(p, false);
  return r.filePaths;
});

ipcMain.handle('trash', async (_e, p) => {
  if (!isImage(p)) throw new Error('이미지 파일만 삭제할 수 있습니다.');
  assertAllowed(p);
  await shell.trashItem(p);
});

// 번역본·누끼 저장: 같은 이름이 있으면 덮어쓰지 않고 "이름 (2).png" 처럼 새 이름으로
ipcMain.handle('write-file', async (_e, dir, name, data) => {
  if (typeof name !== 'string' || name !== path.basename(name) || !SAVE_EXTS.has(extOf(name))) {
    throw new Error('저장할 수 없는 파일 이름입니다.');
  }
  assertAllowed(dir);
  const ext = path.extname(name), stem = name.slice(0, -ext.length);
  for (let n = 1; n < 100; n++) {
    const finalName = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      await fs.writeFile(path.join(dir, finalName), Buffer.from(data), { flag: 'wx' });
      return finalName;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('같은 이름의 파일이 너무 많습니다.');
});

// 붙여넣은 이미지 저장: 사용자가 고른 곳에 씀 (같은 이름이면 저장 창이 덮어쓸지 물어봄)
ipcMain.handle('save-as', async (e, name, data) => {
  if (typeof name !== 'string' || name !== path.basename(name) || !SAVE_EXTS.has(extOf(name))) throw new Error('저장할 수 없는 파일 이름입니다.');
  const ext = extOf(name);
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { title: '이미지 저장', defaultPath: path.join(app.getPath('pictures'), name), filters: [{ name: ext.toUpperCase() + ' 이미지', extensions: [ext] }] });
  if (r.canceled || !r.filePath) return null;
  const file = extOf(r.filePath) === ext ? r.filePath : r.filePath + '.' + ext;
  await fs.writeFile(file, Buffer.from(data));
  allowPath(file, false);
  return file;
});
// 메뉴의 '이미지 붙여넣기': 화면에 Ctrl+V 와 같은 붙여넣기를 일으킴
ipcMain.handle('paste', (e) => e.sender.paste());

ipcMain.handle('show-in-folder', (_e, p) => { if (isAllowed(p)) shell.showItemInFolder(p); });

/* ---------------- AI API 중계 (api-relay.js) ---------------- */
let relayMod = null;
const relay = () => (relayMod ||= require('./api-relay'));
ipcMain.handle('api-allow', (e, url) => relay().allow(BrowserWindow.fromWebContents(e.sender), url));
ipcMain.handle('api-call', (_e, id, req) => relay().call(id, req));
ipcMain.on('api-cancel', (_e, id) => relayMod?.cancel(id));

ipcMain.handle('app-version', () => app.getVersion());

/* ---------------- 자동 업데이트 ---------------- */
// 업데이트 모듈은 시작이 끝난 뒤(또는 "업데이트 확인"을 누를 때) 불러와 시작을 가볍게
function setupUpdater(getWin) {
  // 흐름: 새 버전 확인 → 화면의 팝업에서 '업데이트'를 누르면 내려받기 → '지금 다시 시작'을 누르거나 앱을 닫을 때 적용
  let autoCheck = true; // 화면(환경설정)에서 알려 줌
  let stage = 'idle';   // 'idle' | 'downloading' | 'ready' — 받는 중이거나 다 받았으면 다시 확인하지 않음
  const testVersion = process.env.IV_TEST_UPDATER; // 개발 중 업데이트 흐름 시험용 가짜 현재 버전
  const enabled = app.isPackaged || !!testVersion;
  if (testVersion) app.setVersion(testVersion);
  const send = (type, info = {}) => getWin()?.webContents.send('update-status', { type, ...info });
  const infoOf = (i) => ({ version: i.version, notes: typeof i.releaseNotes === 'string' ? i.releaseNotes : '', size: i.files?.[0]?.size || 0 });

  let updater = null;
  function getUpdater() {
    if (updater) return updater;
    ({ autoUpdater: updater } = require('electron-updater'));
    if (testVersion) updater.forceDevUpdateConfig = true;
    if (!app.isPackaged && process.env.IV_TEST_UPDATE_CONFIG) updater.updateConfigPath = process.env.IV_TEST_UPDATE_CONFIG; // 개발 실행에서만: 시험용 업데이트 서버
    updater.autoDownload = false;                  // 팝업에서 눌러야 받음
    updater.autoInstallOnAppQuit = app.isPackaged; // 다 받은 뒤 '나중에'를 눌렀으면 앱을 닫을 때 적용
    updater.on('download-progress', (p) => send('progress', { percent: p.percent, transferred: p.transferred, total: p.total, speed: p.bytesPerSecond }));
    updater.on('error', (err) => console.warn('update error', err?.message)); // 화면에는 부른 쪽에서 알림
    return updater;
  }
  async function checkNow() {
    const r = await getUpdater().checkForUpdates();
    return r?.isUpdateAvailable ? infoOf(r.updateInfo) : null;
  }

  ipcMain.handle('set-auto-update', (_e, on) => { autoCheck = !!on; });
  // 환경설정 · 도움말 메뉴의 "업데이트 확인"
  ipcMain.handle('check-update', async () => {
    if (!enabled) return { status: 'dev', version: app.getVersion() };
    const info = await checkNow();
    return info ? { status: 'available', ...info } : { status: 'latest', version: app.getVersion() };
  });
  ipcMain.handle('download-update', async () => {
    if (stage !== 'idle') return;
    stage = 'downloading';
    try { await getUpdater().downloadUpdate(); stage = 'ready'; } catch (e) { stage = 'idle'; throw e; }
  });
  ipcMain.handle('install-update', () => {
    if (stage !== 'ready') return;
    if (!app.isPackaged) { send('test-install'); return; } // 개발 실행에서는 설치파일을 실행하지 않음
    getUpdater().quitAndInstall(true, true);
  });
  if (!enabled) return;
  const check = async () => {
    if (!autoCheck || stage !== 'idle') return;
    try { const info = await checkNow(); if (info && stage === 'idle') send('available', info); }
    catch (err) { console.warn('update check failed', err?.message); }
  };
  setTimeout(check, 8000);
  setInterval(check, 6 * 60 * 60 * 1000);
}
