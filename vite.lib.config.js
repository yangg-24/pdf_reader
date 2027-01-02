import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  publicDir: false,
  build: {
    outDir: path.resolve(__dirname, 'dist-lib'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(__dirname, 'src/core/index.js'),
      formats: ['es'],
      fileName: () => 'index.js',
      cssFileName: 'reader',
    },
    rolldownOptions: {
      external: [/^pdfjs-dist\/legacy\/build\//, 'page-flip', 'exceljs'],
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith('.css'))) {
            return 'reader.css';
          }
          return 'assets/[name][extname]';
        },
      },
    },
  },
});
