import { Bot, InlineKeyboard } from 'grammy';
import { config, ECONOMY, RULES_TEXT } from './config.js';
import { pool, tx } from './db.js';

export const bot = new Bot(config.botToken);

const MAIN_KB = () =>
  new InlineKeyboard()
    .webApp('🎮 Играть', config.webappUrl)
    .row()
    .text('📜 Правила', 'rules');

// ---------- /start ----------
bot.command('start', async (ctx) => {
  const u = ctx.from;
  await pool.query(
    `INSERT INTO users (id, username, first_name, balance)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, first_name = EXCLUDED.first_name`,
    [u.id, u.username || null, u.first_name || null, ECONOMY.START_BALANCE]
  );
  await ctx.reply(
    `👋 Привет, ${u.first_name || 'друг'}!\n\n` +
      `Это K Cases — открывай кейсы за валюту K и обменивай её на подарки.\n\n` +
      `Жми «🎮 Играть», чтобы открыть мини-приложение.`,
    { reply_markup: MAIN_KB() }
  );
});

bot.command('rules', (ctx) => ctx.reply(RULES_TEXT));

// ---------- Оплата Telegram Stars ----------
bot.on('pre_checkout_query', async (ctx) => {
  // payload формат: buy_<stars>K_<userId>
  const query = ctx.preCheckoutQuery;
  const match = /^buy_(\d+)K_(\d+)$/.exec(query.invoice_payload || '');
  const ok = !!match && Number(match[2]) === ctx.from.id &&
    ECONOMY.STAR_PACKAGES.includes(Number(match[1])) &&
    query.currency === 'XTR' && query.total_amount === Number(match[1]);
  await ctx.answerPreCheckoutQuery(ok ? true : 'Ошибка заказа, попробуйте ещё раз');
});

bot.on('message:successful_payment', async (ctx) => {
  const p = ctx.message.successful_payment;
  const chargeId = p.telegram_payment_charge_id;
  const m = /^buy_(\d+)K_(\d+)$/.exec(p.invoice_payload || '');
  if (!m) return;

  const stars = Number(m[1]);
  const kAmount = stars * ECONOMY.STARS_RATE;
  const userId = Number(m[2]);
  if (userId !== ctx.from.id || p.currency !== 'XTR' ||
      p.total_amount !== stars || !ECONOMY.STAR_PACKAGES.includes(stars)) {
    console.error('Payment rejected due to mismatched details', chargeId);
    return;
  }

  // Защита от двойного зачисления: charge_id уникален
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO payments (charge_id, user_id, stars, k_amount)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (charge_id) DO NOTHING
       RETURNING charge_id`,
      [chargeId, userId, stars, kAmount]
    );
    if (ins.rowCount === 0) {
      await client.query('ROLLBACK');
      return; // уже зачислено
    }
    await client.query('UPDATE users SET balance = balance + $1 WHERE id = $2', [kAmount, userId]);
    await tx(client, userId, 'buy', kAmount, `${stars} ⭐ (${chargeId})`);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  await ctx.reply(`✅ Оплата получена: ${stars} ⭐ → +${kAmount} K. Удачных открытий!`);
});

// ---------- Админ-панель (только в боте) ----------
const isAdmin = (ctx) => ctx.from?.id === config.adminId;

bot.command('admin', async (ctx) => {
  if (!isAdmin(ctx)) return;
  const kb = new InlineKeyboard()
    .text('📊 Статистика', 'adm_stats')
    .row()
    .text('🎁 Заявки на вывод', 'adm_list');
  await ctx.reply('👑 Админ-панель K Cases', { reply_markup: kb });
});

async function statsText() {
  const { rows } = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM withdrawals WHERE status='pending') AS pending,
      (SELECT COUNT(*) FROM withdrawals WHERE status='done') AS done,
      (SELECT COUNT(*) FROM withdrawals WHERE status='returned') AS returned,
      (SELECT COALESCE(SUM(k_amount),0) FROM payments) AS bought_k
  `);
  const r = rows[0];
  return (
    `📊 Статистика\n\n` +
    `Пользователей: ${r.users}\n` +
    `Куплено K (Stars): ${r.bought_k}\n\n` +
    `Заявки на вывод:\n` +
    `⏳ В ожидании: ${r.pending}\n` +
    `✅ Выполнено: ${r.done}\n` +
    `↩️ Возвращено: ${r.returned}`
  );
}

function wdButtons(id) {
  return new InlineKeyboard()
    .text('✅ Завершить', `wd_done_${id}`)
    .text('↩️ Вернуть', `wd_ret_${id}`);
}

