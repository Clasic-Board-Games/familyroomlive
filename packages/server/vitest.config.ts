import { defineConfig } from 'vitest/config';
// Colyseus talks to process.send() when it thinks it runs under pm2, which clashes with forked test workers.
export default defineConfig({ test: { pool: 'threads' } });
