import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, resolve('server'), ['PORT', 'PUBLIC_ORIGIN'])
  const publicOrigin = process.env.PUBLIC_ORIGIN?.trim() || process.env.RENDER_EXTERNAL_URL?.trim()
    || env.PUBLIC_ORIGIN || 'http://127.0.0.1:5173'
  const origin = new URL(publicOrigin)
  const target = `http://127.0.0.1:${env.PORT || 3001}`

  if (mode === 'lan' && (origin.protocol !== 'http:' || !origin.port || origin.origin !== origin.href.slice(0, -1))) {
    throw new Error('PUBLIC_ORIGIN must be an HTTP origin with an explicit development port')
  }

  return {
    define: { 'import.meta.env.VITE_SHARE_ORIGIN': JSON.stringify(origin.origin) },
    server: {
      ...(mode === 'lan' && { host: origin.hostname, port: Number(origin.port), strictPort: true }),
      proxy: {
        '/api': { target },
        '/socket.io': { target, ws: true },
      },
    },
  }
})
