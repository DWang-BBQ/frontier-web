import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type ProxyOptions } from 'vite'

const localBridge: ProxyOptions = {
  target: 'http://127.0.0.1:8765',
  // Keep Host and Origin paired for the bridge's same-origin checks.
  changeOrigin: false,
  bypass(req) {
    // Never expose the local agent to a LAN client, even with vite --host.
    const peer = req.socket.remoteAddress
    if (peer !== '127.0.0.1' && peer !== '::1' && peer !== '::ffff:127.0.0.1') return false
  },
}

const proxy = {
  '^/api/(?:sdd|reviews|graphify|fvtool|dts|dt)(?:[/?]|$)': localBridge,
}

// https://vite.dev/config/
export default defineConfig({
  devtools: false,
  cacheDir: process.env.VITE_DT_CACHE_DIR ?? 'node_modules/.vite',
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/review.local.json', '**/.review/**', '**/.sdd/**', '**/.graphify/**', '**/.dt/**', '**/.fvtool/**', '**/.venv/**'] },
    proxy,
  },
  preview: { proxy },
  plugins: [react(), tailwindcss()],
})
