import { waitForIce } from './video.js';

const LABEL = 'pokelink-gba-v1';

export function configureCable({ button, status, getGame, onChange }) {
  let room;
  let channel;
  let connection;
  let requested = false;

  function refresh() {
    const available = Boolean(channel && getGame()?.supportsCable && globalThis.RTCPeerConnection);
    button.hidden = !available && !requested;
    button.textContent = requested ? 'Desconectar cable GBA' : 'Conectar cable GBA';
  }

  function disconnect(message, announce = true) {
    const current = connection;
    requested = false;
    connection = null;
    if (current) {
      clearTimeout(current.timer);
      clearTimeout(current.recovery);
      current.abort.abort();
      current.gameLink?.close();
      current.pipe?.close();
      current.pc?.close();
      if (announce && current.id) {
        void current.channel.send({ id: current.id, type: current.host ? 'stop' : 'unview' }).catch(() => {});
      }
    }
    if (message) status(message);
    refresh();
    onChange();
  }

  function bind(current, pipe) {
    if (current !== connection || pipe.label !== LABEL || current.pipe) {
      pipe.close();
      return;
    }
    current.pipe = pipe;
    pipe.binaryType = 'arraybuffer';
    function begin() {
      if (current !== connection || current.gameLink) return;
      try {
        current.gameLink = current.game.connectCable(current.host ? 'HOST' : 'JOIN', bytes => pipe.send(bytes),
          error => { if (current === connection) disconnect(error.message); });
        if (!current.host) pipe.send('ready');
      } catch (error) { disconnect(error.message); }
    }
    function connected() {
      clearTimeout(current.timer);
      status(current.host
        ? 'Cable conectado. Ambos elijan COOP → 2J. Confirma con A cuando tu compañero esté listo.'
        : 'Cable conectado. Elige COOP → 2J y espera a que el anfitrión confirme.');
      onChange();
    }
    pipe.onopen = () => {
      begin();
      if (current === connection && !current.host) connected();
    };
    pipe.onmessage = event => {
      if (current !== connection) return;
      try {
        begin();
        if (current !== connection) return;
        if (event.data === 'ready' && current.host && !current.ready) {
          current.ready = true;
          current.gameLink.ready();
          connected();
          return;
        }
        current.gameLink.receive(event.data);
      } catch (error) { disconnect(error.message); }
    };
    pipe.onclose = pipe.onerror = () => {
      if (current === connection) disconnect('Se interrumpió el cable GBA.', false);
    };
    if (pipe.readyState === 'open') pipe.onopen();
  }

  async function negotiate(offer) {
    const current = {
      channel, game: getGame(), host: room.role === 'HOST', id: offer?.id ?? crypto.randomUUID(),
      abort: new AbortController(),
    };
    connection = current;
    current.timer = setTimeout(() => {
      if (connection === current) disconnect('No se pudo conectar el cable GBA entre los dos navegadores.');
    }, 35_000);
    status('Estableciendo el cable GBA…');
    try {
      const iceServers = await current.channel.ice();
      if (current !== connection) return;
      const pc = current.pc = new RTCPeerConnection({ iceServers });
      pc.onconnectionstatechange = () => {
        if (connection !== current) return;
        clearTimeout(current.recovery);
        if (pc.connectionState === 'failed') disconnect('Se perdió la conexión del cable GBA.');
        if (pc.connectionState === 'disconnected') {
          current.recovery = setTimeout(() => {
            if (current === connection && pc.connectionState === 'disconnected') disconnect('Se perdió la conexión del cable GBA.');
          }, 8000);
        }
      };
      if (current.host) {
        bind(current, pc.createDataChannel(LABEL, { ordered: true }));
      } else {
        pc.ondatachannel = event => bind(current, event.channel);
        await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      }
      await pc.setLocalDescription(current.host ? await pc.createOffer() : await pc.createAnswer());
      await waitForIce(pc, current.abort.signal, 'No se encontró una ruta para el cable GBA.');
      if (current !== connection) return;
      current.localReady = true;
      await current.channel.send({
        id: current.id, type: current.host ? 'offer' : 'answer', peer: current.channel.id,
        sdp: pc.localDescription.sdp,
      });
    } catch (error) {
      if (current === connection) disconnect(error.message);
    }
  }

  function reconcile() {
    if (!requested || !channel) return;
    if (!connection) {
      if (room.role === 'HOST') void negotiate();
      else if (room.cableOffer) void negotiate(room.cableOffer);
      return;
    }
    const current = connection;
    if (current.host && current.localReady && !current.answered && room.cableAnswer?.id === current.id) {
      current.answered = true;
      void current.pc.setRemoteDescription({ type: 'answer', sdp: room.cableAnswer.sdp }).catch(error => {
        if (connection === current) disconnect(error.message);
      });
    }
  }

  button.onclick = () => {
    if (requested) return disconnect('Cable GBA desconectado.');
    if (!channel || !getGame()?.supportsCable) return;
    requested = true;
    status('Esperando que tu compañero conecte su cable GBA…');
    refresh();
    onChange();
    reconcile();
  };

  return {
    get active() { return requested; },
    disconnect,
    refresh,
    update(nextRoom, nextChannel) {
      if (channel?.id !== nextChannel?.id && requested) disconnect('El compañero salió de la sala.', false);
      channel = nextChannel;
      room = nextRoom;
      refresh();
      reconcile();
    },
  };
}
