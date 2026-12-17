const compareAndSet = `
local old = redis.call('GET', KEYS[1])
if (old or '') ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1])
else redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) end
return 1
`;

const countAttempt = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], 10) end
return count
`;

export function memoryStore() {
  const rooms = new Map();
  const attempts = new Map();
  function get(map, key) {
    const entry = map.get(key);
    if (entry && entry.until > Date.now()) return entry;
    map.delete(key);
    return null;
  }
  function prune(map) {
    const now = Date.now();
    for (const [key, value] of map) if (value.until <= now) map.delete(key);
  }
  return {
    async get(code) { return get(rooms, code)?.data ?? null; },
    async update(code, before, after, ttl) {
      if ((get(rooms, code)?.data ?? null) !== before) return false;
      if (!after) rooms.delete(code);
      else {
        if (!before && rooms.size >= 500) {
          prune(rooms);
          if (rooms.size >= 500) throw Object.assign(new Error('Hay demasiadas salas abiertas.'), { status: 503 });
        }
        rooms.set(code, { data: after, until: Date.now() + ttl });
      }
      return true;
    },
    async allow(key) {
      if (attempts.size >= 4000) {
        prune(attempts);
        if (attempts.size >= 4000 && !attempts.has(key)) return false;
      }
      const entry = get(attempts, key) ?? { count: 0, until: Date.now() + 10_000 };
      entry.count += 1;
      attempts.set(key, entry);
      return entry.count <= 18;
    },
  };
}

export function redisStore({ endpoint, token, namespace }) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || !token || !/^[a-z0-9:_-]{1,80}$/i.test(namespace)) {
    throw new Error('Configuración Redis inválida.');
  }
  async function command(...args) {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(4000),
      });
      const data = await response.json();
      if (response.ok && !data.error && Object.hasOwn(data, 'result')) return data.result;
    } catch { /* Keep database errors and credentials out of responses. */ }
    throw Object.assign(new Error('Almacenamiento de salas temporalmente no disponible.'), { status: 503 });
  }
  const key = code => namespace + ':room:' + code;
  return {
    get: code => command('GET', key(code)),
    async update(code, before, after, ttl) {
      return (await command('EVAL', compareAndSet, 1, key(code), before ?? '', after ?? '', ttl)) === 1;
    },
    async allow(ip) {
      return (await command('EVAL', countAttempt, 1, namespace + ':rate:' + ip)) <= 18;
    },
  };
}
