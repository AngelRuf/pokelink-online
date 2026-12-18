import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLinkSession } from '../engine/link-session.mjs';
import { openCableClock } from '../public/cable-clock.js';

test('two endpoints exchange one native serial word each, with separate cores', () => {
  const callbacks = [];
  const hostCore = {
    _pokelink_sio_attach: value => value === 0,
    _pokelink_sio_outgoing: () => (3 << 16) | 0x1234,
    _pokelink_sio_reply(value) { assert.equal(value, 0xBEEF); callbacks.push('reply'); return 1; },
    _pokelink_sio_detach() { callbacks.push('close host'); },
  };
  let guestReady = false;
  const guestCore = {
    _pokelink_sio_attach: value => value === 1,
    _pokelink_sio_accept(value, baud) {
      assert.equal(value, 0x1234);
      assert.equal(baud, 3);
      if (!guestReady) return -1;
      callbacks.push('request');
      return 0xBEEF;
    },
    _pokelink_sio_detach() { callbacks.push('close guest'); },
  };
  const failure = error => assert.fail(error.message);
  const host = createLinkSession({ role: 'HOST', core: hostCore, send: bytes => guest.receive(bytes), onFailure: failure });
  const guest = createLinkSession({ role: 'JOIN', core: guestCore, send: bytes => host.receive(bytes), onFailure: failure });
  host.pump();
  assert.deepEqual(callbacks, []);
  guestReady = true;
  guest.pump();
  host.close();
  guest.close();
  assert.deepEqual(callbacks, ['request', 'reply', 'close host', 'close guest']);
});

test('an unanswered native transfer closes once and cannot continue with a stale packet', () => {
  let time = 0;
  let sent = 0;
  let detached = 0;
  const errors = [];
  const host = createLinkSession({
    role: 'HOST', now: () => time,
    core: {
      _pokelink_sio_attach: () => 1,
      _pokelink_sio_outgoing: () => 0xAA,
      _pokelink_sio_detach: () => { detached++; },
    },
    send: () => { sent++; },
    onFailure: error => errors.push(error.message),
  });
  host.pump();
  host.pump();
  assert.equal(sent, 1);
  time = 5000;
  host.pump();
  host.receive(new Uint8Array(8));
  host.close();
  assert.equal(detached, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /no respondió/);
});

test('a stale serial number cannot reach the receiving core', () => {
  let detached = false;
  const session = createLinkSession({
    role: 'JOIN',
    core: {
      _pokelink_sio_attach: () => 1,
      _pokelink_sio_detach: () => { detached = true; },
    },
    send: assert.fail,
  });
  session.receive(Uint8Array.of(1, 0, 0, 0, 2, 0, 0, 0));
  assert.equal(detached, true);
});

test('a short A press survives a stalled transfer and an overdue frame starts on reply', () => {
  const frame = 280896;
  let clock = 0;
  let exchanged = false;
  const packets = [];
  const host = openCableClock({
    _pokelink_sio_attach: () => true,
    _pokelink_sio_clock: () => clock,
    _pokelink_sio_advance: target => { clock = exchanged ? target : frame / 2; },
    _pokelink_sio_outgoing: () => exchanged ? -1 : 0x1234,
    _pokelink_sio_reply: () => { exchanged = true; return true; },
  }, 'HOST', packet => packets.push(packet));
  host.tick();
  host.queuePress(1);
  host.tick();
  host.tick();
  assert.equal(clock, frame / 2);
  assert.equal(host.bufferedButtons(), 1);
  assert.equal(packets.length, 1);

  const reply = packets[0].slice(0);
  new DataView(reply).setUint8(0, 2);
  host.receive(reply);
  assert.equal(clock, 2 * frame);
  assert.equal(host.bufferedButtons(), 1);
  host.tick();
  assert.equal(host.bufferedButtons(), 0);
});
