// 화면 원본(../image-viewer)을 데스크톱 앱(app/)으로 복사
//  + TIFF·HEIC 변환기를 vendor/ 로 (앱에 포함 — 인터넷 없이 동작, 처음 쓸 때만 불러옴)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, '..', 'image-viewer');
const out = path.join(root, 'app');
const nm = path.join(root, 'node_modules');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'icons'), { recursive: true });
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });

for (const f of ['tokens.css', 'style.css', 'app.js', 'langs.js', 'heic.html', 'heic-frame.js']) {
  fs.copyFileSync(path.join(src, f), path.join(out, f));
}
fs.cpSync(path.join(src, 'ai'), path.join(out, 'ai'), { recursive: true });
for (const f of ['app-icon.svg', 'app-icon-small.svg', 'caflens-wordmark.svg']) {
  fs.copyFileSync(path.join(src, 'icons', f), path.join(out, 'icons', f));
}
for (const [from, to] of [
  ['utif/UTIF.js', 'UTIF.js'],
  ['pako/dist/pako_inflate.min.js', 'pako_inflate.min.js'],
  ['heic2any/dist/heic2any.min.js', 'heic2any.min.js'],
]) {
  fs.copyFileSync(path.join(nm, from), path.join(out, 'vendor', to));
}

// 공식 Anthropic SDK 를 파일 하나로 묶음 (실행할 때 외부에서 코드를 받지 않게)
require('esbuild').buildSync({
  stdin: { contents: "export { default } from '@anthropic-ai/sdk';", resolveDir: root },
  bundle: true, format: 'esm', platform: 'browser', target: 'chrome130', minify: true, legalComments: 'inline', outfile: path.join(out, 'vendor', 'anthropic.js'),
});

// 첫 화면부터 데스크톱 배치로 + 붙어 있는 AI API 서버만 네트워크 허용(CSP)
const { PROVIDERS } = require(path.join(src, 'ai', 'providers.js'));
const hosts = [...new Set(PROVIDERS.flatMap((p) => p.hosts || []))];
const relayHosts = [...new Set(PROVIDERS.flatMap((p) => p.relayHosts || []))];
if ([...hosts, ...relayHosts].some((h) => !/^https:\/\/[\w.-]+$/.test(h))) throw new Error('providers.js 의 hosts 는 https://주소 형식이어야 합니다: ' + hosts.join(' '));
fs.writeFileSync(path.join(out, 'ai', 'hosts.json'), JSON.stringify(relayHosts)); // 본체(api-relay.js)가 대신 불러도 되는 서버
let html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
if (!html.includes('__AI_HOSTS__')) throw new Error('index.html 에 __AI_HOSTS__ 자리가 없습니다.');
html = html.replace(' __AI_HOSTS__', hosts.map((h) => ' ' + h).join(''));
html = html.replace('<html lang="ko">', '<html lang="ko" class="desktop">');
fs.writeFileSync(path.join(out, 'index.html'), html);

console.log('app files copied to app/');
