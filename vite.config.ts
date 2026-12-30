import { defineConfig } from 'vite';

// Relative base: the build runs from any folder on any static host.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  worker: { format: 'es' },
});
