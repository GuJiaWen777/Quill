import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import tailwind from 'tailwindcss'
import autoprefixer from 'autoprefixer'
import design from '../tailwind.config.js'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@shared': resolve('../src/shared') },
    dedupe: ['react', 'react-dom']
  },
  css: {
    postcss: {
      plugins: [
        tailwind({ ...design, content: ['../src/renderer/src/**/*.{ts,tsx}', './index.html'] }),
        autoprefixer()
      ]
    }
  },
  build: { target: 'es2022' }
})
