// Запасной вариант: если сайт Uzrailways не пускает серверы Vercel (они за границей),
// запусти проверку с любого компьютера в Узбекистане:  npm run local
// Диалог с ботом при этом продолжает работать на Vercel.
import { runCheck } from './lib/checker.js';

const INTERVAL = Number(process.env.CHECK_INTERVAL_SEC || 60) * 1000;

async function tick() {
  const t = new Date().toLocaleTimeString('ru-RU');
  try {
    const s = await runCheck();
    console.log(`[${t}] отслеживаний: ${s.watches}, запросов: ${s.requests}, уведомлений: ${s.notified}` +
      (s.errors.length ? `, ошибки: ${s.errors.join('; ')}` : ''));
  } catch (e) {
    console.error(`[${t}] ошибка:`, e.message);
  }
}

console.log(`Проверяю билеты каждые ${INTERVAL / 1000} сек. Ctrl+C — остановить.`);
await tick();
setInterval(tick, INTERVAL);
