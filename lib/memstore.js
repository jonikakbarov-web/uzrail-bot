// Хранилище в памяти с сохранением в JSON-файл (вместо Redis).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

export function createFileStore(path) {
  const kv = new Map();
  if (existsSync(path)) {
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      for (const [k, v] of Object.entries(raw)) {
        kv.set(k, v && v.__set ? new Set(v.__set) : v);
      }
    } catch (e) {
      console.error('Не смог прочитать состояние, начинаю с нуля:', e.message);
    }
  }
  const clone = (v) => (v == null ? null : structuredClone(v));
  return {
    get: async (k) => clone(kv.get(k)),
    set: async (k, v) => { kv.set(k, structuredClone(v)); return 'OK'; },
    del: async (k) => kv.delete(k),
    sadd: async (k, v) => { const s = kv.get(k) || new Set(); s.add(v); kv.set(k, s); },
    srem: async (k, v) => kv.get(k)?.delete(v),
    smembers: async (k) => [...(kv.get(k) || [])],
    mget: async (...ks) => ks.map((k) => clone(kv.get(k))),
    save() {
      const obj = {};
      for (const [k, v] of kv) obj[k] = v instanceof Set ? { __set: [...v] } : v;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(obj));
    },
  };
}
