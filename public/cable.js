import { waitForIce } from './video.js';

const LABEL = 'pokelink-gba-v1';
const INVITE = 'gba:invite';
const ACCEPT = 'gba:accept';
const STOP = 'gba:stop';

export function configureCable({ button, status, performanceStatus, getGame, getVideoPipes, onChange }) {
  let room;
  let channel;
  let connection;
  let requested = false;
  const observedPipes = new WeakSet();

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
      if (current.shared) {
        current.pipe.onmessage = null;
        current.pipe.onclose = null;
        current.pipe.onerror = null;
        if (announce && current.pipe.readyState === 'open') {
          try { current.pipe.send(STOP); } catch { /* The video channel closed first. */ }
        }
      } else current.pipe?.close();
      current.pc?.close();
      if (announce && !current.shared && current.id) {
        void current.channel.send({ id: current.id, type: current.host ? 'stop' : 'unview' }).catch(() => {});
      }
    }
    if (message) status(message);
    performanceStatus('');
    refresh();
    onChange();
  }

  function bind(current, pipe) {
    if (current !== connection || (!current.shared && (pipe.label !== LABEL || current.pipe))) {
      if (!current.shared) pipe.close();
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
      current.connected = true;
      current.gameLink.sample();
      status(current.host
        ? 'Cable conectado · Eres anfitrión. Vuelvan al mapa con B si ya estaban esperando. Entren a COOP → 2J y pulsa A cuando tu compañero esté listo.'
        : 'Cable conectado · Eres invitado. Vuelve al mapa con B si ya estabas esperando. Entra a COOP → 2J y espera al anfitrión.');
      onChange();
    }
    pipe.onopen = () => {
      begin();
      if (current === connection && !current.host) connected();
    };
    pipe.onmessage = event => {
      if (current !== connection) return;
      try {
        if (current.shared && event.data === STOP) {
          disconnect('Tu compañero desconectó el cable GBA. Sal de COOP con B antes de volver a conectar.', false);
          return;
        }
        if (current.shared && (event.data === INVITE || event.data === ACCEPT)) return;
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

  function connectViaVideo(pipe, host) {
    const current = {
      channel, game: getGame(), host, pipe, shared: true, abort: new AbortController(),
    };
    if (!current.game?.supportsCable) return;
    connection = current;
    if (!host) {
      pipe.send(ACCEPT);
      bind(current, pipe);
      return;
    }
    pipe.onmessage = ({ data }) => {
      if (connection !== current) return;
      if (data === ACCEPT) bind(current, pipe);
      else if (data === STOP) disconnect('Tu compañero canceló el cable GBA.', false);
    };
    pipe.onclose = () => {
      if (connection === current) disconnect('Se cerró el video que llevaba el cable GBA.', false);
    };
    pipe.send(INVITE);
  }

  function observeVideoPipes(pipes) {
    for (const pipe of pipes) {
      if (observedPipes.has(pipe)) continue;
      observedPipes.add(pipe);
      pipe.addEventListener('message', ({ data }) => {
        if (!requested || room?.role !== 'JOIN' || data !== INVITE || connection) return;
        try { connectViaVideo(pipe, false); }
        catch (error) { disconnect(error.message); }
      });
    }
  }

  function startTimeout(current) {
    current.timer = setTimeout(() => {
      if (connection === current) disconnect('No se pudo conectar el cable GBA. Si el video en vivo funciona, vuelve a intentar con la vista abierta.');
    }, 35_000);
  }

  async function negotiate(offer) {
    const current = {
      channel, game: getGame(), host: room.role === 'HOST', id: offer?.id ?? crypto.randomUUID(),
      abort: new AbortController(),
    };
    connection = current;
    if (!current.host) startTimeout(current);
    status('Estableciendo el cable GBA…');
    try {
      const iceServers = await current.channel.ice();
      if (current !== connection) return;
      const pc = current.pc = new RTCPeerConnection({ iceServers });
      pc.onconnectionstatechange = () => {
        if (connection !== current) return;
        clearTimeout(current.recovery);
        if (pc.connectionState === 'failed') disconnect('Se perdió la conexión del cable GBA. Si el video en vivo funciona, vuelve a intentar con la vista abierta.');
        if (pc.connectionState === 'disconnected') {
          current.recovery = setTimeout(() => {
            if (current === connection && pc.connectionState === 'disconnected') disconnect('Se perdió la conexión del cable GBA.');
          }, 20_000);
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
    const pipes = getVideoPipes();
    observeVideoPipes(pipes);
    if (!connection) {
      if (room.role === 'HOST') {
        if (pipes.length) {
          try { connectViaVideo(pipes[0], true); }
          catch (error) { disconnect(error.message); }
        } else void negotiate();
      }
      else if (room.cableOffer) void negotiate(room.cableOffer);
      return;
    }
    const current = connection;
    if (current.connected) {
      const { fps, transferTime } = current.gameLink.sample();
      const delay = transferTime === undefined ? '' : ' · Respuesta del cable ' + Math.round(transferTime) + ' ms';
      performanceStatus('Emulación ' + Math.round(fps) + ' FPS' + delay);
    }
    if (current.shared) {
      if (current.host && !current.gameLink && current.pipe.readyState === 'open') {
        try { current.pipe.send(INVITE); }
        catch (error) { disconnect(error.message); }
      }
      return;
    }
    if (current.host && current.localReady && !current.answered && room.cableAnswer?.id === current.id) {
      current.answered = true;
      startTimeout(current);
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
