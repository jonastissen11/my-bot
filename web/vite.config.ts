import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // noVNC nutzt Top-Level-await, das braucht ein modernes Ziel.
  build: { target: 'esnext' },
  esbuild: { target: 'esnext' },
  optimizeDeps: { esbuildOptions: { target: 'esnext' } },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:3001', ws: true } },
  },
})
