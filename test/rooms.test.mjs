import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { makeServer } from '../server.mjs';

async function fixture(t, options) {
  const server = makeServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = async (path, { method = 'GET', token, hash, version = 1, signal } = {}) => {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (hash || signal) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + '/api/rooms' + path, {
      method, headers, body: signal ? JSON.stringify(signal) : hash && JSON.stringify({ hash, version }),
    });
    return { status: response.status, ...await response.json() };
  };
  return { base, request };
}

test('serves the app and rejects an uninstalled core', async t => {
  const { base } = await fixture(t);
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /PokéLink Online/);
  for (const asset of ['style.css','app.js','room.js','video.js','cable.js','cable-clock.js','emulator.js','storage.js','scene.js','sw.js','manifest.webmanifest','icon-192.png','icon-512.png']) {
    assert.equal((await fetch(base + '/' + asset, { method: 'HEAD' })).status, 200, asset);
  }
  const core = await fetch(base + '/engine/mgba.wasm', { method: 'HEAD' });
  assert.ok([200, 404].includes(core.status));
  assert.equal((await fetch(base + '/package.json')).status, 404);
});

test('two matching ROMs connect, with scoped tokens and no Mplayer claim', async t => {
  const { request } = await fixture(t);
  const hash = 'a'.repeat(64);
  const host = await request('', { method: 'POST', hash });
  assert.equal(host.status, 201);
  assert.equal(host.role, 'HOST');
  assert.equal(host.guest, false);
  const path = '/' + host.code;
  assert.equal((await request(path)).status, 404);
  assert.equal((await request(path + '/join', { method: 'POST', hash, version: 0 })).status, 409);
  assert.equal((await request(path + '/join', { method: 'POST', hash: 'b'.repeat(64) })).status, 409);
  const guest = await request(path + '/join', { method: 'POST', hash });
  assert.equal(guest.status, 200);
  assert.equal(guest.role, 'JOIN');
  assert.equal(guest.id, host.id);
  assert.equal(guest.matchingRom, true);
  assert.equal(guest.mplayer, 'unavailable');
  assert.equal((await request(path + '/join', { method: 'POST', hash })).status, 409);
  assert.equal((await request(path, { token: host.token })).guest, true);
  const other = await request('', { method: 'POST', hash });
  assert.equal((await request('/' + other.code, { token: host.token })).status, 404);
  assert.equal((await request(path, { method: 'DELETE', token: guest.token })).status, 200);
  assert.equal((await request(path, { token: host.token })).guest, false);
  assert.equal((await request(path, { token: guest.token })).status, 404);
  assert.equal((await request(path, { method: 'DELETE', token: host.token })).status, 200);
  assert.equal((await request(path + '/join', { method: 'POST', hash })).status, 404);
});

test('expires stale rooms before allowing more traffic', async t => {
  const { request } = await fixture(t, { staleMs: 20 });
  const hash = 'a'.repeat(64);
  const host = await request('', { method: 'POST', hash });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal((await request('/' + host.code, { token: host.token })).status, 404);
});

test('video negotiation stays inside the room and stale stops preserve new offers', async t => {
  const { request } = await fixture(t);
  const hash = 'c'.repeat(64);
  const host = await request('', { method: 'POST', hash });
  const path = '/' + host.code;
  const guest = await request(path + '/join', { method: 'POST', hash });
  const a = await request(path + '?video=1', { token: host.token });
  const b = await request(path + '?video=1', { token: guest.token });
  const offer = { type: 'offer', peer: a.peerId, id: crypto.randomUUID(), sdp: 'v=0\r\ns=Video\r\n' };
  assert.equal((await request(path, { method: 'PATCH', signal: offer })).status, 404);
  assert.equal((await request(path, { method: 'PATCH', token: host.token, signal: offer })).status, 200);
  assert.deepEqual((await request(path + '?video=1', { token: guest.token })).offer, offer);
  assert.equal((await request(path, { token: guest.token })).offer, undefined);
  assert.equal((await request(path + '?ice=1')).status, 404);
  assert.ok((await request(path + '?ice=1', { token: host.token })).iceServers.length);
  const answer = { ...offer, type: 'answer', peer: b.peerId };
  assert.equal((await request(path, { method: 'PATCH', token: guest.token, signal: answer })).status, 200);
  assert.deepEqual((await request(path + '?video=1', { token: host.token })).answer, answer);
  const replacement = { ...offer, id: crypto.randomUUID() };
  await request(path, { method: 'PATCH', token: host.token, signal: replacement });
  assert.equal((await request(path, { method: 'PATCH', token: guest.token, signal: answer })).status, 409);
  const fallback = { type: 'fallback', id: replacement.id, peer: b.peerId };
  assert.equal((await request(path, { method: 'PATCH', token: guest.token, signal: { ...fallback, id: offer.id } })).status, 409);
  assert.equal((await request(path + '?cable=1', { method: 'PATCH', token: guest.token, signal: fallback })).status, 400);
  assert.equal((await request(path, { method: 'PATCH', token: guest.token, signal: fallback })).status, 200);
  assert.deepEqual((await request(path + '?video=1', { token: host.token })).answer, fallback);
  await request(path, { method: 'PATCH', token: host.token, signal: { type: 'stop', id: offer.id } });
  assert.deepEqual((await request(path + '?video=1', { token: guest.token })).offer, replacement);
  await request(path, { method: 'PATCH', token: host.token, signal: { type: 'stop', id: replacement.id } });
  assert.equal((await request(path + '?video=1', { token: guest.token })).offer, null);
});

