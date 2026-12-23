import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Versão do build: vai para o código (import.meta.env.VITE_APP_VERSION) e para /version.json.
// A página aberta compara as duas para oferecer "Atualizar app" (ver src/appUpdate.js).
function appVersion() {
  const version = new Date().toISOString();
  return {
    name: 'app-version',
    config: () => ({ define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(version) } }),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version }) })
    }
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), appVersion()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true
      }
    }
  }
})
