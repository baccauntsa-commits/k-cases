import crypto from 'node:crypto';
import { config } from './config.js';

// Проверка подписи Telegram WebApp initData (HMAC-SHA256, ключ "WebAppData").
export function verifyInitData(initData) {
  if (!initData || typeof initData !== 'string') return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(config.botToken)
    .digest();
  const computed = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Date.now() / 1000 - authDate > 24 * 3600) return null; // срок до 24 ч

  const user = JSON.parse(params.get('user') || 'null');
  return user && Number.isInteger(user.id) ? user : null;
}

// --- Кэш подписки (~10 сек) ---
const subCache = new Map(); // userId -> { ok, until }

export async function isSubscribed(bot, userId) {
  const hit = subCache.get(userId);
  if (hit && hit.until > Date.now()) return hit.ok;
  let ok = false;
  try {
    const member = await bot.api.getChatMember(config.channel, userId);
    ok = ['member', 'administrator', 'creator'].includes(member.status);
  } catch {
    ok = false; // бот не админ / недоступен — считаем не подписанным
  }
  subCache.set(userId, { ok, until: Date.now() + 10_000 });
  return ok;
}

export function invalidateSubCache(userId) {
  subCache.delete(userId);
}

// --- Простой rate limit на пользователя (в памяти) ---
const buckets = new Map(); // key -> timestamps[]
export function rateLimit(userId, key, max, windowMs) {
  const now = Date.now();
  const k = `${userId}:${key}`;
  const arr = (buckets.get(k) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) return false;
  arr.push(now);
  buckets.set(k, arr);
  return true;
}
