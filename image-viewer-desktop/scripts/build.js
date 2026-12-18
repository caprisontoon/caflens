// 설치파일 빌드. 프로젝트 경로가 길면(NSIS 는 260자 넘는 경로를 못 읽음) 짧은 임시 폴더로 복사해서 빌드하고 결과만 가져온다.
// 사용: node scripts/build.js [electron-builder 인자...]
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const builderCli = (dir) => path.join(dir, 'node_modules', 'electron-builder', 'cli.js');

function run(cwd) {
  const r = spawnSync(process.execPath, [builderCli(cwd), '--win', 'nsis', '--x64', ...args], { cwd, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}

if (root.length < 80) {
  run(root);
} else {
  const short = path.join(os.tmpdir(), 'image-viewer-build');
  console.log(`경로가 길어 ${short} 에서 빌드합니다`);
  const rc = spawnSync('robocopy', [root, short, '/MIR', '/XD', path.join(root, 'dist'), '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { stdio: 'inherit' });
  if (rc.status >= 8) { console.error('복사 실패', rc.status); process.exit(1); }
  fs.rmSync(path.join(short, 'dist'), { recursive: true, force: true });
  run(short);
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  for (const f of fs.readdirSync(path.join(short, 'dist'))) {
    const src = path.join(short, 'dist', f);
    if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(root, 'dist', f));
  }
  console.log('결과물을 dist/ 로 복사했습니다');
}
