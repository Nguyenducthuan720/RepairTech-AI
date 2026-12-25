import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:5180' },
      '/images': { target: 'http://127.0.0.1:5180' },
      '/socket.io': { target: 'ws://127.0.0.1:5180', ws: true },
    },
  },
})
