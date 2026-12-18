import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { iceServers } from './ice.mjs';

const roomPath = /^\/api\/rooms(?:\/([A-F0-9]{12})(\/join)?)?$/;
const uuid = /^[a-f0-9-]{36}$/;
const error = (status, message) => Object.assign(new Error(message), { status });
const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

async function readJson(request, limit) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw error(415, 'Se esperaba JSON.');
  if (Number(request.headers.get('content-length')) > limit) throw error(413, 'Solicitud demasiado grande.');
  const reader = request.body?.getReader();
  if (!reader) throw error(400, 'Solicitud inválida.');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw error(413, 'Solicitud demasiado grande.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Reply with the same error for malformed metadata. */ }
  throw error(400, 'Solicitud inválida.');
}

async function readMetadata(request) {
  const data = await readJson(request, 1024);
  if (Object.keys(data).length !== 2 || typeof data.hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.hash) || !Number.isInteger(data.version)) {
    throw error(400, 'Carga la ROM que se usará en la sala.');
  }
  if (data.version !== 1) throw error(409, 'La versión de la sala es incompatible.');
  return data.hash;
}

async function readSignal(request) {
  const data = await readJson(request, 20_000);
  if (['stop', 'unview'].includes(data.type) && typeof data.id === 'string' && uuid.test(data.id)) {
    return { type: data.type, id: data.id };
  }
  if (data.type === 'fallback' && typeof data.id === 'string' && uuid.test(data.id) &&
      typeof data.peer === 'string' && uuid.test(data.peer)) {
    return { type: data.type, id: data.id, peer: data.peer };
  }
  if (!['offer', 'answer'].includes(data.type) || typeof data.id !== 'string' || !uuid.test(data.id) ||
      typeof data.peer !== 'string' || !uuid.test(data.peer)) {
    throw error(400, 'Señal de video inválida.');
  }
  if (data.preview === true) return { type: data.type, id: data.id, peer: data.peer, preview: true };
  if (typeof data.sdp !== 'string' || !data.sdp.startsWith('v=0') || data.sdp.length > 14_000) {
    throw error(400, 'Señal de video inválida.');
  }
  return { type: data.type, id: data.id, peer: data.peer, sdp: data.sdp };
}

function state(room, member, peer, signaling = false) {
  return {
    id: room.id, code: room.code, role: member === room.host ? 'HOST' : 'JOIN',
    host: true, guest: Boolean(room.guest), matchingRom: Boolean(room.guest), mplayer: 'unavailable',
    ...(signaling ? {
      peerId: peer?.id ?? null,
      offer: peer?.offer ?? null,
      answer: peer?.answer ?? null,
    } : {}),
  };
}

function newMember(now) {
  return { id: randomUUID(), token: randomBytes(24).toString('base64url'), lastSeen: now };
}

function clearVideo(room) {
  for (const member of [room.host, room.guest]) {
    if (!member) continue;
    delete member.offer;
    delete member.answer;
    delete member.cableOffer;
    delete member.cableAnswer;
  }
}

