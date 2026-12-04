import { randomUUID } from 'node:crypto';

// Сайт переехал на eticket.uzrailpass.uz; старый адрес оставлен запасным
const HOSTS = ['https://eticket.uzrailpass.uz', 'https://eticket.railway.uz'];
export const BUY_URL = 'https://eticket.uzrailpass.uz/ru/home';

/** Запрос списка поездов на дату (date = YYYY-MM-DD). */
export async function fetchTrains(from, to, date) {
  let lastErr;
  for (const host of HOSTS) {
    try {
      return await fetchFrom(host, from, to, date);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function fetchFrom(host, from, to, date) {
  const token = randomUUID(); // сайт сверяет XSRF-токен в cookie и заголовке
  const res = await fetch(`${host}/api/v3/handbook/trains/list`, {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Language': 'ru',
      'device-type': 'BROWSER',
      'X-Custom-Language': 'ru',
      Origin: host,
      Referer: `${host}/ru/home`,
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'X-XSRF-TOKEN': token,
      Cookie: `XSRF-TOKEN=${token}`,
    },
    body: JSON.stringify({
      directions: { forward: { date, depStationCode: from, arvStationCode: to } },
    }),
  });
  if (!res.ok) throw new Error(`${new URL(host).hostname} ответил HTTP ${res.status}`);
  const json = await res.json().catch(() => {
    throw new Error('railway.uz вернул не JSON');
  });
  return parseTrains(json);
}

const num = (v) => {
  const n = Number(String(v ?? '').replace(/\s/g, ''));
  return Number.isFinite(n) ? n : null;
};

function carSeats(c) {
  const direct = num(c.freeSeats);
  if (direct !== null) return direct;
  if (c.seatDetail && typeof c.seatDetail === 'object') {
    return Object.values(c.seatDetail).reduce((a, v) => a + (num(v) || 0), 0);
  }
  return (c.tariffs || []).reduce((a, t) => a + (num(t.freeSeats) || 0), 0);
}

function minPrice(tariffs = []) {
  const prices = tariffs
    .map((t) => num(t.tariff ?? t.price ?? t.cost ?? t.amount))
    .filter((p) => p && p > 0);
  return prices.length ? Math.min(...prices) : null;
}

/** Приводит ответ сайта к простому виду. Бросает ошибку, если формат совсем другой. */
export function parseTrains(json) {
  const forward = json?.data?.directions?.forward ?? json?.directions?.forward;
  if (!forward && !json?.data) {
    throw new Error('Неожиданный ответ railway.uz: ' + JSON.stringify(json).slice(0, 200));
  }
  const trains = Array.isArray(forward?.trains) ? forward.trains : [];
  return trains.map((t) => {
    const cars = (t.cars || []).map((c) => ({
      type: c.type || c.carType || c.typeShow || 'Вагон',
      seats: carSeats(c),
      price: minPrice(c.tariffs),
    }));
    return {
      number: String(t.number ?? ''),
      brand: t.brand || t.type || '',
      dep: t.departureDate || '',
      arr: t.arrivalDate || '',
      cars,
      seats: cars.reduce((a, c) => a + c.seats, 0),
    };
  });
}

/** "768Ф", "768F", "0768" -> "768" */
export const normTrain = (s) => {
  const d = String(s ?? '').replace(/\D/g, '');
  return d ? String(parseInt(d, 10)) : '';
};
