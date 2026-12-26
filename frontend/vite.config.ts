import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  // APP_ORIGIN (repository .env) is the site's public address, e.g. a tunnel; the dev
  // server answers on that host too
  const origin = loadEnv(mode, '..', 'APP_').APP_ORIGIN
  const allowedHosts = origin ? [new URL(origin).hostname] : []
  return {
    plugins: [react(), tailwind()],
    // the API (cmd/api) on its local address; the live stream is server-sent events
    server: { allowedHosts, proxy: { '/api': { target: `http://127.0.0.1:${process.env.VITE_REPLAY ? 8081 : 8080}`, changeOrigin: false } } },
  }
})
