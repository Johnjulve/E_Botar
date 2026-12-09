import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  // Load environment variables from repo root (E_Botar/.env)
  envDir: '..',
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    // PROXY CONFIGURATION - DEVELOPMENT ONLY
    // This proxy only works in dev mode (npm run dev)
    // Production builds ignore this and use VITE_API_BASE_URL env variable
    // See: src/services/api.js for production API URL handling
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-ui': ['bootstrap', 'react-bootstrap'],
          'vendor-http': ['axios', 'jwt-decode'],
        },
      },
    },
  },
})
