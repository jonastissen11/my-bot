import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // noVNC nutzt Top-Level-await, das braucht ein modernes Ziel.
  build: {
    target: 'esnext',
    // Bibliotheken (React, Markdown …) in eine eigene Datei: Sie ändern sich selten und bleiben nach einem Update
    // von My Bot im Speicher des Browsers, nur der eigene Code wird neu geladen.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|react-markdown|remark-|micromark|mdast-|unist-|hast-|vfile|unified|bail|trough|devlop|property-information|space-separated|comma-separated|decode-named|character-|ccount|markdown-table|zwitch|longest-streak|estree-|style-to|inline-style|html-url|trim-lines|is-plain|extend)/ }] } } },
  },
  esbuild: { target: 'esnext' },
  optimizeDeps: { esbuildOptions: { target: 'esnext' } },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:3001', ws: true } },
  },
})
