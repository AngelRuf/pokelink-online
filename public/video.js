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

export function configureVideo({ canvas, remote, frame, placeholder, share, view, hide, status, isPlaying }) {
  let channel;
  let sender;
  let receiver;
  let latestOffer;
  let imageUrl;

  const close = connection => {
    if (!connection) return;
    clearTimeout(connection.timer);
    connection.abort.abort();
    connection.pc?.close();
    connection.stream?.getTracks().forEach(track => track.stop());
  };

  function refresh() {
    share.disabled = !channel || (!sender && !isPlaying());
    share.textContent = sender ? 'Dejar de compartir' : 'Compartir mi pantalla';
    view.hidden = !latestOffer || Boolean(receiver) || (!latestOffer.preview && typeof RTCPeerConnection === 'undefined');
    hide.hidden = !receiver;
  }

  function closeReceiver() {
    const previous = receiver;
    receiver = null;
    close(previous);
    remote.srcObject = null;
    remote.hidden = true;
    frame.hidden = true;
    frame.removeAttribute('src');
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
    placeholder.hidden = false;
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
      const message = 'La conexión directa se interrumpió.';
      if (outbound) {
        void stop(message).then(() => {
          if (!sender && channel?.id === connection.channel.id && isPlaying()) void start(true);
        });
      }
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

  async function start(forcePreview = false) {
    if (sender) return stop('Dejaste de compartir tu pantalla.');
    if (!channel || !isPlaying()) return;
    const connection = { channel, id: crypto.randomUUID(), abort: new AbortController() };
    sender = connection;
    refresh();
    status('Preparando la transmisión de tu consola…');
    try {
      const iceServers = forcePreview || !canShare() ? [] : await connection.channel.ice();
      if (sender !== connection) return;
      const hasRelay = iceServers.some(server => [server.urls].flat().some(url => /^turns?:/.test(url)));
      if (!hasRelay) {
        connection.preview = true;
        connection.published = connection.channel.send({
          type: 'offer', id: connection.id, peer: connection.channel.id, preview: true,
        });
        await connection.published;
        if (sender === connection) status('Vista compartida lista. Tu compañero puede abrirla.');
        return;
      }
      connection.stream = canvas.captureStream(30);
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

  function publishFrames(connection) {
    if (connection.pumping) return;
    connection.pumping = true;
    const tick = async () => {
      if (sender !== connection || !connection.watched) {
        connection.pumping = false;
        return;
      }
      try {
        const jpeg = canvas.toDataURL('image/jpeg', .55).split(',')[1];
        if (jpeg && jpeg.length <= 24_000) await connection.channel.frame(connection.id, jpeg);
      } catch { /* The next update replaces this frame. */ }
      if (sender === connection) connection.timer = setTimeout(tick, 500);
    };
    void tick();
  }

  async function showFrames(connection) {
    await connection.channel.send({
      type: 'answer', id: connection.id, peer: connection.channel.id, preview: true,
    });
    const tick = async () => {
      if (receiver !== connection) return;
      try {
        const { jpeg } = await connection.channel.frame(connection.id);
        if (receiver !== connection) return;
        if (jpeg && jpeg !== connection.lastImage) {
          const bytes = Uint8Array.from(atob(jpeg), character => character.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
          frame.src = url;
          if (imageUrl) URL.revokeObjectURL(imageUrl);
          imageUrl = url;
          connection.lastImage = jpeg;
          frame.hidden = false;
          placeholder.hidden = true;
          status('Viendo la consola de tu compañero en vista de baja frecuencia.');
        } else if (!jpeg && imageUrl) {
          frame.hidden = true;
          placeholder.hidden = false;
          connection.lastImage = null;
          status('Esperando una nueva imagen de la consola…');
        }
      } catch { /* Presence polling handles a closed room or a replaced offer. */ }
      if (receiver === connection) connection.timer = setTimeout(tick, 550);
    };
    void tick();
  }

  async function receive(offer) {
    const connection = { channel, id: offer.id, preview: offer.preview, abort: new AbortController() };
    receiver = connection;
    refresh();
    status('Conectando con el video de tu compañero…');
    try {
      if (connection.preview) {
        await showFrames(connection);
        return;
      }
      const iceServers = await connection.channel.ice();
      if (receiver !== connection) return;
      const pc = connection.pc = new RTCPeerConnection({ iceServers });
      watch(pc, connection, false);
      pc.ontrack = event => {
        if (receiver !== connection) return;
        remote.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        remote.hidden = false;
        placeholder.hidden = true;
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
    placeholder.textContent = latestOffer ? 'La pantalla está disponible. Pulsa Ver pantalla del compañero.' :
      'Esperando que tu compañero comparta su consola.';
    if (receiver && receiver.id !== latestOffer?.id) closeReceiver();
    if (sender?.preview) {
      const watched = data?.answer?.id === sender.id && data.answer.preview === true;
      if (watched && !sender.watched) status('Compartiendo imágenes de tu consola.');
      if (!watched && sender.watched) status('Tu compañero cerró la vista.');
      sender.watched = watched;
      if (watched) publishFrames(sender);
    } else if (sender?.pc && data?.answer?.id === sender.id && !sender.answering) {
      const current = sender;
      current.answering = true;
      void current.pc.setRemoteDescription({ type: 'answer', sdp: data.answer.sdp }).catch(() => {
        if (sender === current) void stop('No se pudo conectar el video.');
      });
    }
    refresh();
  }

  share.onclick = () => start();
  hide.onclick = () => {
    const previous = receiver;
    closeReceiver();
    if (previous?.preview) {
      void previous.channel.send({ type: 'unview', id: previous.id }).catch(() => {});
    }
    status('Cerraste el video del compañero.');
  };
  view.onclick = () => {
    if (channel && latestOffer && !receiver &&
        (latestOffer.preview || typeof RTCPeerConnection !== 'undefined')) void receive(latestOffer);
  };
  return { update, refresh, stop };
}
