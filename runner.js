// Автономный режим: нужен только BOT_TOKEN.
// Бот читает сообщения через long polling и проверяет билеты раз в минуту.
// RUN_SECONDS=270 — поработать 4,5 минуты и выйти (для GitHub Actions),
// RUN_SECONDS=0   — работать бесконечно (для своего компьютера).
import { setRedis } from './lib/store.js';
import { createFileStore } from './lib/memstore.js';
import { handleUpdate } from './lib/bot.js';
import { runCheck } from './lib/checker.js';
import { tg } from './lib/telegram.js';
import { fetchTrains } from './lib/railway.js';

if (!process.env.BOT_TOKEN) {
  console.error('Нет BOT_TOKEN');
  process.exit(1);
}

const store = createFileStore(process.env.STATE_FILE || 'data/state.json');
setRedis(store);

const RUN_SECONDS = Number(process.env.RUN_SECONDS ?? 0);
const CHECK_EVERY = Number(process.env.CHECK_INTERVAL_SEC || 60) * 1000;
const deadline = RUN_SECONDS ? Date.now() + RUN_SECONDS * 1000 : Infinity;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

await tg('deleteWebhook', {}); // long polling не работает при включённом вебхуке
await tg('setMyCommands', {
  commands: [
    { command: 'new', description: 'Новое отслеживание' },
    { command: 'list', description: 'Мои отслеживания' },
    { command: 'cancel', description: 'Отменить ввод' },
    { command: 'start', description: 'Меню' },
  ],
});

// Пробный запрос: видно в логах, пускает ли сайт Uzrailways этот сервер
try {
  const d = new Date(Date.now() + 5 * 3600e3 + 3 * 86400e3).toISOString().slice(0, 10);
  const t0 = Date.now();
  const trains = await fetchTrains('2900700', '2900000', d);
  log(`связь с railway.uz OK (${Date.now() - t0} мс): Самарканд→Ташкент ${d}, поездов ${trains.length}: ` +
    trains.map((t) => `${t.number} мест ${t.seats}`).join(', '));
} catch (e) {
  log('связь с railway.uz НЕ работает:', e.message);
}

let offset = (await store.get('tg:offset')) || 0;
let lastCheck = 0;
let stopping = false;
process.on('SIGTERM', () => (stopping = true));
process.on('SIGINT', () => (stopping = true));

while (!stopping && Date.now() < deadline) {
  if (Date.now() - lastCheck >= CHECK_EVERY) {
    lastCheck = Date.now();
    try {
      const s = await runCheck();
      log(`проверка: отслеживаний ${s.watches}, запросов ${s.requests}, уведомлений ${s.notified}` +
        (s.errors.length ? ` | ошибки: ${s.errors.join('; ')}` : ''));
    } catch (e) {
      log('ошибка проверки:', e.message);
    }
    store.save();
  }

  const left = Math.floor((Math.min(deadline, lastCheck + CHECK_EVERY) - Date.now()) / 1000);
  const timeout = Math.max(1, Math.min(25, left));
  const r = await tg('getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query'] })
    .catch((e) => ({ ok: false, description: e.message }));
  if (!r.ok) {
    log('getUpdates:', r.description);
    await new Promise((res) => setTimeout(res, 3000));
    continue;
  }
  for (const u of r.result) {
    offset = u.update_id + 1;
    await store.set('tg:offset', offset);
    try {
      await handleUpdate(u);
    } catch (e) {
      log('ошибка обработки сообщения:', e.message);
    }
    store.save();
  }
}

store.save();
log('завершаю работу, состояние сохранено');
