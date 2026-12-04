import { send, edit, answer, esc } from './telegram.js';
import { STATIONS, stationName } from './stations.js';
import { normTrain } from './railway.js';
import {
  getState, setState, clearState, addWatch, getWatch, deleteWatch, listUserWatches,
} from './store.js';
import { runCheck, todayUz, fmtDate, routeTitle, statusText } from './checker.js';

const MAX_WATCHES = Number(process.env.MAX_WATCHES_PER_USER || 10);
const BTN_NEW = '➕ Новое отслеживание';
const BTN_LIST = '📋 Мои отслеживания';

const BTN_APP = '🚆 Открыть приложение';
const MINIAPP_URL = process.env.MINIAPP_URL || 'https://jonikakbarov-web.github.io/uzrail-bot/';

// Мини-апп получает список отслеживаний через адрес (у него нет своего сервера)
async function menuFor(chatId) {
  const mine = await listUserWatches(chatId).catch(() => []);
  const compact = mine.map((w) => ({
    i: w.id, f: w.from, t: w.to, d: w.date, n: w.train || '',
    a: w.adults || 1, c: w.children || 0, b: w.infants || 0, k: w.cls || 'any', s: w.status || '',
  }));
  // v= — чтобы Telegram не показывал старую сохранённую версию страницы
  const url = MINIAPP_URL + '?v=' + Date.now().toString(36) + '&w=' + encodeURIComponent(JSON.stringify(compact));
  return {
    reply_markup: {
      keyboard: [[{ text: BTN_APP, web_app: { url } }], [{ text: BTN_NEW }, { text: BTN_LIST }]],
      resize_keyboard: true,
    },
  };
}

function stationKeyboard(prefix, exclude) {
  const list = STATIONS.filter((s) => s.code !== exclude);
  const rows = [];
  for (let i = 0; i < list.length; i += 3) {
    rows.push(list.slice(i, i + 3).map((s) => ({ text: s.name, callback_data: `${prefix}:${s.code}` })));
  }
  return { reply_markup: { inline_keyboard: rows } };
}

