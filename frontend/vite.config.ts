import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config' // same as Vite's defineConfig, plus a `test` section

// https://vite.dev/config/
export default defineConfig({
  // `react()` lets Vite understand .tsx files. `tailwindcss()` turns our
  // Tailwind class names (like "rounded-2xl") into real CSS.
  plugins: [react(), tailwindcss()],
  server: {
    // Fixed port so the backend's CORS setting (FRONTEND_ORIGIN) always matches.
    // strictPort = fail loudly if 5173 is busy, instead of silently moving to 5174
    // (which the backend would then block).
    port: 5173,
    strictPort: true,
  },
  test: {
    // jsdom = a pretend browser inside Node, so tests can "open" our pages.
    environment: 'jsdom',
  },
})
