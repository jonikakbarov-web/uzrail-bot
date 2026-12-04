import { fetchTrains, normTrain, BUY_URL } from './railway.js';

const OPEN_APP_URL = (process.env.MINIAPP_URL || 'https://jonikakbarov-web.github.io/uzrail-bot/') + 'open.html';
import { listAllWatches, saveWatch, deleteWatch } from './store.js';
import { send, esc } from './telegram.js';
import { stationName } from './stations.js';

// Сегодняшняя дата по Ташкенту (UTC+5), YYYY-MM-DD
export const todayUz = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
export const fmtDate = (iso) => iso.split('-').reverse().join('.');
const nowTime = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(11, 16);
const time = (s) => (String(s).match(/\d{1,2}:\d{2}/) || [''])[0];
const money = (n) => n.toLocaleString('ru-RU').replace(/[\s,]/g, ' ');
const plural = (n, a, b, c) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return a;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return b;
  return c;
};

export const CLASSES = {
  any: { name: 'любой класс', re: /./ },
  econ: { name: 'эконом / сидячий', re: /эконом|сидяч|econom|sit|2-?\s?кл/i },
  business: { name: 'бизнес', re: /бизнес|business|vip|1-?\s?кл/i },
  platz: { name: 'плацкарт', re: /плацкарт|platz|plats/i },
  kupe: { name: 'купе', re: /купе|kupe|coupe/i },
  sv: { name: 'СВ / люкс', re: /\bсв\b|люкс|lux|sv\b/i },
};

// Сколько мест нужно: взрослые + дети (младенцы едут без отдельного места)
export const seatsNeeded = (w) => (w.adults || 1) + (w.children || 0);

function paxText(w) {
  const p = [`${w.adults || 1} взр.`];
  if (w.children) p.push(`${w.children} дет.`);
  if (w.infants) p.push(`${w.infants} млад.`);
  return p.join(' + ');
}

// «Afrosiyob №768Ф»; если у поезда нет названия — «Поезд №768Ф»
export const trainTitle = (t) => `${t.brand ? t.brand : 'Поезд'} №${t.number}`;

export const routeTitle = (w) =>
  `${esc(stationName(w.from))} → ${esc(stationName(w.to))}, ${fmtDate(w.date)}` +
  (w.train ? ` · поезд ${esc(w.train)}` : '') +
  (w.cls && w.cls !== 'any' ? ` · ${CLASSES[w.cls]?.name}` : '') +
  ` · ${paxText(w)}`;

/** Что видно по конкретному отслеживанию. */
export function evaluate(w, trains) {
  const cls = CLASSES[w.cls || 'any'] || CLASSES.any;
  const need = seatsNeeded(w);
  const relevant = (w.train ? trains.filter((t) => normTrain(t.number) === w.train) : trains).map((t) => {
    const cars = t.cars.filter((c) => cls.re.test(c.type));
    return { ...t, cars, seats: cars.reduce((a, c) => a + c.seats, 0) };
  });
  // места должны быть в одном классе вагонов, чтобы ехать вместе
  const open = relevant.filter((t) => t.seats >= need);
  const status = open.length ? 'open' : relevant.length ? 'soldout' : 'none';
  return { status, open, seats: open.reduce((a, t) => a + t.seats, 0) };
}

export function openMessage(w, open) {
  const lines = [`🎟 <b>Билеты появились!</b>`, routeTitle(w), ''];
  for (const t of open) {
    lines.push(`🚆 <b>${esc(trainTitle(t))}</b>\n   ${time(t.dep)} → ${time(t.arr)}`);
    // объединяем вагоны одного типа
    const byType = new Map();
    for (const c of t.cars) {
      if (c.seats <= 0) continue;
      const g = byType.get(c.type) || { seats: 0, price: null };
      g.seats += c.seats;
      if (c.price && (!g.price || c.price < g.price)) g.price = c.price;
      byType.set(c.type, g);
    }
    for (const [type, g] of byType) {
      lines.push(
        `   • ${esc(type)}: ${g.seats} ${plural(g.seats, 'место', 'места', 'мест')}` +
          (g.price ? `, от ${money(g.price)} сум` : '')
      );
    }
    lines.push('');
  }
  lines.push('👇 Выбери поезд — откроется приложение Uzrailways.');
  return lines.join('\n');
}

