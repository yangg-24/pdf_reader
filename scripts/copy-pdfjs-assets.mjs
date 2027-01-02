#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

// Chép worker, cmaps và standard_fonts của pdfjs-dist bản legacy vào thư mục tĩnh (mặc định: public/)
const targetDir = path.resolve(process.cwd(), process.argv[2] || 'public');

function findPdfjsRoot(startDir) {
  let dir = startDir;
  while (true) {
    const candidate = path.join(dir, 'node_modules', 'pdfjs-dist');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

const pdfjsRoot = findPdfjsRoot(process.cwd());
if (!pdfjsRoot) {
  console.error('Không tìm thấy node_modules/pdfjs-dist.');
  process.exit(1);
}

const workerSrc = path.join(pdfjsRoot, 'legacy', 'build', 'pdf.worker.min.mjs');
const cmapsSrc = path.join(pdfjsRoot, 'cmaps');
const fontsSrc = path.join(pdfjsRoot, 'standard_fonts');

fs.mkdirSync(targetDir, { recursive: true });
fs.copyFileSync(workerSrc, path.join(targetDir, 'pdf.worker.min.mjs'));
fs.cpSync(cmapsSrc, path.join(targetDir, 'cmaps'), { recursive: true });
fs.cpSync(fontsSrc, path.join(targetDir, 'standard_fonts'), { recursive: true });

console.log(`Đã chép pdf.worker.min.mjs, cmaps/ và standard_fonts/ vào: ${targetDir}`);
