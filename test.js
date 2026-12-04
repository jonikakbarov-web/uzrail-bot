// Офлайн-тест: подменяем Telegram, railway.uz и Redis
import assert from 'node:assert';
import { setRedis } from './lib/store.js';
import { parseDate, handleUpdate } from './lib/bot.js';
import { parseTrains } from './lib/railway.js';
import { runCheck, todayUz } from './lib/checker.js';

process.env.BOT_TOKEN = 'x';
process.env.SECRET = 's';

// --- in-memory Redis ---
const kv = new Map();
setRedis({
  get: async (k) => kv.get(k) ?? null,
  set: async (k, v) => { kv.set(k, structuredClone(v)); return 'OK'; },
  del: async (k) => kv.delete(k),
  sadd: async (k, v) => { const s = kv.get(k) || new Set(); s.add(v); kv.set(k, s); },
  srem: async (k, v) => kv.get(k)?.delete(v),
  smembers: async (k) => [...(kv.get(k) || [])],
  mget: async (...ks) => ks.map((k) => kv.get(k) ?? null),
});

// --- fake network ---
const sent = [];
let railwayResponse = { data: { directions: { forward: { trains: [] } } } };
globalThis.fetch = async (url, opts) => {
  if (url.includes('api.telegram.org')) {
    sent.push({ method: url.split('/').pop(), ...JSON.parse(opts.body) });
    return { json: async () => ({ ok: true, result: {} }) };
  }
  if (url.includes('railway.uz')) {
    const body = JSON.parse(opts.body);
    assert.ok(body.directions.forward.depStationCode);
    assert.equal(opts.headers['X-XSRF-TOKEN'], opts.headers.Cookie.split('=')[1]);
    return { ok: true, status: 200, json: async () => structuredClone(railwayResponse) };
  }
  throw new Error('unexpected ' + url);
};

const lastText = () => sent.at(-1)?.text;
const msg = (text) => handleUpdate({ message: { chat: { id: 1 }, from: { id: 1 }, text } });
const cb = (data) => handleUpdate({ callback_query: { id: 'c', from: { id: 1 }, data, message: { chat: { id: 1 }, message_id: 5 } } });

// parseDate
assert.equal(parseDate('25.12', '2026-12-03'), '2026-12-25');
assert.equal(parseDate('05.01', '2026-12-03'), '2027-01-05');
assert.equal(parseDate('05.01.2027', '2026-12-03'), '2027-01-05');
assert.equal(parseDate('2027-01-05', '2026-12-03'), '2027-01-05');
assert.equal(parseDate('31.02', '2026-12-03'), null);
assert.equal(parseDate('abc'), null);

// parseTrains
const sample = {
  data: { directions: { forward: { trains: [{
    number: '768Ф', brand: 'Afrosiyob', departureDate: '20.12.2026 07:28', arrivalDate: '20.12.2026 09:38',
    cars: [
      { type: 'Эконом', freeSeats: 5, tariffs: [{ tariff: 270000, freeSeats: 5 }] },
      { type: 'Эконом', freeSeats: 7, tariffs: [{ tariff: 280000 }] },
      { type: 'Бизнес', freeSeats: 0, tariffs: [{ tariff: 410000 }] },
    ],
  }, { number: '054Ф', brand: 'Sharq', departureDate: '20.12.2026 18:00', arrivalDate: '20.12.2026 22:00', cars: [] }] } } },
};
const parsed = parseTrains(sample);
assert.equal(parsed[0].seats, 12);
assert.equal(parsed[0].cars[0].price, 270000);
assert.throws(() => parseTrains({ error: 'x' }));

