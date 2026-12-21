import crypto from 'node:crypto';
import express from 'express';
import { config, ECONOMY, CASES, MULTIPLIERS } from './config.js';
import { pool, tx } from './db.js';
import { verifyInitData, isSubscribed, rateLimit } from './auth.js';
import { createInvoiceLink, notifyAdminNewWithdrawal } from './bot.js';

export const api = express.Router();
api.use(express.json({ limit: '64kb' }));

// --- middleware: аутентификация по initData + обязательная подписка ---
api.use(async (req, res, next) => {
  const user = verifyInitData(req.get('X-Init-Data') || '');
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  req.tgUser = user;
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (id, username, first_name)
       VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, first_name = EXCLUDED.first_name
       RETURNING id, balance, age_ok, sub_bonus, last_open_at, created_at`,
      [user.id, user.username || null, user.first_name || null]
    );
    req.dbUser = rows[0];
  } catch (e) {
    return next(e);
  }
  next();
});

// --- отдельный middleware: требует подписку (для игровых действий) ---
async function requireSub(req, res, next) {
  if (!req.dbUser.age_ok) return res.status(403).json({ error: 'age_required' });
  next();
}

// Публичная информация о пользователе (подписка не обязательна — нужен статус для экрана)
api.get('/me', async (req, res, next) => {
  try {
    const sub = await isSubscribed(req.app.get('bot'), req.tgUser.id);
    // Автовыдача бонуса за подписку при первой успешной проверке
    let bonus = 0;
    if (sub && !req.dbUser.sub_bonus) {
      const { rows } = await pool.query(
        `UPDATE users SET sub_bonus = TRUE, balance = balance + $1
         WHERE id = $2 AND sub_bonus = FALSE RETURNING balance`,
        [ECONOMY.SUB_BONUS, req.tgUser.id]
      );
      if (rows.length) {
        bonus = ECONOMY.SUB_BONUS;
        await pool.query('INSERT INTO tx (user_id, kind, amount_k, details) VALUES ($1,$2,$3,$4)',
          [req.tgUser.id, 'sub', ECONOMY.SUB_BONUS, 'Бонус за подписку']);
      }
    }
    res.json({
      id: req.tgUser.id,
      balance: req.dbUser.balance + bonus,
      age_ok: req.dbUser.age_ok,
      sub_bonus: req.dbUser.sub_bonus || bonus > 0,
      subscribed: sub,
      channel: config.channel,
      adsgram_block_id: config.adsgramBlockId,
      packages: ECONOMY.STAR_PACKAGES,
      stars_rate: ECONOMY.STARS_RATE,
      withdraw_k: ECONOMY.WITHDRAW_K,
      withdraw_stars: ECONOMY.WITHDRAW_STARS,
      withdrawal_options: [{ stars: 15, amount_k: 150 }, { stars: 25, amount_k: 250 }],
      min_age_hours: ECONOMY.MIN_ACCOUNT_AGE_HOURS,
      cases: CASES.map(({ id, name, icon, price, hue, maxReward, maxChance }) => {
        const chances = new Map();
        const total = MULTIPLIERS.reduce((sum, item) => sum + item.weight, 0);
        const special = maxReward ? maxChance : 0;
        if (special) chances.set(maxReward, special);
        for (const item of MULTIPLIERS) {
          const value = Math.max(1, Math.round(price * item.m));
          chances.set(value, (chances.get(value) || 0) + (100 - special) * item.weight / total);
        }
        return { id, name, icon, price, hue, outcomes: [...chances].map(([reward, chance]) => ({ reward, chance })) };
      }),
    });
  } catch (e) { next(e); }
});

api.post('/age', async (req, res, next) => {
  try {
    await pool.query('UPDATE users SET age_ok = TRUE WHERE id = $1', [req.tgUser.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// --- Открытие кейса ---
api.post('/cases/open', requireSub, async (req, res, next) => {
  try {
    const caseId = Number(req.body?.case_id);
    const kase = CASES.find((c) => c.id === caseId);
    if (!kase) return res.status(400).json({ error: 'bad_case' });

    if (!rateLimit(req.tgUser.id, 'open', 3, 10_000))
      return res.status(429).json({ error: 'too_fast' });

    const now = Date.now();
    if (now - Number(req.dbUser.last_open_at) < ECONOMY.OPEN_COOLDOWN_MS)
      return res.status(429).json({ error: 'cooldown', retry_ms: ECONOMY.OPEN_COOLDOWN_MS - (now - Number(req.dbUser.last_open_at)) });

    // Рандом только на сервере
    let reward;
    if (kase.maxReward && crypto.randomInt(100) < kase.maxChance) {
      reward = kase.maxReward; // красный кейс: 150 K с шансом 10%
    } else {
      const total = MULTIPLIERS.reduce((s, x) => s + x.weight, 0);
      let roll = crypto.randomInt(total);
      let mult = MULTIPLIERS[MULTIPLIERS.length - 1].m;
      for (const x of MULTIPLIERS) {
        if (roll < x.weight) { mult = x.m; break; }
        roll -= x.weight;
      }
      reward = Math.max(1, Math.round(kase.price * mult));
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Атомарно: списать цену и начислить выигрыш в одной транзакции
      const upd = await client.query(
        `UPDATE users SET
           balance = balance - $1 + $2,
           last_open_at = $3
         WHERE id = $4 AND balance >= $1
         RETURNING balance`,
        [kase.price, reward, now, req.tgUser.id]
      );
      if (upd.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'not_enough_k' });
      }
      await tx(client, req.tgUser.id, 'open', reward - kase.price, `Кейс «${kase.name}»: -${kase.price} K, выигрыш ${reward} K`);
      await client.query('COMMIT');
      res.json({ reward, balance: upd.rows[0].balance, price: kase.price });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

// --- Реклама: старт сессии ---
api.post('/ad/start', requireSub, async (req, res, next) => {
  try {
    if (!rateLimit(req.tgUser.id, 'adstart', 6, 60_000))
      return res.status(429).json({ error: 'too_fast' });
    const { rows } = await pool.query(
      `INSERT INTO ads (user_id) VALUES ($1) RETURNING id`,
      [req.tgUser.id]
    );
    res.json({ ad_id: rows[0].id, min_seconds: ECONOMY.AD_MIN_SECONDS });
  } catch (e) { next(e); }
});

// --- Реклама: завершение (минимум 8 сек, лимит 2/час на сервере) ---
api.post('/ad/finish', requireSub, async (req, res, next) => {
  // Client-reported completion and elapsed time cannot prove an ad was shown.
  // Disable rewards until authenticated server-side verification is available.
  return res.status(503).json({ error: 'ad_verification_unavailable' });
  /*
  try {
    const adId = Number(req.body?.ad_id);
    if (!adId) return res.status(400).json({ error: 'bad_ad' });

    const hourAgo = new Date(Date.now() - 3600_000);
    const { rows: cnt } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM ads WHERE user_id=$1 AND status='finished' AND created_at > $2`,
      [req.tgUser.id, hourAgo]
    );
    if (cnt[0].n >= ECONOMY.AD_MAX_PER_HOUR)
      return res.status(429).json({ error: 'hour_limit', max: ECONOMY.AD_MAX_PER_HOUR });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE ads SET status='finished'
         WHERE id=$1 AND user_id=$2 AND status='started'
           AND created_at < now() - ($3 || ' seconds')::interval
         RETURNING id`,
        [adId, req.tgUser.id, String(ECONOMY.AD_MIN_SECONDS)]
      );
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'ad_not_ready' });
      }
      const upd = await client.query(
        `UPDATE users SET balance = balance + $1 WHERE id = $2 RETURNING balance`,
        [ECONOMY.AD_REWARD, req.tgUser.id]
      );
      await tx(client, req.tgUser.id, 'ad', ECONOMY.AD_REWARD, 'Награда за рекламу');
      await client.query('COMMIT');
      res.json({ reward: ECONOMY.AD_REWARD, balance: upd.rows[0].balance });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
  */
});

// --- Покупка за Stars: ссылка на инвойс ---
api.post('/buy/link', requireSub, async (req, res, next) => {
  try {
    const stars = Number(req.body?.stars);
    if (!ECONOMY.STAR_PACKAGES.includes(stars))
      return res.status(400).json({ error: 'bad_package' });
    const link = await createInvoiceLink(stars, req.tgUser.id);
    res.json({ link });
  } catch (e) { next(e); }
});

// --- Заявка на вывод ---
api.post('/withdraw', requireSub, async (req, res, next) => {
  try {
    const stars = Number(req.body?.stars);
    if (![15, 25].includes(stars)) return res.status(400).json({ error: 'bad_withdrawal_option' });
    const amountK = stars * ECONOMY.WITHDRAW_RATE;
    if (!rateLimit(req.tgUser.id, 'wd', 3, 60_000))
      return res.status(429).json({ error: 'too_fast' });

    const ageHours = (Date.now() - new Date(req.dbUser.created_at).getTime()) / 3600_000;
    if (ageHours < ECONOMY.MIN_ACCOUNT_AGE_HOURS)
      return res.status(403).json({ error: 'account_too_new', hours_left: Math.ceil(ECONOMY.MIN_ACCOUNT_AGE_HOURS - ageHours) });

    const client = await pool.connect();
    let wd;
    try {
      await client.query('BEGIN');
      // K списываются сразу, атомарно
      const upd = await client.query(
        `UPDATE users SET balance = balance - $1 WHERE id = $2 AND balance >= $1 RETURNING balance`,
        [amountK, req.tgUser.id]
      );
      if (upd.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'not_enough_k' });
      }
      const { rows } = await client.query(
        `INSERT INTO withdrawals (user_id, amount_k, stars) VALUES ($1,$2,$3) RETURNING id`,
        [req.tgUser.id, amountK, stars]
      );
      await tx(client, req.tgUser.id, 'withdraw', -amountK, `Заявка на вывод #${rows[0].id}`);
      await client.query('COMMIT');
      wd = { id: rows[0].id, user_id: req.tgUser.id, amount_k: amountK, stars, balance: upd.rows[0].balance, username: req.tgUser.username, first_name: req.tgUser.first_name };
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    try { await notifyAdminNewWithdrawal(wd); } catch (e) { console.error('notify admin failed', e.message); }
    res.json({ ok: true, id: wd.id, balance: wd.balance });
  } catch (e) { next(e); }
});

// --- История ---
api.get('/history', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT kind, amount_k, details, created_at FROM tx
       WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60`,
      [req.tgUser.id]
    );
    const { rows: wds } = await pool.query(
      `SELECT id, amount_k, stars, status, created_at, updated_at FROM withdrawals
       WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.tgUser.id]
    );
    res.json({ tx: rows, withdrawals: wds });
  } catch (e) { next(e); }
});