export const statusText = {
  open: '🟢 есть места',
  soldout: '🔴 мест нет',
  none: '⚪ ещё не в продаже',
};

// Ссылка на конкретный поезд: страница-переходник покажет его данные и откроет приложение
export function trainLink(w, t) {
  const seats = t.seats;
  const q = new URLSearchParams({
    n: t.number, b: t.brand || '', f: w.from, t: w.to, d: w.date,
    dep: time(t.dep), arr: time(t.arr), s: String(seats),
    k: w.cls && w.cls !== 'any' ? CLASSES[w.cls].name : '',
    p: String(seatsNeeded(w)),
  });
  return `${OPEN_APP_URL}?${q}`;
}

const watchButtons = (w, open = []) => ({
  reply_markup: {
    inline_keyboard: [
      // по кнопке на каждый поезд с местами (максимум 8)
      ...open.slice(0, 8).map((t) => [{
        text: `🚆 ${trainTitle(t)} · ${time(t.dep)} · ${t.seats} ${plural(t.seats, 'место', 'места', 'мест')}`,
        url: trainLink(w, t),
      }]),
      ...(open.length ? [] : [[{ text: '📱 Открыть приложение Uzrailways', url: OPEN_APP_URL }]]),
      [{ text: '🌐 Купить на сайте', url: BUY_URL }],
      [{ text: '⏹ Перестать следить', callback_data: `del:${w.id}` }],
    ],
  },
});

/**
 * Проверяет отслеживания. Шлёт уведомление, когда места появились
 * (переход из «нет / не в продаже» в «есть»). Возвращает сводку.
 */
export async function runCheck(watches) {
  watches = watches ?? (await listAllWatches());
  const today = todayUz();
  const summary = { watches: watches.length, requests: 0, notified: 0, expired: 0, errors: [] };

  // Прошедшие даты удаляем
  const active = [];
  for (const w of watches) {
    if (w.date < today) {
      await deleteWatch(w);
      summary.expired++;
      await send(w.chatId, `⌛ Отслеживание закончилось, дата прошла: ${routeTitle(w)}`);
    } else active.push(w);
  }

  // Один запрос на маршрут+дату, даже если следят несколько человек
  const groups = new Map();
  for (const w of active) {
    const key = `${w.from}|${w.to}|${w.date}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(w);
  }

  const entries = [...groups.entries()];
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(
      entries.slice(i, i + 4).map(async ([key, list]) => {
        const [from, to, date] = key.split('|');
        summary.requests++;
        let trains;
        try {
          trains = await fetchTrains(from, to, date);
        } catch (e) {
          summary.errors.push(`${key}: ${e.message}`);
          for (const w of list) {
            w.fails = (w.fails || 0) + 1;
            if (w.fails === 20 && !w.failNotified) {
              w.failNotified = true;
              await send(
                w.chatId,
                `⚠️ Сайт Uzrailways не отвечает уже ~20 проверок подряд (${esc(e.message)}). Продолжаю пробовать.`
              );
            }
            await saveWatch(w);
          }
          return;
        }
        for (const w of list) {
          const r = evaluate(w, trains);
          const prev = w.status;
          w.status = r.status;
          w.seats = r.seats;
          w.checkedAt = nowTime();
          w.fails = 0;
          w.failNotified = false;
          if (r.status === 'open' && prev !== 'open') {
            await send(w.chatId, openMessage(w, r.open), watchButtons(w, r.open));
            w.notifiedAt = Date.now();
            summary.notified++;
          }
          await saveWatch(w);
        }
      })
    );
  }
  return summary;
}