// Диалог: /start -> новое -> откуда -> куда -> дата -> поезд
const date = (() => { const d = new Date(todayUz() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 17); return d.toISOString().slice(0, 10); })();
const dateText = date.split('-').reverse().join('.');
await msg('/start');
await msg('➕ Новое отслеживание');
assert.match(lastText(), /Откуда/);
await cb('from:2900700');
assert.match(lastText(), /Куда/);
await cb('to:2900000');
assert.match(lastText(), /дату/);
await msg(dateText);
assert.match(lastText(), /Какой поезд/);
await msg('768ф');
// сразу проверка: поездов нет
assert.match(lastText(), /в продаже нет/);
const wid = [...kv.get('watches')][0];
assert.equal(kv.get(`w:${wid}`).train, '768');
assert.equal(kv.get(`w:${wid}`).status, 'none');

// Продажа открылась
sent.length = 0;
railwayResponse = sample;
let s = await runCheck();
assert.equal(s.notified, 1);
console.log('\n--- Уведомление ---\n' + sent[0].text + '\n');
assert.match(sent[0].text, /Билеты появились/);
assert.match(sent[0].text, /Эконом: 12 мест, от 270 000 сум/);
assert.doesNotMatch(sent[0].text, /054/);

// Повторная проверка — без спама
sent.length = 0;
s = await runCheck();
assert.equal(s.notified, 0);
assert.equal(sent.length, 0);

// Распродано -> снова появились места -> новое уведомление
railwayResponse = structuredClone(sample);
railwayResponse.data.directions.forward.trains[0].cars.forEach((c) => (c.freeSeats = 0));
await runCheck();
assert.equal(kv.get(`w:${wid}`).status, 'soldout');
railwayResponse = sample;
s = await runCheck();
assert.equal(s.notified, 1);

// Список и удаление
sent.length = 0;
await msg('📋 Мои отслеживания');
assert.match(lastText(), /Самарканд → Ташкент/);
await cb(`del:${wid}`);
assert.equal(kv.get('watches').size, 0);

// Ошибка сайта не роняет проверку
await msg('/new'); await cb('from:2900800'); await cb('to:2900000'); await msg(dateText);
globalThis.__fail = true;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => (url.includes('railway') ? { ok: false, status: 504 } : realFetch(url, o));
await cb('train:any');
assert.match(lastText(), /не ответил/);

// Мини-апп: добавление с пассажирами и классом
globalThis.fetch = realFetch;
for (const id of [...(kv.get('watches') || [])]) { kv.get('watches').delete(id); }
kv.set('u:1', new Set());
railwayResponse = sample;
sent.length = 0;
await handleUpdate({ message: { chat: { id: 1 }, from: { id: 1 }, web_app_data: { data: JSON.stringify({
  op: 'add', from: '2900700', to: '2900000', date, train: '', adults: 2, children: 1, infants: 1, cls: 'business' }) } } });
// бизнес распродан (0 мест) -> не уведомлять
assert.ok(!sent.some((m) => /Билеты появились/.test(m.text || '')));
const w2 = [...kv.get('watches')][0];
assert.equal(kv.get(`w:${w2}`).status, 'soldout');
assert.match(sent.find((m) => /Слежу/.test(m.text)).text, /бизнес · 2 взр\. \+ 1 дет\. \+ 1 млад\./);
// меню содержит web_app кнопку со списком
const kb = sent.find((m) => m.reply_markup?.keyboard)?.reply_markup.keyboard[0][0];
assert.ok(kb.web_app.url.includes('%22k%22%3A%22business%22'));
// эконом на 3 места есть (12) -> уведомление
await handleUpdate({ message: { chat: { id: 1 }, from: { id: 1 }, web_app_data: { data: JSON.stringify({
  op: 'add', from: '2900700', to: '2900000', date, adults: 3, cls: 'econ' }) } } });
assert.ok(sent.some((m) => /Билеты появились/.test(m.text || '')));
// удаление из мини-аппа
await handleUpdate({ message: { chat: { id: 1 }, from: { id: 1 }, web_app_data: { data: JSON.stringify({ op: 'del', id: w2 }) } } });
assert.ok(!kv.get('watches').has(w2));

console.log('✅ Все тесты пройдены');
