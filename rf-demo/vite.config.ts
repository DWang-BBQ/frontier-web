import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  devtools: false,
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/review.local.json', '**/.review/**', '**/.sdd/**', '**/.venv/**'] },
  },
  plugins: [react(), tailwindcss()],
})
