import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

// TUFFKIT_OUT lets several builds live side by side (agents and scripts checking their own work).
const out = resolve(import.meta.dirname, process.env['TUFFKIT_OUT'] ?? 'out');

export default defineConfig({
  main: { build: { outDir: resolve(out, 'main') } },
  preload: {
    // Sandboxed preload scripts can't be ES modules, so the preload is built as CommonJS.
    build: {
      outDir: resolve(out, 'preload'),
      rolldownOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/ui'),
    build: {
      outDir: resolve(out, 'renderer'),
      rolldownOptions: {
        input: resolve(import.meta.dirname, 'src/ui/index.html'),
      },
    },
  },
});
