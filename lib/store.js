import { Redis } from '@upstash/redis';

let client;
export function redis() {
  if (!client) {
    client = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
    });
  }
  return client;
}

// Для тестов можно подменить хранилище
export function setRedis(r) { client = r; }

// ---- состояние диалога ----
export const getState = (chatId) => redis().get(`st:${chatId}`);
export const setState = (chatId, st) => redis().set(`st:${chatId}`, st, { ex: 3600 });
export const clearState = (chatId) => redis().del(`st:${chatId}`);

// ---- отслеживания ----
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export async function addWatch(w) {
  w.id = newId();
  w.createdAt = Date.now();
  await redis().set(`w:${w.id}`, w);
  await redis().sadd('watches', w.id);
  await redis().sadd(`u:${w.chatId}`, w.id);
  return w;
}

export const saveWatch = (w) => redis().set(`w:${w.id}`, w);
export const getWatch = (id) => redis().get(`w:${id}`);

export async function deleteWatch(w) {
  await redis().del(`w:${w.id}`);
  await redis().srem('watches', w.id);
  await redis().srem(`u:${w.chatId}`, w.id);
}

async function loadMany(ids) {
  if (!ids?.length) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const vals = await redis().mget(...chunk.map((id) => `w:${id}`));
    vals.forEach((v) => v && out.push(v));
  }
  return out;
}

export const listUserWatches = async (chatId) =>
  (await loadMany(await redis().smembers(`u:${chatId}`))).sort((a, b) => a.date.localeCompare(b.date));

export const listAllWatches = async () => loadMany(await redis().smembers('watches'));
