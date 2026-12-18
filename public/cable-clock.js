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
      pendingAt = null;
      advanceHost();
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
      if (pendingAt !== null) {
        if (performance.now() - pendingAt > 20_000) throw new Error('El otro emulador dejó de responder. Sal de COOP antes de conectar de nuevo.');
        return;
      }
      // Cap accumulated work when a transfer spans multiple display frames.
      if (((target - clock()) | 0) <= 0) target = (target + FRAME) >>> 0;
      advanceHost();
    },
    render() { if (!closed) native('render')(); },
    close() {
      if (closed) return;
      closed = true;
      native('detach')();
    },
  };
}
