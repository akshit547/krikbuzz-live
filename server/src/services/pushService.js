import webpush from 'web-push';
import { config } from '../config.js';
import { db } from '../db/index.js';

/**
 * Bonus: Web Push notifications for wickets using VAPID keys.
 * Uses env VAPID keys in production, or auto-generates ephemeral keys for local dev.
 */
let publicKey = config.vapidPublicKey;
let privateKey = config.vapidPrivateKey;
let ready = false;

export function initPushService() {
  try {
    if (!publicKey || !privateKey) {
      const keys = webpush.generateVAPIDKeys();
      publicKey = keys.publicKey;
      privateKey = keys.privateKey;
    }
    webpush.setVapidDetails(config.vapidSubject, publicKey, privateKey);
    ready = true;
  } catch (err) {
    console.warn('[push] Web Push disabled:', err.message);
    ready = false;
  }
}

export function getVapidPublicKey() {
  return { publicKey, enabled: ready };
}

export async function saveSubscription(subscription, userId = null) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    const err = new Error('Invalid push subscription payload.');
    err.status = 400;
    throw err;
  }
  const now = new Date().toISOString();
  const keysJson = JSON.stringify(subscription.keys);

  if (db.dialect === 'postgres') {
    await db.run(
      `INSERT INTO push_subscriptions (endpoint, user_id, keys_json, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, keys_json = EXCLUDED.keys_json`,
      [subscription.endpoint, userId, keysJson, now]
    );
  } else {
    await db.run(
      `INSERT INTO push_subscriptions (endpoint, user_id, keys_json, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, keys_json = excluded.keys_json`,
      [subscription.endpoint, userId, keysJson, now]
    );
  }
  return { ok: true };
}

export async function removeSubscription(endpoint) {
  if (!endpoint) return { ok: true };
  await db.run('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  return { ok: true };
}

/**
 * Fire-and-forget wicket notification fan-out (never blocks live ball broadcast).
 */
export async function notifyWicket(ball, scoreboard) {
  if (!ready) return;
  try {
    const rows = await db.query('SELECT endpoint, keys_json FROM push_subscriptions');
    if (rows.length === 0) return;

    const payload = JSON.stringify({
      title: `WICKET! ${scoreboard.battingCode} ${scoreboard.runs}/${scoreboard.wickets}`,
      body: `${ball.dismissalBatter || ball.batter} out (${ball.wicketType || 'out'}) b ${ball.bowler} · ${scoreboard.overs} ov`,
      tag: `wicket-${ball.matchId}-${ball.seq}`,
      url: '/',
      seq: ball.seq,
    });

    await Promise.allSettled(
      rows.map(async (row) => {
        try {
          const keys = JSON.parse(row.keys_json);
          await webpush.sendNotification({ endpoint: row.endpoint, keys }, payload);
        } catch (err) {
          if (err.statusCode === 404 || err.statusCode === 410) {
            await db.run('DELETE FROM push_subscriptions WHERE endpoint = $1', [row.endpoint]);
          }
        }
      })
    );
  } catch (err) {
    console.warn('[push] notifyWicket error:', err.message);
  }
}
