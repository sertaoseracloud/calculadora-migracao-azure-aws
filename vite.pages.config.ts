import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Pacote da API do navegador para o site estático (npm run build:pages).
const shim = (f: string) => fileURLToPath(new URL(`./src/browser/shims/${f}`, import.meta.url));
const node = shim('node.ts');

export default defineConfig({
  resolve: {
    alias: {
      '@nestjs/common': shim('nestjs-common.ts'),
      'node:crypto': node,
      'node:path': node,
      'node:fs/promises': node,
      'node:zlib': node,
    },
  },
  define: { 'process.env.DATA_DIR': 'undefined', 'process.cwd': '(() => "")' },
  build: {
    outDir: 'site/js',
    emptyOutDir: false,
    lib: { entry: 'src/browser/static-api.ts', formats: ['es'], fileName: () => 'static-api.js' },
  },
});