export function roomHandler({ store, staleMs = 35_000 }) {
  return async (request, { path, client = 'unknown' } = {}) => {
    const url = new URL(request.url);
    const route = (path ?? url.pathname).match(roomPath);
    if (!route) return json({ error: 'Ruta de sala inválida.' }, 404);
    const [, code, join] = route;
    const method = request.method;
    const frameId = url.searchParams.get('frame');
    const cable = url.searchParams.get('cable') === '1';
    const offerKey = cable ? 'cableOffer' : 'offer';
    const answerKey = cable ? 'cableAnswer' : 'answer';
    try {
      const origin = request.headers.get('origin');
      if (request.headers.get('sec-fetch-site') === 'cross-site' ||
          (origin && origin !== url.origin)) throw error(403, 'Origen inválido.');
      const joining = method === 'POST' && (!code || join);
      if (!joining && (!code || join || !['GET', 'DELETE', 'PATCH'].includes(method))) throw error(405, 'Método no permitido.');
      if (frameId !== null && (!uuid.test(frameId) || !['GET', 'PATCH'].includes(method))) {
        throw error(400, 'Solicitud de imagen inválida.');
      }
      let hash;
      if (joining) {
        const clientKey = createHash('sha256').update(client).digest('hex').slice(0, 24);
        if (!(await store.allow(clientKey))) throw error(429, 'Espera unos segundos antes de intentar de nuevo.');
        hash = await readMetadata(request);
      }
      const signal = method === 'PATCH' && frameId === null ? await readSignal(request) : null;
      if (cable && (signal?.preview || signal?.type === 'fallback')) throw error(400, 'El cable GBA requiere un canal de datos.');

      for (let attempt = 0; attempt < 7; attempt += 1) {
        const now = Date.now();
        if (!code) {
          const invite = randomBytes(6).toString('hex').toUpperCase();
          const host = newMember(now);
          const room = { id: randomUUID(), code: invite, hash, host, guest: null };
          if (await store.update(invite, null, JSON.stringify(room), staleMs)) {
            return json({ token: host.token, ...state(room, host) }, 201);
          }
          continue;
        }
        const previous = await store.get(code);
        const room = previous && JSON.parse(previous);
        if (!room || now - room.host.lastSeen >= staleMs) {
          throw error(404, joining ? 'La sala no existe o ya cerró.' : 'La sesión de sala terminó.');
        }
        if (room.guest && now - room.guest.lastSeen >= staleMs) {
          room.guest = null;
          clearVideo(room);
        }
        let result;
        let remove = false;
        if (joining) {
          if (room.guest) throw error(409, 'La sala ya tiene dos jugadores.');
          if (room.hash !== hash) throw error(409, 'Los dos jugadores deben usar el mismo archivo ROM.');
          room.guest = newMember(now);
          result = { token: room.guest.token, ...state(room, room.guest) };
        } else {
          const credential = request.headers.get('authorization');
          const member = [room.host, room.guest].find(person => person && credential === 'Bearer ' + person.token);
          if (!member) throw error(404, 'La sesión de sala terminó.');
          const peer = member === room.host ? room.guest : room.host;
          if (frameId !== null) {
            if (!peer) throw error(409, 'El compañero ya salió.');
            const [sender, viewer] = method === 'PATCH' ? [member, peer] : [peer, member];
            if (sender.offer?.id !== frameId || sender.offer.preview !== true ||
                viewer.answer?.id !== frameId || viewer.answer.preview !== true) {
              throw error(409, 'La vista compartida ya cambió.');
            }
            const key = room.id + ':' + frameId;
            if (method === 'PATCH') {
              const { jpeg } = await readJson(request, 26_000);
              if (typeof jpeg !== 'string' || jpeg.length > 24_000 ||
                  !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(jpeg)) throw error(400, 'Imagen JPEG inválida.');
              await store.setFrame(key, jpeg);
              return json({ received: true });
            }
            return json({ jpeg: await store.getFrame(key) });
          }
          if (method === 'DELETE') {
            remove = member === room.host;
            room.guest = null;
            clearVideo(room);
            result = { left: true };
          } else {
            member.lastSeen = now;
            if (signal?.type === 'stop') {
              if (member[offerKey]?.id === signal.id) {
                delete member[offerKey];
                if (peer) delete peer[answerKey];
              }
            } else if (signal?.type === 'unview') {
              if (member[answerKey]?.id === signal.id) delete member[answerKey];
            } else if (signal) {
              if (peer?.id !== signal.peer) throw error(409, 'Cambió el compañero de sala.');
              if (cable && (signal.type === 'offer') !== (member === room.host)) {
                throw error(409, 'Solo el anfitrión puede iniciar la negociación del cable GBA.');
              }
              if (signal.type === 'offer') {
                member[offerKey] = signal;
                delete peer[answerKey];
              } else {
                if (peer[offerKey]?.id !== signal.id || Boolean(peer[offerKey].preview) !== Boolean(signal.preview)) {
                  throw error(409, cable ? 'La solicitud del cable GBA ya cambió.' : 'La solicitud de video ya cambió.');
                }
                member[answerKey] = signal;
              }
            }
            result = state(room, member, peer, url.searchParams.get('video') === '1');
            if (cable) {
              result.cableOffer = peer?.cableOffer ?? null;
              result.cableAnswer = peer?.cableAnswer ?? null;
            }
            if (peer && method === 'GET' && url.searchParams.get('ice') === '1') {
              result.iceServers = iceServers(member);
            }
          }
        }
        const ttl = Math.max(1, room.host.lastSeen + staleMs - Date.now());
        if (await store.update(code, previous, remove ? null : JSON.stringify(room), ttl)) return json(result);
      }
      throw error(503, 'La sala está ocupada. Intenta de nuevo.');
    } catch (problem) {
      return json({ error: problem.status ? problem.message : 'Error del servidor.' }, problem.status || 500);
    }
  };
}
