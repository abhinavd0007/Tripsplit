import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    // The Firebase SDK alone is ~700 kB; that is the floor for this stack,
    // so the default 500 kB warning is noise rather than a signal.
    chunkSizeWarningLimit: 800,
    // Firebase, Leaflet and React change on completely different schedules.
    // Splitting them keeps the app chunk small and lets the big vendor
    // bundles stay in the browser cache across deploys.
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          leaflet: ['leaflet'],
        },
      },
    },
  },
})