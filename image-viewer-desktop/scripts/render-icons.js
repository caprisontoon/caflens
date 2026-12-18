// 디자인 SVG → 탐색기 파일 아이콘(ICO·PNG)과 설치 마법사 그림(BMP) 만들기
// 실행: node_modules\electron\dist\electron.exe scripts/render-icons.js
//  - design/icons/file/file-icon.svg (32px 이상), file-icon-16.svg (16·24px) → file-icon-*.png, file-icon.ico
//  - design/installer/wizard-164x314.svg → wizard-164x314.bmp (24비트)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const design = path.join(__dirname, '..', '..', 'design');
const fileDir = path.join(design, 'icons', 'file');

// 숨은 창의 캔버스에 SVG 를 그려 RGBA 픽셀을 받음
async function rasterize(win, svgPath, w, h) {
  const svg = fs.readFileSync(svgPath, 'utf8');
  const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  const rgba = await win.webContents.executeJavaScript(`(async () => {
    const im = new Image(); im.src = ${JSON.stringify(url)}; await im.decode();
    const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, ${w}, ${h});
    const png = c.toDataURL('image/png');
    return { png, data: Array.from(g.getImageData(0, 0, ${w}, ${h}).data) };
  })()`);
  return { png: Buffer.from(rgba.png.split(',')[1], 'base64'), data: Uint8Array.from(rgba.data) };
}

function ico(images) { // [{ size, png }]
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const o = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, o); head.writeUInt8(size >= 256 ? 0 : size, o + 1);
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(png.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.png)]);
}

function bmp24(w, h, rgba) {
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size);
  b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) {
    let o = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      b[o++] = rgba[i + 2]; b[o++] = rgba[i + 1]; b[o++] = rgba[i];
    }
  }
  return b;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const images = [];
  for (const size of [16, 24, 32, 48, 64, 128, 256]) {
    const src = path.join(fileDir, size <= 24 ? 'file-icon-16.svg' : 'file-icon.svg');
    const { png } = await rasterize(win, src, size, size);
    fs.writeFileSync(path.join(fileDir, `file-icon-${size}.png`), png);
    images.push({ size, png });
  }
  fs.writeFileSync(path.join(fileDir, 'file-icon.ico'), ico(images));
  const wiz = await rasterize(win, path.join(design, 'installer', 'wizard-164x314.svg'), 164, 314);
  fs.writeFileSync(path.join(design, 'installer', 'wizard-164x314.bmp'), bmp24(164, 314, wiz.data));
  fs.writeFileSync(path.join(design, 'installer', 'wizard-164x314.png'), wiz.png); // 확인용
  console.log('rendered: file-icon.ico (7 sizes), wizard-164x314.bmp');
  app.quit();
});
