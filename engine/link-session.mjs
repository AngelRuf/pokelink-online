const REQUEST = 1;
const REPLY = 2;
const PACKET_SIZE = 8;

function packet(kind, serial, word, baud = 0) {
  const bytes = new Uint8Array(PACKET_SIZE);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, kind);
  view.setUint8(1, baud);
  view.setUint16(2, word, true);
  view.setUint32(4, serial, true);
  return bytes;
}

/** Owns one native cable endpoint over an ordered, reliable binary transport. */
export function createLinkSession({ role, core, send, onFailure, now = () => performance.now(), timeout = 5000 }) {
  if (role !== 'HOST' && role !== 'JOIN') throw new TypeError('Rol de enlace inválido.');
  const host = role === 'HOST';
  if (!core._pokelink_sio_attach(host ? 0 : 1)) throw new Error('El núcleo no pudo iniciar el enlace GBA.');
  let serial = 1;
  let pending;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    pending = null;
    core._pokelink_sio_detach();
  }

  function fail(message) {
    close();
    onFailure?.(new Error(message));
  }

  function transmit(message) {
    try {
      send(message);
    } catch {
      fail('El canal del enlace GBA se interrumpió.');
    }
  }

  function pump() {
    if (closed) return;
    if (pending) {
      if (now() >= pending.expires) return fail('El otro emulador no respondió a la transferencia GBA.');
      if (!host) {
        const reply = core._pokelink_sio_accept(pending.word, pending.baud);
        if (reply >= 0) {
          pending = null;
          const index = serial++;
          transmit(packet(REPLY, index, reply));
        }
      }
      return;
    }
    if (!host) return;
    const outgoing = core._pokelink_sio_outgoing();
    if (outgoing < 0) return;
    pending = { expires: now() + timeout };
    transmit(packet(REQUEST, serial, outgoing & 0xFFFF, outgoing >>> 16));
  }

  function receive(bytes) {
    if (closed) return;
    if (!(bytes instanceof Uint8Array) || bytes.length !== PACKET_SIZE) return fail('Tamaño de transferencia GBA inválido.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const kind = view.getUint8(0);
    const baud = view.getUint8(1);
    const word = view.getUint16(2, true);
    const index = view.getUint32(4, true);
    if (index !== serial || kind !== (host ? REPLY : REQUEST) || baud > (host ? 0 : 3)) {
      return fail('La secuencia de transferencias GBA perdió sincronía.');
    }
    if (host) {
      if (!pending || !core._pokelink_sio_reply(word)) return fail('El núcleo rechazó la respuesta del cable GBA.');
      pending = null;
      serial += 1;
    } else {
      if (pending) return fail('Llegó otra transferencia antes de completar la anterior.');
      pending = { word, baud, expires: now() + timeout };
      pump();
    }
  }

  return { close, pump, receive };
}
