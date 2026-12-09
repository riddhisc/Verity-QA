import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The built interface goes to ../web-dist, where the Node server finds it.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: '../web-dist', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5173,
    // npm run dev:ui: the page comes from Vite, everything else from the running Verity-QA server.
    proxy: { '/api': 'http://localhost:3000', '/auth': 'http://localhost:3000', '/health': 'http://localhost:3000' },
  },
});
