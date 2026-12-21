import { Router } from 'express';
import { db } from '../db/index.js';
import { pubsub } from '../hub/pubsub.js';
import { wsHub } from '../hub/wsHub.js';
import { getAiStatus } from '../services/aiService.js';
import { simulator } from '../services/simulator.js';

const router = Router();
const startedAt = Date.now();

router.get('/', (_req, res) => {
  res.json({
    status: 'ok',
    db: db.dialect,
    pubsub: pubsub.getStatus(),
    ws: wsHub.getStats(),
    ai: getAiStatus(),
    simulator: simulator.getState(),
    uptimeMs: Date.now() - startedAt,
  });
});

export default router;
