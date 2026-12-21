import { Router } from 'express';
import { login, requireAuth, signup } from '../services/authService.js';

const router = Router();

router.post('/signup', async (req, res, next) => {
  try {
    const result = await signup(req.body || {});
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const result = await login(req.body || {});
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