async function pendingList() {
  const { rows } = await pool.query(
    `SELECT w.id, w.amount_k, w.stars, w.created_at, u.id AS uid, u.username, u.first_name
     FROM withdrawals w JOIN users u ON u.id = w.user_id
     WHERE w.status = 'pending' ORDER BY w.created_at ASC LIMIT 20`
  );
  if (rows.length === 0) return { text: '🎁 Нет заявок в ожидании.', kb: null };
  let text = '🎁 Заявки на вывод (pending):\n\n';
  const kb = new InlineKeyboard();
  for (const r of rows) {
    const name = r.first_name || 'Без имени';
    const link = r.username ? `@${r.username}` : `tg://user?id=${r.uid}`;
    text += `#${r.id} — ${r.amount_k} K (${r.stars} ⭐)\n${name} — ${link}\n\n`;
    kb.url(`👤 #${r.id}`, `tg://user?id=${r.uid}`)
      .text('✅', `wd_done_${r.id}`)
      .text('↩️', `wd_ret_${r.id}`).row();
  }
  return { text, kb };
}

bot.callbackQuery('adm_stats', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: '⛔ Только для админа' });
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(await statsText());
});

bot.callbackQuery('adm_list', async (ctx) => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: '⛔ Только для админа' });
  await ctx.answerCallbackQuery();
  const { text, kb } = await pendingList();
  await ctx.editMessageText(text, kb ? { reply_markup: kb } : undefined);
});

bot.callbackQuery(/^wd_done_(\d+)$/, async (ctx) => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: '⛔ Только для админа' });
  const id = Number(ctx.match[1]);
  // Атомарная обработка: только pending -> done
  const { rows } = await pool.query(
    `UPDATE withdrawals SET status='done', updated_at=now()
     WHERE id=$1 AND status='pending' RETURNING user_id, stars`,
    [id]
  );
  if (rows.length === 0) {
    await ctx.answerCallbackQuery({ text: 'Заявка уже закрыта' });
    return ctx.editMessageReplyMarkup();
  }
  const { user_id: uid, stars } = rows[0];
  try {
    await bot.api.sendMessage(uid, `🎁 Подарок отправлен! Заявка #${id} (${stars} ⭐) выполнена. Спасибо за игру!`);
  } catch {}
  await ctx.answerCallbackQuery({ text: `✅ Заявка #${id} завершена` });
  await ctx.editMessageText(`✅ Заявка #${id} завершена.`);
});

bot.callbackQuery(/^wd_ret_(\d+)$/, async (ctx) => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: '⛔ Только для админа' });
  const id = Number(ctx.match[1]);
  const client = await pool.connect();
  let uid = null;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE withdrawals SET status='returned', updated_at=now()
       WHERE id=$1 AND status='pending' RETURNING user_id, amount_k`,
      [id]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      await ctx.answerCallbackQuery({ text: 'Заявка уже закрыта' });
      client.release();
      return ctx.editMessageReplyMarkup();
    }
    uid = rows[0].user_id;
    await client.query('UPDATE users SET balance = balance + $1 WHERE id = $2', [rows[0].amount_k, uid]);
    await tx(client, uid, 'refund', rows[0].amount_k, `Возврат по заявке #${id}`);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    client.release();
    throw e;
  }
  client.release();
  try {
    await bot.api.sendMessage(
      uid,
      `↩️ Заявка #${id} отклонена, средства возвращены на баланс.\n\n` +
        `Причина: проверьте, что у вас открыт чат с ботом и нет ограничений на получение подарков (вывод недоступен для звёзд и Telegram Premium), и попробуйте снова.`
    );
  } catch {}
  await ctx.answerCallbackQuery({ text: `↩️ Заявка #${id} возвращена` });
  await ctx.editMessageText(`↩️ Заявка #${id} возвращена, K зачислены игроку.`);
});

bot.callbackQuery('rules', (ctx) => ctx.answerCallbackQuery({ text: 'Правила отправлены в чат' }).then(() => ctx.reply(RULES_TEXT)));

// ---------- Уведомление админа о новой заявке ----------
export async function notifyAdminNewWithdrawal(wd) {
  const link = wd.username ? `@${wd.username}` : `tg://user?id=${wd.user_id}`;
  await bot.api.sendMessage(
    config.adminId,
    `🔔 Новая заявка на вывод #${wd.id}\n` +
      `${wd.amount_k} K → ${wd.stars} ⭐\n` +
      `${wd.first_name || 'Без имени'} — ${link}`,
    { reply_markup: wdButtons(wd.id) }
  );
}

// ---------- Покупка Stars: ссылка на инвойс (вызывается из API) ----------
export async function createInvoiceLink(stars, userId) {
  return bot.api.createInvoiceLink({
    title: `${stars * ECONOMY.STARS_RATE} K — пакет ${stars} ⭐`,
    description: `Валюта K для K Cases: ${stars} ⭐ = ${stars * ECONOMY.STARS_RATE} K`,
    payload: `buy_${stars}K_${userId}`,
    currency: 'XTR',
    prices: [{ label: `${stars * ECONOMY.STARS_RATE} K`, amount: stars }],
  });
}

// ---------- Ошибки ----------
bot.catch((err) => {
  console.error('Bot error:', err.error?.message || err.message);
});

