import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'www',
    emptyOutDir: true,
    target: 'es2019',
    assetsInlineLimit: 0,
  },
  server: {
    host: true,
    port: 5173,
  },
});
