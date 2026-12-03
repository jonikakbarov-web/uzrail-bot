import { authorized } from '../lib/auth.js';
import { tg } from '../lib/telegram.js';

// Открыть один раз после деплоя: https://<проект>.vercel.app/api/setup?key=SECRET
export default async function handler(req, res) {
  if (!authorized(req)) return res.status(401).json({ error: 'unauthorized' });
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const webhook = await tg('setWebhook', {
    url: `https://${host}/api/webhook`,
    secret_token: process.env.SECRET,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  });
  const commands = await tg('setMyCommands', {
    commands: [
      { command: 'new', description: 'Новое отслеживание' },
      { command: 'list', description: 'Мои отслеживания' },
      { command: 'cancel', description: 'Отменить ввод' },
      { command: 'start', description: 'Меню' },
    ],
  });
  res.status(200).json({ webhook, commands, webhookUrl: `https://${host}/api/webhook` });
}
