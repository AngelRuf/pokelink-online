import assert from 'node:assert/strict';
import { test } from 'node:test';

test('Vercel route uses a shared Redis store across function instances', async t => {
  const keys = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'POKELINK_REDIS_NAMESPACE'];
  const before = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, i) => {
    if (before[i] === undefined) delete process.env[key];
    else process.env[key] = before[i];
  }));
  const initial = await import('../api/rooms.mjs?initial');
  delete process.env.UPSTASH_REDIS_REST_URL;
  assert.equal((await initial.GET(new Request('https://app.example/api/rooms'))).status, 503);
  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';
  process.env.POKELINK_REDIS_NAMESPACE = 'integration-test';
  const values = new Map();
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = async (url, init) => {
    assert.equal(url.origin, 'https://redis.example');
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    const [name, ...args] = JSON.parse(init.body);
    if (name === 'GET') return Response.json({ result: values.get(args[0]) ?? null });
    assert.equal(name, 'EVAL');
    const [script, count, key, before, after, ttl] = args;
    assert.equal(count, 1);
    assert.ok(key.startsWith('integration-test:'));
    if (script.includes('INCR')) return Response.json({ result: 1 });
    assert.ok(ttl > 0);
    if ((values.get(key) ?? '') !== before) return Response.json({ result: 0 });
    if (after) values.set(key, after);
    else values.delete(key);
    return Response.json({ result: 1 });
  };
  const other = await import('../api/rooms.mjs?other-instance');
  const post = (query = '') => new Request('https://app.example/api/rooms' + query, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://app.example' },
    body: JSON.stringify({ hash: 'c'.repeat(64), version: 1 }),
  });
  const create = await initial.POST(post());
  assert.equal(create.status, 201);
  const host = await create.json();
  const joined = await other.POST(post('?room=' + host.code + '&roomJoin=1'));
  assert.equal(joined.status, 200);
  assert.equal((await joined.json()).id, host.id);
  const state = await initial.GET(new Request('https://app.example/api/rooms?room=' + host.code + '&video=1', {
    headers: { Authorization: 'Bearer ' + host.token },
  }));
  assert.equal(state.status, 200);
  assert.ok((await state.json()).peerId);
});
