import { Router } from 'express';
import { optionalAuth } from '../services/authService.js';
import { getVapidPublicKey, removeSubscription, saveSubscription } from '../services/pushService.js';

const router = Router();

router.get('/vapid-public-key', (_req, res) => {
  res.json(getVapidPublicKey());
});

router.post('/subscribe', optionalAuth, async (req, res, next) => {
  try {
    const result = await saveSubscription(req.body?.subscription || req.body, req.user?.id || null);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.delete('/unsubscribe', async (req, res, next) => {
  try {
    const result = await removeSubscription(req.body?.endpoint);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
