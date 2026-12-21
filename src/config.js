// Конфигурация и экономика K Cases. Все секреты — из переменных окружения.

export const config = {
  botToken: process.env.BOT_TOKEN,
  adminId: Number(process.env.ADMIN_ID || 0),
  databaseUrl: process.env.DATABASE_URL,
  webappUrl: process.env.WEBAPP_URL || '',
  channel: process.env.CHANNEL || '@kcoinsScase',
  adsgramBlockId: process.env.ADSGRAM_BLOCK_ID || '',
  port: Number(process.env.PORT || 3000),
};

// --- Экономика ---
export const ECONOMY = {
  START_BALANCE: 0,            // старт нового пользователя
  STARS_RATE: 3,               // 1 ⭐ = 3 K при покупке
  STAR_PACKAGES: [10, 50, 100, 250], // пакеты в ⭐
  WITHDRAW_K: 150,             // одна заявка на вывод
  WITHDRAW_STARS: 15,          // = 15 ⭐
  WITHDRAW_RATE: 10,           // 10 K = 1 ⭐ (справочно)
  AD_REWARD: 1,                // K за просмотр рекламы
  AD_MAX_PER_HOUR: 2,          // лимит просмотров в час
  AD_MIN_SECONDS: 8,           // минимальное время между /ad/start и /ad/finish
  SUB_BONUS: 15,               // бонус за подписку на канал
  SUB_CACHE_MS: 10_000,        // кэш проверки подписки
  OPEN_COOLDOWN_MS: 1800,      // пауза между открытиями кейса
  MIN_ACCOUNT_AGE_HOURS: 48,   // возраст аккаунта для вывода (настраиваемо)
};

// --- Кейсы: 10 штук, hue от 120 (зелёный) до 0 (красный) ---
export const CASES = [
  { id: 1,  name: 'Дешёвый максимум', price: 5,   hue: 120 },
  { id: 2,  name: 'База',             price: 10,  hue: 107 },
  { id: 3,  name: 'На удачу',         price: 15,  hue: 93 },
  { id: 4,  name: 'Средний класс',    price: 20,  hue: 80 },
  { id: 5,  name: 'Золотая жила',     price: 30,  hue: 67 },
  { id: 6,  name: 'Дороговато?',      price: 40,  hue: 53 },
  { id: 7,  name: 'Хай-ролл',         price: 50,  hue: 40 },
  { id: 8,  name: 'Риск-кейс',        price: 60,  hue: 27 },
  { id: 9,  name: 'Джекпот-зона',     price: 80,  hue: 13 },
  { id: 10, name: 'Красный дьявол',   price: 100, hue: 0, maxReward: 150, maxChance: 10 },
];

// Множители: [множитель, вес%]. Средний возврат ≈ 66.5%.
export const MULTIPLIERS = [
  { m: 0.2, weight: 20 },
  { m: 0.4, weight: 25 },
  { m: 0.7, weight: 25 },
  { m: 1.0, weight: 20 },
  { m: 1.5, weight: 10 },
];

export const RULES_TEXT = `📜 Правила K Cases

💰 Валюта K — внутренняя валюта приложения.
⭐ Покупка: 1 ⭐ (Telegram Stars) = 3 K. Пакеты: 10/50/100/250 ⭐.
📺 Рекламный бонус временно недоступен.
📢 Подписка на канал: разовый бонус +15 K.

🎁 Вывод: 150 K = подарок стоимостью 15 ⭐; 250 K = подарок стоимостью 25 ⭐ (курс 10 K = 1 ⭐).
Заявка на вывод обрабатывается вручную администратором.
Вывод возможен только в подарке, а не в звёздах. За продажу подарка Telegram может начислить меньше звёзд, чем его цена. Если личные сообщения закрыты, за них взимается плата или действуют ограничения, заявка отклоняется и K возвращаются.
Вывод доступен через 48 часов после первого входа.

🚫 Запрещены накрутки, автокликеры, мультиаккаунты и обход рекламы — баланс таких аккаунтов обнуляется.

🔞 Только 18+. Играя, вы принимаете эти правила.`;

