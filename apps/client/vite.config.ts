// Builds the progressive web app (P2-14). In development, Vite serves the client and passes the API, sign-in
// and the game WebSocket through to the live server, so all share one origin as they will when deployed.

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = process.env.OFF_BOOK_SERVER ?? 'http://127.0.0.1:8080';

// Cross-origin isolated, as the server sends every file, so the engine's threads work in development too.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export default defineConfig({
  plugins: [react()],
  server: {
    headers: isolation,
    proxy: {
      '/api': server,
      '/auth': server,
      '/play': { target: server, ws: true },
    },
  },
  preview: { headers: isolation },
  build: { sourcemap: true },
});
