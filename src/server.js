import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { initDb } from './db.js';
import { bot } from './bot.js';
import { api } from './api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  await initDb();

  const app = express();
  app.disable('x-powered-by');
  app.set('bot', bot);

  app.use('/api', api);
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

  app.use((err, _req, res, _next) => {
    console.error('API error:', err.message);
    res.status(500).json({ error: 'internal' });
  });

  app.listen(config.port, () => {
    console.log(`K Cases listening on :${config.port}`);
  });

  // Long polling бота
  bot.start({ drop_pending_updates: false });
  console.log('Bot started (long polling)');
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
