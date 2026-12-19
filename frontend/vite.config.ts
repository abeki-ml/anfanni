import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config' // same as Vite's defineConfig, plus a `test` section

// https://vite.dev/config/
export default defineConfig({
  // `react()` lets Vite understand .tsx files. `tailwindcss()` turns our
  // Tailwind class names (like "rounded-2xl") into real CSS.
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // React and the router almost never change, so they get their own file: the browser keeps it between visits
        // and only re-downloads our own (small) code after an update. The login library and the lesson Markdown reader
        // are loaded on demand (see lib/supabase.ts and the lazy pages), so they are separate files automatically.
        codeSplitting: {
          groups: [{ name: 'vendor', test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/ }],
        },
      },
    },
  },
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
    setupFiles: ['./src/test-setup.ts'],
    exclude: ['node_modules/**', 'dist/**', 'e2e/**'], // the browser tests in e2e/ are run by Playwright, not Vitest
  },
})
