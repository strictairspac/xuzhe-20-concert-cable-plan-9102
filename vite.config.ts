import { defineConfig } from 'vite'
import framework from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [framework()],
  server: { port: 18819, host: '127.0.0.1' },
  preview: { port: 18819, host: '127.0.0.1' },
})
