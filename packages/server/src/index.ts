import { config } from './config.js';
import { createApp } from './app.js';
import { outbox } from './outbox.js';

const { gameServer } = createApp();
await outbox.start();
await gameServer.listen(config.port);
console.log(`Living Room Live server on :${config.port}${config.devAuth ? ' (DEV_AUTH on: unsigned dev tokens accepted)' : ''}${config.launcher.apiUrl ? '' : ' (no launcher: results stay on disk)'}`);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, async () => {
    outbox.stop();
    await gameServer.gracefullyShutdown(false).catch(() => {});
    process.exit(0);
  });
}
