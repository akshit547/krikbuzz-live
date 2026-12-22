import http from 'node:http';
import { config } from './config.js';
import { db } from './db/index.js';
import { pubsub } from './hub/pubsub.js';
import { wsHub } from './hub/wsHub.js';
import { ensureAdminSeeded } from './services/authService.js';
import { initPushService } from './services/pushService.js';
import { simulator } from './services/simulator.js';
import { createApp } from './app.js';

async function start() {
  await db.init();
  await ensureAdminSeeded();
  await simulator.ensureDemoMatch();
  initPushService();
  await pubsub.init();

  const app = createApp();
  const server = http.createServer(app);
  wsHub.attach(server);

  server.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[krikbuzz] ${config.instanceId} listening on http://localhost:${config.port} (db=${db.dialect}, pubsub=${pubsub.mode}, ai=${config.geminiApiKey ? config.geminiModel : 'fallback'})`
    );
    simulator.start();
  });

  const shutdown = async () => {
    console.log('[krikbuzz] Shutting down gracefully...');
    simulator.stop();
    await wsHub.close();
    await pubsub.close();
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  console.error('[krikbuzz] Fatal startup error:', err);
  process.exit(1);
});
