# K Cases — Telegram Mini App

Открытие кейсов за внутреннюю валюту K с выводом в подарки. Один сервис (Node.js + Express) отдаёт и API, и статику; бот на grammY (long polling); PostgreSQL.

## Структура
```
k-cases/
├── package.json
├── .gitignore
├── README.md
├── public/
│   └── index.html      # мини-апп (чистый JS, без сборки)
└── src/
    ├── server.js       # Express + запуск бота
    ├── api.js          # API мини-аппа (initData-авторизация)
    ├── bot.js          # бот: /start, оплата Stars, админ-панель
    ├── auth.js         # подпись initData, кэш подписки, rate limit
    ├── config.js       # переменные окружения и экономика
    └── db.js           # PostgreSQL, схема
```

## Переменные окружения
| Переменная | Описание |
|---|---|
| `BOT_TOKEN` | токен бота от @BotFather |
| `ADMIN_ID` | числовой Telegram ID админа |
| `DATABASE_URL` | строка подключения Postgres (Railway: `${{Postgres.DATABASE_URL}}`) |
| `WEBAPP_URL` | публичный HTTPS-адрес мини-аппа (домен Railway) |
| `CHANNEL` | канал обязательной подписки, например `@kcoinsScase` (бот должен быть админом канала) |
| `ADSGRAM_BLOCK_ID` | ID Reward-блока Adsgram |
| `PORT` | задаётся Railway автоматически |

## Деплой на Railway — 5 шагов
1. Создай репозиторий на GitHub (например `k-cases`) и залей файлы проекта.
2. В Railway: **New Project → Deploy from GitHub repo** → выбери репозиторий.
3. В проекте: **New → Database → PostgreSQL**. В сервисе приложения добавь переменную `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Reference).
4. Добавь остальные переменные: `BOT_TOKEN`, `ADMIN_ID`, `WEBAPP_URL` (домен из Settings → Networking → Generate Domain), `CHANNEL`, `ADSGRAM_BLOCK_ID`. Дождись деплоя.
5. В @BotFather: /mybots → бот → Bot Settings → Menu Button → укажи `https://<домен>.railway.app`. Напиши боту `/start` и открой мини-апп.

## Проверка
- Подписка: без подписки — красный крестик и кнопки; после «Я подписался» — доступ и +15 K.
- 18+: при первом запуске экран «Мне есть 18».
- Кейс: трясётся → вспышка → выигрыш, баланс меняется, пауза 1.8 сек.
- Stars: Кошелёк → пакет → оплата → зачисление K (без дублей).
- Реклама: Задания → просмотр → +1 K, лимит 2/час.
- Вывод: 150 K → заявка, админу приходит уведомление; в `/admin` — «Завершить»/«Вернуть».
