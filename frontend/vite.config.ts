import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const backendHttp = 'http:' + '//127.0.0.1:8000'
const backendWs = 'ws:' + '//127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': { target: backendHttp, changeOrigin: true },
      '/ws': { target: backendWs, ws: true },
    },
  },
})
