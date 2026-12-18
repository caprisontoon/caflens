// 브랜드 자료(../brand, CafLens)와 디자인 패키지(../design)의 아이콘 · 설치 마법사 그림을 빌드 위치로 복사
//  - build/icon.ico            ← brand/icons/app/app-icon.ico    (exe·작업표시줄·바로 가기)
//  - build/file-icon.ico       ← brand/icons/app/app-icon.ico    (탐색기 이미지 파일 아이콘도 CafLens 아이콘, 1.0.21~)
//  - build/installerSidebar.bmp, uninstallerSidebar.bmp ← brand/installer/wizard-164x314.bmp
//  - build/installerHeader.bmp ← brand/installer/header-150x57.bmp
//  - app/icons/icon-256.png    ← 창 아이콘
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const brand = path.join(root, '..', 'brand');
const buildDir = path.join(root, 'build');
const appIcons = path.join(root, 'app', 'icons');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(appIcons, { recursive: true });

const copy = (dir, from, to) => fs.copyFileSync(path.join(dir, from), to);
copy(brand, 'icons/app/app-icon.ico', path.join(buildDir, 'icon.ico'));
copy(brand, 'icons/app/app-icon.ico', path.join(buildDir, 'file-icon.ico'));
copy(brand, 'installer/wizard-164x314.bmp', path.join(buildDir, 'installerSidebar.bmp'));
copy(brand, 'installer/wizard-164x314.bmp', path.join(buildDir, 'uninstallerSidebar.bmp'));
copy(brand, 'installer/header-150x57.bmp', path.join(buildDir, 'installerHeader.bmp'));
copy(brand, 'icons/app/app-icon-256.png', path.join(appIcons, 'icon-256.png'));
copy(brand, 'icons/app/app-icon-512.png', path.join(buildDir, 'icon.png'));
console.log('icons copied from brand/');
