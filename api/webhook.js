import { handleUpdate } from '../lib/bot.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).send('ok');
  if (req.headers['x-telegram-bot-api-secret-token'] !== process.env.SECRET) {
    return res.status(401).send('unauthorized');
  }
  try {
    await handleUpdate(req.body);
  } catch (e) {
    console.error('update failed', e);
  }
  res.status(200).send('ok'); // всегда 200, иначе Telegram будет повторять
}
