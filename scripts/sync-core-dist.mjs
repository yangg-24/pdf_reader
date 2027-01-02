import fs from 'node:fs';
import path from 'node:path';

// Chép dist-lib/ và script chép asset vào src/core/ để đóng gói npm pack sạch dependency
const root = process.cwd();
const srcDist = path.join(root, 'dist-lib');
const destDist = path.join(root, 'src', 'core', 'dist-lib');
const srcCopyScript = path.join(root, 'scripts', 'copy-pdfjs-assets.mjs');
const destCopyScript = path.join(root, 'src', 'core', 'copy-pdfjs-assets.mjs');

fs.rmSync(destDist, { recursive: true, force: true });
fs.cpSync(srcDist, destDist, { recursive: true });
fs.copyFileSync(srcCopyScript, destCopyScript);
console.log('Đã đồng bộ dist-lib/ và copy-pdfjs-assets.mjs vào src/core/.');
