const canShare = () => typeof RTCPeerConnection !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.captureStream === 'function';

function waitForIce(pc, signal) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', change);
      signal.removeEventListener('abort', abort);
    };
    const change = () => {
      if (pc.iceGatheringState === 'complete') { cleanup(); resolve(); }
    };
    const abort = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(() => {
      cleanup();
      if (pc.localDescription?.sdp.includes('a=candidate:')) resolve();
      else reject(new Error('No se pudo establecer una ruta de video.'));
    }, 7000);
    pc.addEventListener('icegatheringstatechange', change);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    else change();
  });
}

export function configureVideo({ canvas, remote, share, view, hide, status, isPlaying }) {
  let channel;
  let sender;
  let receiver;
  let latestOffer;

  const close = connection => {
    if (!connection) return;
    clearTimeout(connection.timer);
    connection.abort.abort();
    connection.pc?.close();
    connection.stream?.getTracks().forEach(track => track.stop());
  };

  function refresh() {
    share.disabled = !channel || (!sender && (!isPlaying() || !canShare()));
    share.textContent = sender ? 'Dejar de compartir' : 'Compartir mi pantalla';
    view.hidden = !latestOffer || Boolean(receiver) || typeof RTCPeerConnection === 'undefined';
    hide.hidden = !receiver;
  }

  function closeReceiver() {
    const previous = receiver;
    receiver = null;
    close(previous);
    remote.srcObject = null;
    remote.hidden = true;
    refresh();
  }

  async function stop(note = '') {
    const previous = sender;
    sender = null;
    close(previous);
    refresh();
    if (note) status(note);
    if (previous?.published) {
      try {
        await previous.published;
        await previous.channel.send({ type: 'stop', id: previous.id });
      } catch { /* An absent room will discard its signaling on expiry. */ }
    }
  }

  function watch(pc, connection, outbound) {
    const active = () => (outbound ? sender : receiver) === connection;
    const failed = () => {
      if (!active()) return;
      const message = 'No se pudo mantener el video del compañero. Si ocurre entre redes distintas, configura TURN.';
      if (outbound) void stop(message);
      else {
        closeReceiver();
        status(message);
      }
    };
    connection.timer = setTimeout(failed, 20_000);
    pc.onconnectionstatechange = () => {
      if (!active()) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(connection.timer);
        status(outbound ? 'Compartiendo solo el video de tu consola.' : 'Viendo la consola de tu compañero.');
      } else if (pc.connectionState === 'failed') failed();
      else if (pc.connectionState === 'disconnected') {
        clearTimeout(connection.timer);
        connection.timer = setTimeout(failed, 8000);
      }
    };
  }

  async function start() {
    if (sender) return stop('Dejaste de compartir tu pantalla.');
    if (!channel || !isPlaying() || !canShare()) return;
    const connection = { channel, id: crypto.randomUUID(), abort: new AbortController() };
    sender = connection;
    refresh();
    status('Preparando la transmisión de tu consola…');
    try {
      connection.stream = canvas.captureStream(30);
      const iceServers = await channel.ice();
      if (sender !== connection) return;
      const pc = connection.pc = new RTCPeerConnection({ iceServers });
      watch(pc, connection, true);
      for (const track of connection.stream.getVideoTracks()) pc.addTrack(track, connection.stream);
      await pc.setLocalDescription(await pc.createOffer());
      await waitForIce(pc, connection.abort.signal);
      if (sender !== connection) return;
      connection.published = connection.channel.send({
        type: 'offer', id: connection.id, peer: connection.channel.id, sdp: pc.localDescription.sdp,
      });
      await connection.published;
      if (sender === connection && pc.connectionState !== 'connected') status('Esperando que tu compañero abra el video…');
    } catch {
      if (sender === connection) await stop('No se pudo compartir la consola.');
    }
  }

  async function receive(offer) {
    const connection = { channel, id: offer.id, abort: new AbortController() };
    receiver = connection;
    refresh();
    status('Conectando con el video de tu compañero…');
    try {
      const iceServers = await connection.channel.ice();
      if (receiver !== connection) return;
      const pc = connection.pc = new RTCPeerConnection({ iceServers });
      watch(pc, connection, false);
      pc.ontrack = event => {
        if (receiver !== connection) return;
        remote.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        remote.hidden = false;
        remote.play().catch(() => status('Pulsa reproducir en el video de tu compañero.'));
      };
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await waitForIce(pc, connection.abort.signal);
      if (receiver !== connection) return;
      await connection.channel.send({
        type: 'answer', id: offer.id, peer: connection.channel.id, sdp: pc.localDescription.sdp,
      });
    } catch {
      if (receiver === connection) {
        closeReceiver();
        status('No se pudo abrir el video del compañero.');
      }
    }
  }

  function update(data, transport) {
    if (transport?.id !== channel?.id) {
      void stop();
      closeReceiver();
      status('');
    }
    channel = transport;
    latestOffer = data?.offer;
    if (receiver && receiver.id !== latestOffer?.id) closeReceiver();
    if (sender?.pc && data?.answer?.id === sender.id && !sender.answering) {
      const current = sender;
      current.answering = true;
      void current.pc.setRemoteDescription({ type: 'answer', sdp: data.answer.sdp }).catch(() => {
        if (sender === current) void stop('No se pudo conectar el video.');
      });
    }
    refresh();
  }

  share.onclick = start;
  hide.onclick = () => {
    closeReceiver();
    status('Cerraste el video del compañero.');
  };
  view.onclick = () => {
    if (channel && latestOffer && !receiver && typeof RTCPeerConnection !== 'undefined') void receive(latestOffer);
  };
  return { update, refresh, stop };
}
