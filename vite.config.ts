import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = `http://127.0.0.1:${process.env.VITE_API_PORT || '4180'}`;

// O servidor só aceita POST/PUT/DELETE cuja origem seja o próprio endereço dele (trava contra
// CSRF em server/auth-security.mjs). Pelo Vite a página está em localhost:5175 e a API em
// 127.0.0.1:4180, então todo POST do painel em desenvolvimento era barrado. O proxy troca a
// origem pela da API, mas só quando ela é a do próprio Vite: página de outro site continua barrada.
const proxyDaApi = {
  target: apiTarget,
  changeOrigin: true,
  configure: (proxy: any) => {
    proxy.on('proxyReq', (proxyReq: any, req: any) => {
      const origem = req.headers.origin;
      const host = req.headers.host;
      if (origem && host && (origem === `http://${host}` || origem === `https://${host}`)) {
        proxyReq.setHeader('origin', apiTarget);
      }
    });
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    proxy: {
      '/api': proxyDaApi,
      '/mcp': proxyDaApi,
      // Página pública do cliente (aprovar, aceitar, dar nota): quem serve é o servidor do ZapFlow.
      '/c/': proxyDaApi,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
