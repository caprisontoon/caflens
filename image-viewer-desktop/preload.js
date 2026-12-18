// 화면(렌더러)에 window.desktop 으로 필요한 기능만 열어 줌
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  sep: process.platform === 'win32' ? '\\' : '/',
  initialPaths: () => ipcRenderer.invoke('initial-paths'),
  onOpenPaths: (cb) => ipcRenderer.on('open-paths', (_e, paths) => cb(paths)),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  stat: (p) => ipcRenderer.invoke('stat', p),
  listImages: (dir) => ipcRenderer.invoke('list-images', dir),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  trash: (p) => ipcRenderer.invoke('trash', p),
  writeFile: (dir, name, data) => ipcRenderer.invoke('write-file', dir, name, data),
  saveAs: (name, data) => ipcRenderer.invoke('save-as', name, data),
  paste: () => ipcRenderer.invoke('paste'),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  // 끌어 놓은 실제 파일의 경로만 얻어 본체에 허용을 요청 (스크립트로 만든 File 에는 경로가 없음)
  droppedPaths: async (files) => {
    const paths = Array.from(files || []).map((f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean);
    if (paths.length) await ipcRenderer.invoke('allow-dropped', paths);
    return paths;
  },
  appVersion: () => ipcRenderer.invoke('app-version'),
  // AI API 중계: 새 주소 허용(확인 창) · 호출 · 취소
  apiAllow: (url) => ipcRenderer.invoke('api-allow', url),
  apiCall: (id, req) => ipcRenderer.invoke('api-call', id, req),
  apiCancel: (id) => ipcRenderer.send('api-cancel', id),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (_e, s) => cb(s)),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  setAutoUpdate: (on) => ipcRenderer.invoke('set-auto-update', on),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  openDefaultApps: () => ipcRenderer.invoke('open-default-apps'),
  assocGet: () => ipcRenderer.invoke('assoc-get'),
  assocSet: (exts) => ipcRenderer.invoke('assoc-set', exts),
  openReleases: () => ipcRenderer.invoke('open-releases'),
});
