import { authorized } from '../lib/auth.js';
import { runCheck, todayUz } from '../lib/checker.js';
import { fetchTrains } from '../lib/railway.js';

// Вызывается внешним кроном раз в 1–2 минуты:  /api/check?key=SECRET
// Проверка связи с сайтом:                      /api/check?key=SECRET&probe=1
export default async function handler(req, res) {
  if (!authorized(req)) return res.status(401).json({ error: 'unauthorized' });
  const url = new URL(req.url, 'http://x');

  if (url.searchParams.get('probe')) {
    const d = new Date(todayUz() + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 3);
    const date = d.toISOString().slice(0, 10);
    try {
      const started = Date.now();
      const trains = await fetchTrains('2900700', '2900000', date); // Самарканд → Ташкент
      return res.status(200).json({
        ok: true,
        ms: Date.now() - started,
        route: 'Самарканд → Ташкент',
        date,
        trains: trains.map((t) => ({ number: t.number, brand: t.brand, dep: t.dep, seats: t.seats })),
      });
    } catch (e) {
      return res.status(200).json({ ok: false, error: e.message });
    }
  }

  try {
    const summary = await runCheck();
    res.status(200).json({ ok: true, ...summary });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: e.message });
  }
}
