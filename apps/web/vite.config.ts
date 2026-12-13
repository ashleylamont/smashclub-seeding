import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: process.env.NEMESIS_SOURCE_MAPS === '1' ? 'hidden' : false,
  },
  server: {
    port: Number(process.env.DEV_WEB_PORT ?? 5173),
    strictPort: true,
    watch: { ignored: ['**/test-results/**', '**/ui-test-results/**', '**/playwright-report/**'] },
    proxy: {
      '/monitoring.json': `http://127.0.0.1:${process.env.PORT ?? 3000}`,
      '/api': {
        target: `http://127.0.0.1:${process.env.PORT ?? 3000}`,
        changeOrigin: false,
      },
    },
  },
});
