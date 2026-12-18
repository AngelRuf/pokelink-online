const TRANSFER = 1;
const RESPONSE = 2;
const CLOCK = 3;
const FRAME = 280896;
const CLOCK_SLACK = 512;
const MESSAGE_BYTES = 12;

// The guest advances only to a clock issued by the host. It must never
// sample SIOMLT_SEND after running an unrelated later part of the frame.
export function openCableClock(core, role, send) {
  const native = name => core['_pokelink_sio_' + name];
  const host = role === 'HOST';
  if (!native('attach') || !native('advance') || !native('attach')(host ? 0 : 1)) {
    throw new Error('Esta compilación de mGBA no puede abrir el cable GBA.');
  }
  const clock = () => native('clock')() >>> 0;
  let target = 0;
  let serial = 1;
  let pendingAt = null;
  let closed = false;
  let remoteClock = 0;
  let lastClockSent = 0;
  let nextFrameDue = false;
  let renderedFrame = -1;
  let transferTime;
  let sampleClock = clock();
  let sampleTime = performance.now();
  const pressedUntil = new Map();

  function emit(kind, time, word = 0, baud = 0) {
    const bytes = new ArrayBuffer(MESSAGE_BYTES);
    const data = new DataView(bytes);
    data.setUint8(0, kind);
    data.setUint8(1, baud);
    data.setUint16(2, word, true);
    data.setUint32(4, serial, true);
    data.setUint32(8, time, true);
    send(bytes);
  }

  function advanceHost() {
    if (!host || pendingAt !== null || closed) return;
    native('advance')(target);
    const time = clock();
    const outgoing = native('outgoing')();
    if (outgoing >= 0) {
      pendingAt = performance.now();
      lastClockSent = time;
      emit(TRANSFER, time, outgoing & 0xFFFF, outgoing >>> 16);
    } else if (time !== lastClockSent) {
      lastClockSent = time;
      emit(CLOCK, time);
    }
  }

  function advanceDueFrame() {
    if (!nextFrameDue || pendingAt !== null || ((target - clock()) | 0) > 0) return;
    nextFrameDue = false;
    target = (target + FRAME) >>> 0;
    advanceHost();
  }

  function receive(bytes) {
    if (closed) return;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== MESSAGE_BYTES) throw new Error('Paquete del cable GBA inválido.');
    const view = new DataView(bytes);
    const kind = view.getUint8(0);
    const baud = view.getUint8(1);
    const word = view.getUint16(2, true);
    const time = view.getUint32(8, true);
    if (view.getUint32(4, true) !== serial || baud > (kind === TRANSFER ? 3 : 0)) {
      throw new Error('El cable GBA perdió la secuencia.');
    }
    if (host) {
      if (kind !== RESPONSE || pendingAt === null || time !== lastClockSent || !native('reply')(word)) {
        throw new Error('El emulador rechazó la respuesta del cable GBA.');
      }
      serial = (serial + 1) >>> 0;
      const roundTrip = performance.now() - pendingAt;
      transferTime = transferTime === undefined ? roundTrip : transferTime + (roundTrip - transferTime) / 8;
      pendingAt = null;
      advanceHost();
      advanceDueFrame();
      return;
    }
    if ((kind !== CLOCK && kind !== TRANSFER) || (time - remoteClock >>> 0) > FRAME + CLOCK_SLACK) {
      throw new Error('El reloj del cable GBA perdió sincronía.');
    }
    remoteClock = time;
    native('advance')(time);
    if (kind === TRANSFER) {
      let reply = native('accept')(word, baud);
      if (reply < 0) {
        native('advance')((time + CLOCK_SLACK) >>> 0);
        reply = native('accept')(word, baud);
      }
      emit(RESPONSE, time, reply < 0 ? 0xFFFF : reply);
      serial = (serial + 1) >>> 0;
    }
  }

  return {
    receive,
    tick() {
      if (closed || !host) return;
      // Remember a frame that became due while the cable was busy. A reply
      // can start it immediately, with at most one missed frame carried over.
      nextFrameDue = true;
      if (pendingAt !== null) {
        if (performance.now() - pendingAt > 20_000) throw new Error('El otro emulador dejó de responder. Sal de COOP antes de conectar de nuevo.');
        return;
      }
      advanceDueFrame();
    },
    render() {
      const frame = Math.floor(clock() / FRAME);
      if (closed || frame === renderedFrame) return false;
      renderedFrame = frame;
      native('render')();
      return true;
    },
    sample() {
      const now = performance.now();
      const current = clock();
      const fps = (current - sampleClock >>> 0) * 1000 / (FRAME * Math.max(1, now - sampleTime));
      sampleClock = current;
      sampleTime = now;
      return { fps, transferTime };
    },
    queuePress(mask) {
      pressedUntil.set(mask, (clock() + FRAME * 2) >>> 0);
    },
    bufferedButtons() {
      let buttons = 0;
      const current = clock();
      for (const [mask, until] of pressedUntil) {
        if (((until - current) | 0) > 0) buttons |= mask;
        else pressedUntil.delete(mask);
      }
      return buttons;
    },
    clearPresses() { pressedUntil.clear(); },
    close() {
      if (closed) return;
      closed = true;
      native('detach')();
    },
  };
}
