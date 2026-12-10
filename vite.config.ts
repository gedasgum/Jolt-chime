import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwindcss()],
  optimizeDeps: {
    exclude: ['jolt-physics'],
  },
  server: {
    port: 5173,
  },
});