const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** "15.12", "15.12.2026", "15/12/26", "2026-12-15" -> "2026-12-15" | null */
export function parseDate(text, today = todayUz()) {
  const s = text.trim();
  let y, m, d;
  let mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mt) [, y, m, d] = mt;
  else {
    mt = s.match(/^(\d{1,2})[./\-\s](\d{1,2})(?:[./\-\s](\d{2,4}))?$/);
    if (!mt) return null;
    [, d, m, y] = mt;
    if (y && y.length === 2) y = '20' + y;
  }
  const pad = (v) => String(v).padStart(2, '0');
  const build = (yy) => `${yy}-${pad(m)}-${pad(d)}`;
  let iso = build(y || today.slice(0, 4));
  if (!y && iso < today) iso = build(Number(today.slice(0, 4)) + 1);
  const check = new Date(iso + 'T00:00:00Z');
  if (isNaN(check) || check.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function allowed(userId) {
  const list = (process.env.ALLOWED_USERS || '').split(',').map((x) => x.trim()).filter(Boolean);
  return !list.length || list.includes(String(userId));
}

async function startNew(chatId, messageId) {
  const mine = await listUserWatches(chatId);
  if (mine.length >= MAX_WATCHES) {
    return send(chatId, `У тебя уже ${mine.length} отслеживаний — это максимум. Удали лишние в «${BTN_LIST}».`);
  }
  await setState(chatId, { step: 'from' });
  const text = '🚉 <b>Откуда едем?</b>\nВыбери станцию или пришли 7-значный код станции.';
  return messageId ? edit(chatId, messageId, text, stationKeyboard('from')) : send(chatId, text, stationKeyboard('from'));
}

async function askTo(chatId, st, messageId) {
  const text = `Откуда: <b>${esc(stationName(st.from))}</b>\n\n🏁 <b>Куда?</b>`;
  return messageId
    ? edit(chatId, messageId, text, stationKeyboard('to', st.from))
    : send(chatId, text, stationKeyboard('to', st.from));
}

async function askDate(chatId, st, messageId) {
  const t = todayUz();
  const text =
    `${esc(stationName(st.from))} → <b>${esc(stationName(st.to))}</b>\n\n` +
    '📅 <b>На какую дату?</b>\nНапиши, например: <code>25.12</code> или <code>05.01.2027</code>';
  const kb = {
    reply_markup: {
      inline_keyboard: [[
        { text: 'Сегодня', callback_data: `date:${t}` },
        { text: 'Завтра', callback_data: `date:${addDays(t, 1)}` },
        { text: 'Послезавтра', callback_data: `date:${addDays(t, 2)}` },
      ]],
    },
  };
  return messageId ? edit(chatId, messageId, text, kb) : send(chatId, text, kb);
}

async function askTrain(chatId, st) {
  return send(
    chatId,
    `${esc(stationName(st.from))} → ${esc(stationName(st.to))}, <b>${fmtDate(st.date)}</b>\n\n` +
      '🚆 <b>Какой поезд?</b>\nНапиши номер рейса (например <code>768</code> или <code>768Ф</code>) или нажми «Любой поезд».',
    { reply_markup: { inline_keyboard: [[{ text: 'Любой поезд', callback_data: 'train:any' }]] } }
  );
}

async function finish(chatId, st, train) {
  await clearState(chatId);
  const mine = await listUserWatches(chatId);
  if (mine.length >= MAX_WATCHES) {
    return send(chatId, `У тебя уже ${mine.length} отслеживаний — это максимум. Удали лишние.`, await menuFor(chatId));
  }
  const opts = {
    adults: st.adults || 1, children: st.children || 0, infants: st.infants || 0, cls: st.cls || 'any',
  };
  const dup = mine.find((w) => w.from === st.from && w.to === st.to && w.date === st.date &&
    (w.train || null) === train && (w.cls || 'any') === opts.cls &&
    (w.adults || 1) + (w.children || 0) === opts.adults + opts.children);
  if (dup) return send(chatId, `Это уже отслеживается: ${routeTitle(dup)}`, await menuFor(chatId));

  const w = await addWatch({ chatId, from: st.from, to: st.to, date: st.date, train, ...opts, status: null });
  await send(
    chatId,
    `✅ <b>Слежу:</b> ${routeTitle(w)}\nКак только появятся места — сразу напишу.`,
    await menuFor(chatId)
  );

  // Первая проверка сразу
  const res = await runCheck([w]);
  const fresh = await getWatch(w.id);
  if (res.errors.length) {
    await send(chatId, '⚠️ Сейчас сайт Uzrailways не ответил — буду пробовать дальше по расписанию.');
  } else if (fresh?.status === 'none') {
    await send(chatId, w.train
      ? `Сейчас поезда ${esc(w.train)} на эту дату в продаже нет. Жду открытия продаж.`
      : 'Сейчас поездов на эту дату в продаже нет. Жду открытия продаж.');
  } else if (fresh?.status === 'soldout') {
    await send(chatId, 'Сейчас все места проданы. Жду, когда освободятся (возвраты, доп. вагоны).');
  }
  // если 'open' — уведомление уже ушло из runCheck
}

async function showList(chatId) {
  const mine = await listUserWatches(chatId);
  if (!mine.length) return send(chatId, `Отслеживаний пока нет. Нажми «${BTN_NEW}».`, await menuFor(chatId));
  const lines = ['📋 <b>Твои отслеживания</b>', ''];
  const kb = [];
  mine.forEach((w, i) => {
    const st = w.status ? statusText[w.status] : '⏳ ещё не проверялось';
    lines.push(`${i + 1}. ${routeTitle(w)}\n    ${st}${w.checkedAt ? ` (проверено в ${w.checkedAt})` : ''}`);
    kb.push([{ text: `❌ Удалить №${i + 1}`, callback_data: `del:${w.id}` }]);
  });
  return send(chatId, lines.join('\n'), { reply_markup: { inline_keyboard: kb } });
}

async function onMessage(msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();
  if (!allowed(msg.from?.id)) {
    return send(chatId, `Это приватный бот. Твой Telegram ID: <code>${msg.from?.id}</code> — передай владельцу, чтобы он тебя добавил.`);
  }

  if (msg.web_app_data) return onWebApp(chatId, msg.web_app_data.data);

  if (text === '/start' || text === '/menu') {
    await clearState(chatId);
    return send(
      chatId,
      '👋 Я слежу за билетами на сайте <b>Uzrailways</b>.\n\n' +
        'Укажи маршрут, дату и (по желанию) номер поезда — и как только билеты появятся в продаже или освободятся места, я сразу напишу.',
      await menuFor(chatId)
    );
  }
  if (text === '/new' || text === BTN_NEW) return startNew(chatId);
  if (text === '/list' || text === BTN_LIST) return showList(chatId);
  if (text === '/cancel') {
    await clearState(chatId);
    return send(chatId, 'Отменил.', await menuFor(chatId));
  }

  const st = await getState(chatId);
  if (!st) return send(chatId, 'Выбери действие в меню 👇', await menuFor(chatId));

  if (st.step === 'from' || st.step === 'to') {
    if (!/^\d{7}$/.test(text)) return send(chatId, 'Выбери станцию кнопкой или пришли 7-значный код.');
    if (st.step === 'from') {
      st.from = text; st.step = 'to';
      await setState(chatId, st);
      return askTo(chatId, st);
    }
    if (text === st.from) return send(chatId, 'Станция прибытия совпадает с отправлением.');
    st.to = text; st.step = 'date';
    await setState(chatId, st);
    return askDate(chatId, st);
  }

  if (st.step === 'date') {
    const iso = parseDate(text);
    if (!iso) return send(chatId, 'Не понял дату. Пример: <code>25.12</code> или <code>05.01.2027</code>');
    if (iso < todayUz()) return send(chatId, 'Эта дата уже прошла.');
    if (iso > addDays(todayUz(), 180)) return send(chatId, 'Слишком далеко — максимум на 180 дней вперёд.');
    st.date = iso; st.step = 'train';
    await setState(chatId, st);
    return askTrain(chatId, st);
  }

  if (st.step === 'train') {
    const n = normTrain(text);
    if (!n) return send(chatId, 'Напиши номер поезда цифрами (например <code>768</code>) или нажми «Любой поезд».');
    return finish(chatId, st, n);
  }
}

const CODE = /^\d{7}$/;
async function onWebApp(chatId, raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return send(chatId, 'Не понял данные из приложения.'); }
  if (d.op === 'del') {
    const w = await getWatch(String(d.id || ''));
    if (!w || String(w.chatId) !== String(chatId)) return send(chatId, 'Уже удалено.', await menuFor(chatId));
    await deleteWatch(w);
    return send(chatId, `🗑 Больше не слежу: ${routeTitle(w)}`, await menuFor(chatId));
  }
  if (d.op !== 'add') return;
  const int = (v, min, max) => Math.min(max, Math.max(min, parseInt(v, 10) || 0));
  const st = {
    from: String(d.from || ''), to: String(d.to || ''), date: String(d.date || ''),
    adults: int(d.adults, 1, 4), children: int(d.children, 0, 3), infants: int(d.infants, 0, 2),
    cls: ['any', 'econ', 'business', 'platz', 'kupe', 'sv'].includes(d.cls) ? d.cls : 'any',
  };
  if (!CODE.test(st.from) || !CODE.test(st.to) || st.from === st.to) return send(chatId, 'Проверь станции.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(st.date) || st.date < todayUz()) return send(chatId, 'Проверь дату.');
  if (st.infants > st.adults) return send(chatId, 'Младенцев без места не может быть больше, чем взрослых.');
  return finish(chatId, st, normTrain(d.train) || null);
}

async function onCallback(cb) {
  const chatId = cb.message.chat.id;
  const msgId = cb.message.message_id;
  const [action, value] = cb.data.split(':');
  if (!allowed(cb.from?.id)) return answer(cb.id, 'Нет доступа');

  if (action === 'del') {
    const w = await getWatch(value);
    if (!w || String(w.chatId) !== String(chatId)) return answer(cb.id, 'Уже удалено');
    await deleteWatch(w);
    await answer(cb.id, 'Удалено');
    return send(chatId, `🗑 Больше не слежу: ${routeTitle(w)}`, await menuFor(chatId));
  }

  const st = await getState(chatId);
  if (!st) return answer(cb.id, 'Начни заново: ➕ Новое отслеживание');
  await answer(cb.id);

  if (action === 'from' && st.step === 'from') {
    st.from = value; st.step = 'to';
    await setState(chatId, st);
    return askTo(chatId, st, msgId);
  }
  if (action === 'to' && st.step === 'to') {
    st.to = value; st.step = 'date';
    await setState(chatId, st);
    return askDate(chatId, st, msgId);
  }
  if (action === 'date' && st.step === 'date') {
    st.date = value; st.step = 'train';
    await setState(chatId, st);
    return askTrain(chatId, st);
  }
  if (action === 'train' && st.step === 'train') return finish(chatId, st, null);
}

export async function handleUpdate(update) {
  if (update.message) return onMessage(update.message);
  if (update.callback_query) return onCallback(update.callback_query);
}
