import { defineConfig } from 'vite';

// VITE_BASE sets the path the client is served from, e.g. /play/living-room-live/ behind the launcher.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  server: { port: 5173, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
