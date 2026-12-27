import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { host: '127.0.0.1', watch: { ignored: ['**/artifacts/**', '**/resources/godot-bin/**', '**/release/**'] } },
  build: {
    manifest: true,
    rollupOptions: { output: {
      onlyExplicitManualChunks: true,
      manualChunks(id) {
        if (id.includes('/node_modules/pinyin-pro/')) return 'text-pinyin';
        if (id.includes('/node_modules/@xyflow/')) return 'graph-canvas';
        if (id.includes('/node_modules/@esotericsoftware/')) return 'spine-runtime';
      },
    } },
  },
});
