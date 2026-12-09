import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    exclude: ['jolt-physics'],
  },
  server: {
    port: 5173,
  },
});