test('preview frames are available only to the invited viewer while sharing', async t => {
  const { request } = await fixture(t);
  const hash = 'd'.repeat(64);
  const host = await request('', { method: 'POST', hash });
  const path = '/' + host.code;
  const guest = await request(path + '/join', { method: 'POST', hash });
  const a = await request(path + '?video=1', { token: host.token });
  const b = await request(path + '?video=1', { token: guest.token });
  const id = crypto.randomUUID();
  const query = path + '?frame=' + id;
  const offer = { type: 'offer', id, peer: a.peerId, preview: true };
  const answer = { type: 'answer', id, peer: b.peerId, preview: true };
  const jpeg = '/9j/AA==';
  assert.equal((await request(path, { method: 'PATCH', token: host.token, signal: offer })).status, 200);
  assert.equal((await request(query, { method: 'PATCH', token: host.token, signal: { jpeg } })).status, 409);
  assert.equal((await request(path, { method: 'PATCH', token: guest.token, signal: answer })).status, 200);
  assert.equal((await request(query, { method: 'PATCH', token: host.token, signal: { jpeg: 'text' } })).status, 400);
  assert.equal((await request(query, { method: 'PATCH', token: host.token, signal: { jpeg } })).status, 200);
  assert.equal((await request(query, { token: guest.token })).jpeg, jpeg);
  assert.equal((await request(query)).status, 404);
  assert.equal((await request(query, { token: host.token })).status, 409);
  await request(path, { method: 'PATCH', token: guest.token, signal: { type: 'unview', id } });
  assert.equal((await request(query, { token: guest.token })).status, 409);
  assert.equal((await request(query, { method: 'PATCH', token: host.token, signal: { jpeg } })).status, 409);
});

test('cable negotiation uses room tokens and preserves the video offer', async t => {
  const { request } = await fixture(t);
  const hash = 'a'.repeat(64);
  const host = await request('', { method: 'POST', hash });
  const room = '/' + host.code;
  const guest = await request(room + '/join', { method: 'POST', hash });
  const cable = room + '?video=1&cable=1';
  const { peerId: guestId } = await request(cable, { token: host.token });
  const { peerId: hostId } = await request(cable, { token: guest.token });
  const offer = { type: 'offer', id: crypto.randomUUID(), peer: guestId, sdp: 'v=0\r\n' };
  const video = { type: 'offer', id: crypto.randomUUID(), peer: guestId, preview: true };
  const answer = { ...offer, type: 'answer', peer: hostId };
  assert.equal((await request(cable, { method: 'PATCH', signal: offer })).status, 404);
  assert.equal((await request(cable, { method: 'PATCH', token: host.token, signal: offer })).status, 200);
  assert.equal((await request(room, { method: 'PATCH', token: host.token, signal: video })).status, 200);
  assert.equal((await request(cable, { method: 'PATCH', token: guest.token, signal: answer })).status, 200);
  const guestState = await request(cable, { token: guest.token });
  assert.deepEqual(guestState.cableOffer, offer);
  assert.deepEqual(guestState.offer, video);
  assert.deepEqual((await request(cable, { token: host.token })).cableAnswer, answer);
  await request(cable, { method: 'PATCH', token: host.token, signal: { type: 'stop', id: offer.id } });
  assert.equal((await request(cable, { token: guest.token })).cableOffer, null);
  assert.deepEqual((await request(cable, { token: guest.token })).offer, video);
});
